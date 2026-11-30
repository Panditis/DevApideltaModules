'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const crearRutasProd2 = require('../routes/rutas_prod2');
const { crearStore } = require('../lib/prod2_store');

// Costos mutables para simular cambios de MP. Receta: 5 kg de 100 a $10 → costo/kg (50/10 + 2) = 7.
async function montar() {
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prod2g-')), 'produccion_v2.json');
  const store = crearStore(ruta);
  const estado = { costos: { 100: 10, 301: 10 }, precios: new Map([['500', 30.25]]), sigaCaido: false };
  const app = express();
  app.use(express.json());
  app.use(crearRutasProd2({
    store,
    plusV2: () => new Set(),
    plusEnSiga: async plus => new Set(plus),
    nombresSiga: async () => new Map([['500', 'Granola 500g']]),
    costosMP: async plus => new Map(plus.map(p => [p, { costo: estado.costos[p] ?? null, fuente: 'reventa', porActualizar: false }])),
    preciosSiga: async plus => { if (estado.sigaCaido) throw new Error('down'); return new Map(plus.filter(p => estado.precios.has(p)).map(p => [p, estado.precios.get(p)])); },
    ivaVentaPct: () => 21,
  }));
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/precios/prod2`;
  const pedir = async (metodo, url, body) => {
    const r = await fetch(base + url, { method: metodo, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const receta = await store.guardar('recetas', { nombre: 'Base', rindeKg: 10, mermaPct: 0, ingredientes: [{ plu: '100', cantidad: 5, unidad: 'kg' }], insumos: [], costosIndirectos: { manoObra: 2 } }); // costosIndirectos guardado: no suma
  const min = await store.guardar('codigos', { plu: '500', dueno: { tipo: 'receta', id: receta.id }, kgMP: 0.5, tipo: 'minorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }], margenPct: null });
  const bulto = await store.guardar('codigos', { plu: '800', dueno: { tipo: 'receta', id: receta.id }, kgMP: null, tipo: 'mayorista', insumos: [], margenPct: null, variante: { deMinorista: '500', tipo: 'bulto' } });
  return { pedir, estado, store, receta, min, bulto, cerrar: () => server.close() };
}

const cerca = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);

test('margen: PUT valida, 409, null; recalcular costos no lo toca', async () => {
  const t = await montar();
  try {
    await t.pedir('PUT', '/config', { redondeo: 0 }); // precios exactos a 2 decimales
    assert.strictEqual((await t.pedir('PUT', '/codigos/500/margen', { margenPct: -100, actualizado: t.min.actualizado })).status, 400);
    assert.strictEqual((await t.pedir('PUT', '/codigos/500/margen', { margenPct: 10 })).status, 400);
    assert.strictEqual((await t.pedir('PUT', '/codigos/500/margen', { margenPct: 10, actualizado: 'viejo' })).status, 409);
    const r = await t.pedir('PUT', '/codigos/500/margen', { margenPct: 50, actualizado: t.min.actualizado });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.margenPct, 50);
    t.estado.costos['100'] = 20; // recalcular
    const g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    assert.strictEqual(g.margenPct, 50);
    assert.strictEqual(g.costo, 15); // 0.5 × 10 + 10
    assert.strictEqual(g.precioVenta, 27.23); // 15 × 1.5 × 1.21 = 27.225
    const n = await t.pedir('PUT', '/codigos/500/margen', { margenPct: null, actualizado: r.body.actualizado });
    assert.strictEqual(n.body.margenPct, null);
    // editar el código sin mandar margen lo conserva
    const m = await t.pedir('PUT', '/codigos/500/margen', { margenPct: 30, actualizado: n.body.actualizado });
    const { margenPct, ...sinMargen } = m.body;
    assert.strictEqual((await t.pedir('PUT', '/codigos/500', sinMargen)).body.margenPct, 30);
  } finally { t.cerrar(); }
});

test('igualar a SIGA: calcula una vez y queda fijo; errores 400/503 sin escribir', async () => {
  const t = await montar();
  try {
    await t.pedir('PUT', '/config', { redondeo: 0 });
    // costo 12.5; SIGA 30.25 con IVA → neto 25 → margen 100
    const r = await t.pedir('POST', '/codigos/500/igualar-siga', { actualizado: t.min.actualizado });
    assert.strictEqual(r.status, 200);
    cerca(r.body.margenPct, (25 / 12.5 - 1) * 100);
    t.estado.precios.set('500', 99);
    const g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    cerca(g.margenPct, (25 / 12.5 - 1) * 100);
    assert.strictEqual(g.precioVenta, 30.25);
    assert.strictEqual(g.precioSiga, 99);
    assert.strictEqual((await t.pedir('POST', '/codigos/800/igualar-siga', { actualizado: t.bulto.actualizado })).status, 400); // sin precio
    t.estado.sigaCaido = true;
    assert.strictEqual((await t.pedir('POST', '/codigos/500/igualar-siga', { actualizado: r.body.actualizado })).status, 503);
    t.estado.costos['100'] = null;
    t.estado.sigaCaido = false;
    const sinCosto = await t.pedir('POST', '/codigos/500/igualar-siga', { actualizado: r.body.actualizado });
    assert.strictEqual(sinCosto.status, 400);
    assert.match(sinCosto.body.error, /falta costo/i);
  } finally { t.cerrar(); }
});

test('validar, a revisar por tolerancia, alertas y config', async () => {
  const t = await montar();
  try {
    await t.pedir('PUT', '/config', { redondeo: 0 }); // precios chicos: con paso 50 todos darían 0
    assert.deepStrictEqual((await t.pedir('GET', '/alertas')).body, { aRevisar: 0, sinMargen: 2, tolerancia: 3 });
    const m = await t.pedir('PUT', '/codigos/500/margen', { margenPct: 50, actualizado: t.min.actualizado });
    assert.strictEqual((await t.pedir('GET', '/general')).body.codigos[0].estado, 'a-revisar'); // sin validar
    assert.strictEqual((await t.pedir('POST', '/codigos/800/validar', { actualizado: t.bulto.actualizado })).status, 400); // sin margen
    const v = await t.pedir('POST', '/codigos/500/validar', { actualizado: m.body.actualizado });
    assert.strictEqual(v.status, 200);
    assert.strictEqual(v.body.validado.costo, 12.5);
    assert.deepStrictEqual(v.body.validado.costosPorPlu, { 100: 10, 301: 10 });
    let g = (await t.pedir('GET', '/general')).body;
    assert.strictEqual(g.codigos[0].estado, 'ok');
    assert.deepStrictEqual(g.codigos[0].dueno, { tipo: 'receta', id: t.receta.id, nombre: 'Base' });
    assert.deepStrictEqual(g.codigos[1].variante, { deMinorista: '500', tipo: 'bulto' });
    assert.strictEqual(g.codigos[1].costo, 12.5); // mismo costo que el minorista
    const mb = await t.pedir('PUT', '/codigos/800/margen', { margenPct: 10, actualizado: t.bulto.actualizado });
    const vb = await t.pedir('POST', '/codigos/800/validar', { actualizado: mb.body.actualizado });
    assert.deepStrictEqual(vb.body.validado.costosPorPlu, { 100: 10, 301: 10 }); // componentes del minorista (receta + sus insumos)
    assert.deepStrictEqual(Object.keys(vb.body.validado.fuentesPorPlu), ['100', '301']);
    g = (await t.pedir('GET', '/general')).body;
    t.estado.costos['100'] = 10.5; // +5 % > 3 %
    g = (await t.pedir('GET', '/general')).body.codigos[0];
    assert.strictEqual(g.estado, 'a-revisar');
    assert.ok(g.motivos.some(x => x.tipo === 'costo-plu' && x.plu === '100'));
    assert.strictEqual(g.margenPct, 50);
    assert.strictEqual(g.validado.precio, v.body.validado.precio);
    assert.notStrictEqual(g.precioVenta, g.validado.precio);
    assert.deepStrictEqual((await t.pedir('GET', '/alertas')).body, { aRevisar: 2, sinMargen: 0, tolerancia: 3 });
    for (const bad of [-1, 101, 'x', null]) assert.strictEqual((await t.pedir('PUT', '/config', { tolerancia: bad })).status, 400);
    assert.deepStrictEqual((await t.pedir('PUT', '/config', { tolerancia: 10 })).body, { tolerancia: 10, redondeo: 0 });
    assert.deepStrictEqual((await t.pedir('GET', '/config')).body, { tolerancia: 10, redondeo: 0 });
    assert.strictEqual((await t.pedir('GET', '/alertas')).body.aRevisar, 0);
  } finally { t.cerrar(); }
});

test('config redondeo: múltiplo en general, inválidos → 400', async () => {
  const t = await montar();
  try {
    assert.deepStrictEqual((await t.pedir('GET', '/config')).body, { tolerancia: 3, redondeo: 50 });
    for (const bad of [-1, 100001, 'x', null]) assert.strictEqual((await t.pedir('PUT', '/config', { redondeo: bad })).status, 400);
    assert.strictEqual((await t.pedir('PUT', '/config', {})).status, 400);
    assert.deepStrictEqual((await t.pedir('PUT', '/config', { redondeo: 100 })).body, { tolerancia: 3, redondeo: 100 });
    await t.pedir('PUT', '/codigos/500/margen', { margenPct: 400, actualizado: t.min.actualizado }); // 12.5 × 5 × 1.21 = 75.625
    const g = (await t.pedir('GET', '/general')).body;
    assert.strictEqual(g.redondeo, 100);
    assert.strictEqual(g.codigos.find(c => c.plu === '500').precioVenta, 100);
    assert.strictEqual(g.codigos.find(c => c.plu === '800').precioVenta, null); // sin margen sigue null
  } finally { t.cerrar(); }
});

test('venta por kg: costoVenta = costo ÷ kgMP (variante: kgMP del minorista); presentacion igual que hoy', async () => {
  const t = await montar();
  try {
    await t.pedir('PUT', '/config', { redondeo: 0 });
    let g = (await t.pedir('GET', '/general')).body.codigos;
    assert.deepStrictEqual(g.map(c => [c.venta, c.costoVenta]), [['presentacion', 12.5], ['presentacion', 12.5]]); // sin campo guardado → presentacion
    const m = await t.pedir('PUT', '/codigos/500', { ...t.min, venta: 'kg', margenPct: 100 });
    assert.strictEqual(m.status, 200);
    assert.strictEqual(m.body.venta, 'kg');
    assert.strictEqual((await t.pedir('GET', '/codigos/800')).body.venta, 'presentacion'); // la variante no hereda; el listado trae el default
    g = (await t.pedir('GET', '/general')).body.codigos;
    const min = g.find(c => c.plu === '500');
    assert.strictEqual(min.costo, 12.5); // costo del código intacto
    assert.strictEqual(min.costoVenta, 25); // 12.5 ÷ 0.5
    assert.strictEqual(min.precioVenta, 60.5); // 25 × 2 × 1.21, por kg
    const b = await t.pedir('PUT', '/codigos/800/margen', { margenPct: 10, actualizado: t.bulto.actualizado });
    assert.strictEqual(g.find(c => c.plu === '800').costoVenta, 12.5); // bulto por presentación: como hoy
    const bk = await t.pedir('PUT', '/codigos/800', { ...b.body, venta: 'kg' });
    assert.strictEqual(bk.body.venta, 'kg');
    const bulto = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '800');
    assert.strictEqual(bulto.costoVenta, 25); // costo del minorista ÷ kgMP del minorista
    assert.strictEqual(bulto.precioVenta, 27.5); // 25 × 1.1, sin IVA
    const v = await t.pedir('POST', '/codigos/500/validar', { actualizado: m.body.actualizado });
    assert.strictEqual(v.body.validado.costo, 12.5); // revisión sigue con el costo del código
    assert.strictEqual(v.body.validado.precio, 60.5);
    // igualar a SIGA por kg: 30.25 con IVA → neto 25 sobre costoVenta 25 → margen 0
    const i = await t.pedir('POST', '/codigos/500/igualar-siga', { actualizado: v.body.actualizado });
    assert.strictEqual(i.status, 200);
    cerca(i.body.margenPct, 0);
  } finally { t.cerrar(); }
});

test('general: SIGA caído al leer precios → 200 con precioSiga null', async () => {
  const t = await montar();
  try {
    t.estado.sigaCaido = true;
    const r = await t.pedir('GET', '/general');
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.codigos.every(c => c.precioSiga === null));
    assert.strictEqual(r.body.sigaDisponible, false);
  } finally { t.cerrar(); }
});
