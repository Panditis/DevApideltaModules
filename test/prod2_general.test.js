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
    assert.deepStrictEqual((await t.pedir('PUT', '/config', { tolerancia: 10 })).body, { tolerancia: 10, redondeo: 0, margenLocales: 25 });
    assert.deepStrictEqual((await t.pedir('GET', '/config')).body, { tolerancia: 10, redondeo: 0, margenLocales: 25 });
    assert.strictEqual((await t.pedir('GET', '/alertas')).body.aRevisar, 0);
  } finally { t.cerrar(); }
});

test('config redondeo: múltiplo en general, inválidos → 400', async () => {
  const t = await montar();
  try {
    assert.deepStrictEqual((await t.pedir('GET', '/config')).body, { tolerancia: 3, redondeo: 50, margenLocales: 25 });
    for (const bad of [-1, 100001, 'x', null]) assert.strictEqual((await t.pedir('PUT', '/config', { redondeo: bad })).status, 400);
    assert.strictEqual((await t.pedir('PUT', '/config', {})).status, 400);
    assert.deepStrictEqual((await t.pedir('PUT', '/config', { redondeo: 100 })).body, { tolerancia: 3, redondeo: 100, margenLocales: 25 });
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

test('config margenLocales: default 25, PUT parcial, inválidos → 400; general lo devuelve', async () => {
  const t = await montar();
  try {
    assert.strictEqual((await t.pedir('GET', '/config')).body.margenLocales, 25);
    assert.strictEqual((await t.pedir('GET', '/general')).body.margenLocales, 25);
    for (const bad of [-1, 1001, 'x', null]) assert.strictEqual((await t.pedir('PUT', '/config', { margenLocales: bad })).status, 400);
    assert.deepStrictEqual((await t.pedir('PUT', '/config', { margenLocales: 30 })).body, { tolerancia: 3, redondeo: 50, margenLocales: 30 });
    assert.deepStrictEqual((await t.pedir('PUT', '/config', { redondeo: 0 })).body, { tolerancia: 3, redondeo: 0, margenLocales: 30 });
    assert.strictEqual((await t.pedir('GET', '/general')).body.margenLocales, 30);
  } finally { t.cerrar(); }
});

// Fixture: 500 costoVenta 12.5 (presentación, con IVA), SIGA 30.25 → neto 25 → margen total 100 → producción 75 con locales 25.
test('margen de producción: PUT ok / supera SIGA 400 / sin SIGA ok; general suma precioProduccion y máximo', async () => {
  const t = await montar();
  try {
    let g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    assert.strictEqual(g.margenProduccion, null);
    assert.strictEqual(g.precioProduccion, null);
    assert.strictEqual(g.margenProduccionMax, 75);
    assert.strictEqual((await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: 10 })).status, 400); // sin versión
    assert.strictEqual((await t.pedir('PUT', '/codigos/500/margen-produccion', { actualizado: t.min.actualizado })).status, 400); // sin campo
    assert.strictEqual((await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: -100, actualizado: t.min.actualizado })).status, 400);
    assert.strictEqual((await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: 10, actualizado: 'viejo' })).status, 409);
    const supera = await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: 80, actualizado: t.min.actualizado });
    assert.strictEqual(supera.status, 400);
    assert.match(supera.body.error, /supera el de SIGA \(\$ 30\.25\)\. Máximo: 75 %/);
    const ok = await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: 30, actualizado: t.min.actualizado });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.body.margenProduccion, 30);
    assert.strictEqual(ok.body.margenPct, null); // independiente de margenPct
    g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    assert.strictEqual(g.margenProduccion, 30);
    assert.strictEqual(g.precioProduccion, 23.44); // 12.5 × 1.55 × 1.21 = 23.44375
    // variante: usa el margen del minorista, no se edita
    const vari = await t.pedir('PUT', '/codigos/800/margen-produccion', { margenProduccion: 500, actualizado: t.bulto.actualizado });
    assert.strictEqual(vari.status, 400);
    assert.match(vari.body.error, /Usa el margen del minorista 500/);
    // SIGA caído: se guarda igual
    t.estado.sigaCaido = true;
    const caido = await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: 500, actualizado: ok.body.actualizado });
    assert.strictEqual(caido.status, 200);
    const n = await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: null, actualizado: caido.body.actualizado });
    assert.strictEqual(n.body.margenProduccion, null);
  } finally { t.cerrar(); }
});

test('igualar-produccion: precioProduccion == precioSiga; errores 400/503', async () => {
  const t = await montar();
  try {
    const r = await t.pedir('POST', '/codigos/500/igualar-produccion', { actualizado: t.min.actualizado });
    assert.strictEqual(r.status, 200);
    cerca(r.body.margenProduccion, 75);
    const g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    assert.strictEqual(g.precioProduccion, g.precioSiga);
    assert.strictEqual((await t.pedir('POST', '/codigos/500/igualar-produccion', {})).status, 400);
    assert.strictEqual((await t.pedir('POST', '/codigos/800/igualar-produccion', { actualizado: t.bulto.actualizado })).status, 400); // sin precio SIGA
    await t.pedir('PUT', '/config', { margenLocales: 1000 }); // total 100 − 1000 → ≤ −100
    const bajo = await t.pedir('POST', '/codigos/500/igualar-produccion', { actualizado: r.body.actualizado });
    assert.strictEqual(bajo.status, 400);
    assert.match(bajo.body.error, /-100 %/);
    t.estado.sigaCaido = true;
    assert.strictEqual((await t.pedir('POST', '/codigos/500/igualar-produccion', { actualizado: r.body.actualizado })).status, 503);
    t.estado.sigaCaido = false;
    t.estado.costos['100'] = null;
    const sinCosto = await t.pedir('POST', '/codigos/500/igualar-produccion', { actualizado: r.body.actualizado });
    assert.strictEqual(sinCosto.status, 400);
    assert.match(sinCosto.body.error, /falta costo/i);
  } finally { t.cerrar(); }
});

test('margenProduccion: la edición normal y la carga masiva de insumos lo conservan', async () => {
  const t = await montar();
  try {
    const m = await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: 30, actualizado: t.min.actualizado });
    const { margenProduccion, ...sin } = m.body;
    const e = await t.pedir('PUT', '/codigos/500', sin);
    assert.strictEqual(e.status, 200);
    assert.strictEqual(e.body.margenProduccion, 30);
    const masivo = await t.pedir('POST', '/codigos/insumos-masivo', { plus: ['500'], insumos: [{ plu: '302', cantidad: 1, rol: 'envase' }], modo: 'agregar', expectedActualizados: { 500: e.body.actualizado } });
    assert.strictEqual(masivo.status, 200);
    assert.strictEqual(masivo.body.codigos[0].margenProduccion, 30);
  } finally { t.cerrar(); }
});

test('margen de producción por kg: usa costoVenta (costo ÷ kgMP)', async () => {
  const t = await montar();
  try {
    const k = await t.pedir('PUT', '/codigos/500', { ...t.min, venta: 'kg' });
    // costoVenta 25; SIGA 30.25 → neto 25 → total 0 → producción −25
    const r = await t.pedir('POST', '/codigos/500/igualar-produccion', { actualizado: k.body.actualizado });
    assert.strictEqual(r.status, 200);
    cerca(r.body.margenProduccion, -25);
    const g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    assert.strictEqual(g.costoVenta, 25);
    assert.strictEqual(g.precioProduccion, 30.25);
    assert.strictEqual(g.margenProduccionMax, -25);
  } finally { t.cerrar(); }
});

test('margen-produccion con forzar: guarda aunque supere SIGA; sin forzar sigue 400', async () => {
  const t = await montar();
  try {
    const sin = await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: 80, actualizado: t.min.actualizado });
    assert.strictEqual(sin.status, 400);
    const f = await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: 80, forzar: true, actualizado: t.min.actualizado });
    assert.strictEqual(f.status, 200);
    assert.strictEqual(f.body.margenProduccion, 80);
    const noBool = await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: 90, forzar: 'si', actualizado: f.body.actualizado });
    assert.strictEqual(noBool.status, 400); // solo true literal fuerza
  } finally { t.cerrar(); }
});

test('validar-produccion: snapshot, 400 sin margen, 409, general lo devuelve y la edición lo conserva', async () => {
  const t = await montar();
  try {
    assert.strictEqual((await t.pedir('POST', '/codigos/500/validar-produccion', {})).status, 400); // sin versión
    const sinMargen = await t.pedir('POST', '/codigos/500/validar-produccion', { actualizado: t.min.actualizado });
    assert.strictEqual(sinMargen.status, 400);
    assert.match(sinMargen.body.error, /margen de producción/);
    let g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    assert.strictEqual(g.validadoProduccion, null);
    const m = await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: 30, actualizado: t.min.actualizado });
    assert.strictEqual((await t.pedir('POST', '/codigos/500/validar-produccion', { actualizado: 'viejo' })).status, 409);
    const v = await t.pedir('POST', '/codigos/500/validar-produccion', { actualizado: m.body.actualizado });
    assert.strictEqual(v.status, 200);
    const { fecha, ...snap } = v.body.validadoProduccion;
    assert.deepStrictEqual(snap, { costo: 12.5, margenProduccion: 30, margenLocales: 25, precio: 23.44 });
    assert.ok(!Number.isNaN(Date.parse(fecha)));
    assert.strictEqual(v.body.validado, undefined); // independiente del validado de Vista general
    g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    assert.deepStrictEqual(g.validadoProduccion, v.body.validadoProduccion);
    // cambiar el margen no borra el snapshot
    const m2 = await t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: 40, actualizado: v.body.actualizado });
    assert.deepStrictEqual(m2.body.validadoProduccion, v.body.validadoProduccion);
    const ig = await t.pedir('POST', '/codigos/500/igualar-produccion', { actualizado: m2.body.actualizado });
    assert.deepStrictEqual(ig.body.validadoProduccion, v.body.validadoProduccion);
    // edición normal: lo conserva y no deja inyectarlo
    const e = await t.pedir('PUT', '/codigos/500', { ...ig.body, validadoProduccion: { precio: 1 } });
    assert.strictEqual(e.status, 200);
    assert.deepStrictEqual(e.body.validadoProduccion, v.body.validadoProduccion);
    const masivo = await t.pedir('POST', '/codigos/insumos-masivo', { plus: ['500'], insumos: [{ plu: '302', cantidad: 1, rol: 'envase' }], modo: 'agregar', expectedActualizados: { 500: e.body.actualizado } });
    assert.deepStrictEqual(masivo.body.codigos[0].validadoProduccion, v.body.validadoProduccion);
    // alta nueva no puede traerlo
    const nuevo = await t.pedir('POST', '/codigos', { plu: '900', dueno: { tipo: 'receta', id: t.receta.id }, kgMP: 1, tipo: 'minorista', insumos: [], validadoProduccion: { precio: 1 } });
    assert.strictEqual(nuevo.status, 200);
    assert.strictEqual(nuevo.body.validadoProduccion, undefined);
  } finally { t.cerrar(); }
});

// ── Mayoristas con descuento ──
// Variante (pack/bulto): base = precio SIGA del minorista tal cual (precio final); no usa mp ni margen de locales.
// Exclusivo: sin descuento; precio = cv × (1 + mp/100), sin IVA ni margen de locales. cv 12.5; mp 700 → 100.
const filaDe = async (t, plu) => (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === plu);
const exclusivo = t => t.pedir('POST', '/codigos', { plu: '900', dueno: { tipo: 'receta', id: t.receta.id }, kgMP: 0.5, tipo: 'mayorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }] });
const mpMinorista = async (t, mp) => t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: mp, forzar: true, actualizado: (await filaDe(t, '500')).actualizado });

test('descuento: variante sobre el SIGA final del minorista; exclusivo sin IVA ni locales; pesable por kg; editar código lo conserva', async () => {
  const t = await montar();
  try {
    // SIGA del minorista 30.25 (final) → base 30.25; sin descuento → sin precio
    let b = await filaDe(t, '800');
    assert.deepStrictEqual([b.descuentoPct, b.margenProduccionEfectivo, b.precioProduccion, b.precioSinDescuento, b.margenProduccionMax, b.descuentoMin], [null, null, null, 30.25, null, null]);
    assert.deepStrictEqual([b.baseDescuento, b.margenLocales], ['siga-minorista', 0]);
    const pack = await t.pedir('POST', '/codigos', { plu: '801', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'pack' }, insumos: [] });
    assert.strictEqual(pack.status, 200);
    assert.strictEqual(pack.body.descuentoPct, null);
    const ex = await exclusivo(t);
    assert.strictEqual(ex.status, 200);
    t.estado.precios.set('500', 100);
    assert.strictEqual((await t.pedir('PUT', '/codigos/800/descuento', { descuentoPct: 20, actualizado: t.bulto.actualizado })).status, 200);
    assert.strictEqual((await t.pedir('PUT', '/codigos/801/descuento', { descuentoPct: 10, actualizado: pack.body.actualizado })).status, 200);
    b = await filaDe(t, '800');
    assert.strictEqual(b.margenProduccion, null);
    assert.strictEqual(b.margenProduccionEfectivo, null); // la variante no usa margen de producción
    assert.strictEqual(b.precioSinDescuento, 100);
    assert.strictEqual(b.precioProduccion, 80);
    assert.strictEqual(b.conIva, false);
    assert.strictEqual((await filaDe(t, '801')).precioProduccion, 90); // no en cascada
    // el margen del minorista no mueve a la variante
    await mpMinorista(t, 675);
    assert.strictEqual((await filaDe(t, '800')).precioProduccion, 80);
    const m = await filaDe(t, '500');
    assert.deepStrictEqual([m.descuentoPct, m.precioSinDescuento, m.descuentoMin, m.precioProduccion, m.margenProduccionEfectivo, m.baseDescuento, m.margenLocales], [null, null, null, 121, 675, null, 25]);
    // exclusivo: precio directo = cv × (1 + mp/100), sin IVA, locales ni descuento
    const mp = await t.pedir('PUT', '/codigos/900/margen-produccion', { margenProduccion: 700, actualizado: ex.body.actualizado });
    const d = await t.pedir('PUT', '/codigos/900/descuento', { descuentoPct: 10, actualizado: mp.body.actualizado });
    assert.strictEqual(d.status, 400);
    assert.match(d.body.error, /^El mayorista exclusivo no lleva descuento: usá el margen$/);
    let e = await filaDe(t, '900');
    assert.strictEqual(e.precioSinDescuento, null);
    assert.strictEqual(e.precioProduccion, 100); // 12.5 × 8, sin IVA
    assert.deepStrictEqual([e.descuentoPct, e.descuentoMin, e.margenProduccionMax], [null, null, null]); // sin SIGA → max null
    assert.deepStrictEqual([e.baseDescuento, e.margenLocales, e.margenProduccionEfectivo], [null, 0, 700]);
    // un descuento guardado de antes se ignora
    await t.store.guardar('codigos', { ...(await t.pedir('GET', '/codigos/900')).body, descuentoPct: 10 });
    e = await filaDe(t, '900');
    assert.deepStrictEqual([e.descuentoPct, e.precioProduccion], [null, 100]);
    // editar desde Códigos sin mandar margen: lo conserva; pasar a kg → precio por kg (costoVenta 25)
    const { margenProduccion, ...sin } = (await t.pedir('GET', '/codigos/900')).body;
    const k = await t.pedir('PUT', '/codigos/900', { ...sin, venta: 'kg' });
    assert.strictEqual(k.status, 200);
    assert.strictEqual(k.body.margenProduccion, 700);
    e = await filaDe(t, '900');
    assert.strictEqual(e.precioProduccion, 200); // 25 × 8, sin IVA
    // minorista sin precio SIGA o SIGA caído → la variante queda sin base ni precio
    t.estado.precios.delete('500');
    b = await filaDe(t, '800');
    assert.deepStrictEqual([b.precioSinDescuento, b.precioProduccion], [null, null]);
    t.estado.precios.set('500', 100);
    t.estado.sigaCaido = true;
    b = await filaDe(t, '800');
    assert.deepStrictEqual([b.precioSinDescuento, b.precioProduccion], [null, null]);
    t.estado.sigaCaido = false;
    // minorista: el descuento que llegue se ignora
    const min = await t.pedir('PUT', '/codigos/500', { ...(await t.pedir('GET', '/codigos/500')).body, descuentoPct: 50 });
    assert.strictEqual(min.status, 200);
    assert.strictEqual(min.body.descuentoPct, undefined);
  } finally { t.cerrar(); }
});

test('PUT descuento: validación, solo mayoristas, 409, chequeo vs SIGA con descuento mínimo y forzar', async () => {
  const t = await montar();
  try {
    const v = t.bulto.actualizado;
    assert.strictEqual((await t.pedir('PUT', '/codigos/800/descuento', { descuentoPct: 10 })).status, 400);
    assert.strictEqual((await t.pedir('PUT', '/codigos/800/descuento', { actualizado: v })).status, 400);
    for (const bad of [-1, 100, 'x', '10']) assert.strictEqual((await t.pedir('PUT', '/codigos/800/descuento', { descuentoPct: bad, actualizado: v })).status, 400);
    const noMay = await t.pedir('PUT', '/codigos/500/descuento', { descuentoPct: 10, actualizado: t.min.actualizado });
    assert.strictEqual(noMay.status, 400);
    assert.match(noMay.body.error, /solo para códigos mayoristas/);
    assert.strictEqual((await t.pedir('PUT', '/codigos/800/descuento', { descuentoPct: 10, actualizado: 'viejo' })).status, 409);
    const n = await t.pedir('PUT', '/codigos/800/descuento', { descuentoPct: null, actualizado: v });
    assert.strictEqual(n.status, 200);
    assert.strictEqual(n.body.descuentoPct, null);
    // variante: SIGA minorista 100 → base 100 (sin tocar IVA); SIGA del bulto 75 → mínimo 25
    t.estado.precios.set('500', 100);
    t.estado.precios.set('800', 75);
    assert.strictEqual((await filaDe(t, '800')).descuentoMin, 25);
    const vSupera = await t.pedir('PUT', '/codigos/800/descuento', { descuentoPct: 10, actualizado: n.body.actualizado });
    assert.strictEqual(vSupera.status, 400);
    assert.match(vSupera.body.error, /supera el de SIGA \(\$ 75\)\. Descuento mínimo: 25 %/);
    assert.strictEqual((await t.pedir('PUT', '/codigos/800/descuento', { descuentoPct: 25, actualizado: n.body.actualizado })).status, 200);
    // exclusivo: el descuento se rechaza (también con forzar); el margen se topea como el minorista, sin locales
    const ex = await exclusivo(t);
    for (const forzar of [false, true]) {
      const r = await t.pedir('PUT', '/codigos/900/descuento', { descuentoPct: 10, forzar, actualizado: ex.body.actualizado });
      assert.strictEqual(r.status, 400);
      assert.match(r.body.error, /no lleva descuento: usá el margen/);
    }
    // exclusivo sin IVA: máximo = piso a centésimos de (SIGA / cv − 1) × 100. 100.001 / 12.5 → 700.008 → 700 (redondear daría 700.01)
    t.estado.precios.set('900', 100.001);
    assert.strictEqual((await filaDe(t, '900')).margenProduccionMax, 700);
    t.estado.precios.set('900', 100);
    assert.strictEqual((await filaDe(t, '900')).margenProduccionMax, 700);
    const m = await t.pedir('PUT', '/codigos/900/margen-produccion', { margenProduccion: 701, actualizado: ex.body.actualizado });
    assert.strictEqual(m.status, 400);
    assert.match(m.body.error, /supera el de SIGA \(\$ 100\)\. Máximo: 700 %/);
    const okM = await t.pedir('PUT', '/codigos/900/margen-produccion', { margenProduccion: 700, actualizado: ex.body.actualizado });
    assert.strictEqual(okM.status, 200);
    const fz = await t.pedir('PUT', '/codigos/900/margen-produccion', { margenProduccion: 701, forzar: true, actualizado: okM.body.actualizado });
    assert.strictEqual(fz.status, 200);
  } finally { t.cerrar(); }
});

test('igualar-produccion en mayoristas: variante contra el SIGA del minorista (descuento); exclusivo da margen sin locales', async () => {
  const t = await montar();
  try {
    t.estado.precios.delete('500');
    t.estado.precios.set('800', 75);
    const sinBase = await t.pedir('POST', '/codigos/800/igualar-produccion', { actualizado: t.bulto.actualizado });
    assert.strictEqual(sinBase.status, 400);
    assert.match(sinBase.body.error, /^El minorista 500 no tiene precio en SIGA$/);
    const ex = await exclusivo(t);
    // el minorista no necesita margen de producción
    t.estado.precios.set('500', 100);
    const r = await t.pedir('POST', '/codigos/800/igualar-produccion', { actualizado: t.bulto.actualizado });
    assert.strictEqual(r.status, 200);
    cerca(r.body.descuentoPct, 25);
    const g = await filaDe(t, '800');
    assert.ok(Math.abs(g.precioProduccion - g.precioSiga) <= 0.005);
    assert.strictEqual(g.margenProduccion, null);
    t.estado.precios.set('800', 150);
    const caro = await t.pedir('POST', '/codigos/800/igualar-produccion', { actualizado: r.body.actualizado });
    assert.strictEqual(caro.status, 400);
    assert.match(caro.body.error, /supera el precio sin descuento/);
    t.estado.sigaCaido = true;
    assert.strictEqual((await t.pedir('POST', '/codigos/800/igualar-produccion', { actualizado: r.body.actualizado })).status, 503);
    t.estado.sigaCaido = false;
    // exclusivo sin margen previo: SIGA 100 = 12.5 × (1 + mp/100), sin IVA → mp 700, sin descuento
    t.estado.precios.set('900', 100);
    const re = await t.pedir('POST', '/codigos/900/igualar-produccion', { actualizado: ex.body.actualizado });
    assert.strictEqual(re.status, 200);
    cerca(re.body.margenProduccion, 700);
    assert.strictEqual(re.body.descuentoPct ?? null, null); // no guarda descuento
    const ge = await filaDe(t, '900');
    assert.ok(Math.abs(ge.precioProduccion - ge.precioSiga) <= 0.005);
    // SIGA ínfimo → margen ≤ −100 % → 400, como el minorista
    t.estado.precios.set('900', 0);
    const malo = await t.pedir('POST', '/codigos/900/igualar-produccion', { actualizado: re.body.actualizado });
    assert.strictEqual(malo.status, 400);
    assert.match(malo.body.error, /-100 % o menos/);
  } finally { t.cerrar(); }
});

test('exclusivo: conIva true en el GET pero Producción sin IVA; Vista general (precioVenta/margenPct/igualar-siga) sigue con IVA', async () => {
  const t = await montar();
  try {
    await t.pedir('PUT', '/config', { redondeo: 0 }); // precioVenta exacto
    const ex = await exclusivo(t);
    const g = await t.pedir('PUT', '/codigos/900/margen', { margenPct: 100, actualizado: ex.body.actualizado });
    const mp = await t.pedir('PUT', '/codigos/900/margen-produccion', { margenProduccion: 100, actualizado: g.body.actualizado });
    assert.strictEqual(mp.status, 200);
    let e = await filaDe(t, '900');
    assert.strictEqual(e.conIva, true); // flag de Vista general, no de Producción
    assert.deepStrictEqual([e.margenPct, e.precioVenta], [100, 30.25]); // 12.5 × 2 × 1.21
    assert.strictEqual(e.precioProduccion, 25); // 12.5 × 2, sin IVA
    // igualar-siga (Vista general) saca el IVA del SIGA; igualar-produccion (Márgenes) no
    t.estado.precios.set('900', 30.25);
    const ig = await t.pedir('POST', '/codigos/900/igualar-siga', { actualizado: e.actualizado });
    assert.strictEqual(ig.status, 200);
    cerca(ig.body.margenPct, 100);
    const ip = await t.pedir('POST', '/codigos/900/igualar-produccion', { actualizado: ig.body.actualizado });
    assert.strictEqual(ip.status, 200);
    cerca(ip.body.margenProduccion, (30.25 / 12.5 - 1) * 100); // 142
    e = await filaDe(t, '900');
    assert.deepStrictEqual([e.precioVenta, e.precioProduccion, e.margenProduccionMax], [30.25, 30.25, 142]);
  } finally { t.cerrar(); }
});

// Minorista validado → base de la variante = su precio final: r2(cv 12.5 × (1 + mp/100 + ml 25/100) × 1.21).
test('variante con minorista validado: base precio-minorista, sigue el margen del minorista, igualar/descuentoMin/validar sobre esa base', async () => {
  const t = await montar();
  try {
    t.estado.precios.set('500', 100);
    let b = await filaDe(t, '800'); // no validado → SIGA del minorista tal cual
    assert.deepStrictEqual([b.baseDescuento, b.precioSinDescuento, b.minoristaValidado], ['siga-minorista', 100, false]);
    assert.strictEqual((await filaDe(t, '500')).minoristaValidado, null);
    const m = await mpMinorista(t, 75);
    // margen definido pero sin validar: sigue SIGA
    assert.strictEqual((await filaDe(t, '800')).baseDescuento, 'siga-minorista');
    assert.strictEqual((await t.pedir('POST', '/codigos/500/validar-produccion', { actualizado: m.body.actualizado })).status, 200);
    b = await filaDe(t, '800');
    assert.deepStrictEqual([b.baseDescuento, b.precioSinDescuento, b.minoristaValidado], ['precio-minorista', 30.25, true]); // 12.5 × 2 × 1.21
    assert.strictEqual((await t.pedir('PUT', '/codigos/800/descuento', { descuentoPct: 20, actualizado: b.actualizado })).status, 200);
    assert.strictEqual((await filaDe(t, '800')).precioProduccion, 24.2);
    // cambiar el margen del minorista mueve a la variante (no se persiste nada en ella)
    await mpMinorista(t, 135);
    b = await filaDe(t, '800');
    assert.deepStrictEqual([b.precioSinDescuento, b.precioProduccion, b.descuentoPct], [39.32, 31.46, 20]); // 12.5 × 2.6 × 1.21
    // descuentoMin y PUT descuento contra SIGA 19.66 sobre base 39.32 → 50 %
    t.estado.precios.set('800', 19.66);
    assert.strictEqual((await filaDe(t, '800')).descuentoMin, 50);
    const sup = await t.pedir('PUT', '/codigos/800/descuento', { descuentoPct: 40, actualizado: b.actualizado });
    assert.match(sup.body.error, /Descuento mínimo: 50 %/);
    // igualar sobre la base calculada
    const ig = await t.pedir('POST', '/codigos/800/igualar-produccion', { actualizado: b.actualizado });
    assert.strictEqual(ig.status, 200);
    cerca(ig.body.descuentoPct, 50);
    t.estado.precios.set('800', 40);
    const caro = await t.pedir('POST', '/codigos/800/igualar-produccion', { actualizado: ig.body.actualizado });
    assert.match(caro.body.error, /subí el margen de producción del minorista 500/);
    // validar: snapshot con la base calculada; SIGA caído no la impide
    t.estado.sigaCaido = true;
    assert.strictEqual((await filaDe(t, '800')).precioSinDescuento, 39.32);
    const v = await t.pedir('POST', '/codigos/800/validar-produccion', { actualizado: ig.body.actualizado });
    assert.strictEqual(v.status, 200);
    assert.strictEqual(v.body.validadoProduccion.precioSinDescuento, 39.32);
  } finally { t.cerrar(); }
});

test('validar-produccion en mayoristas: variante exige base SIGA y descuento; snapshot con base, sin mp ni locales', async () => {
  const t = await montar();
  try {
    t.estado.precios.delete('500');
    const sinBase = await t.pedir('POST', '/codigos/800/validar-produccion', { actualizado: t.bulto.actualizado });
    assert.strictEqual(sinBase.status, 400);
    assert.match(sinBase.body.error, /El minorista 500 no tiene precio en SIGA/);
    t.estado.precios.set('500', 100);
    const sinD = await t.pedir('POST', '/codigos/800/validar-produccion', { actualizado: t.bulto.actualizado });
    assert.strictEqual(sinD.status, 400);
    assert.match(sinD.body.error, /descuento/);
    const d = await t.pedir('PUT', '/codigos/800/descuento', { descuentoPct: 20, actualizado: t.bulto.actualizado });
    t.estado.sigaCaido = true;
    assert.strictEqual((await t.pedir('POST', '/codigos/800/validar-produccion', { actualizado: d.body.actualizado })).status, 503);
    t.estado.sigaCaido = false;
    const v = await t.pedir('POST', '/codigos/800/validar-produccion', { actualizado: d.body.actualizado });
    assert.strictEqual(v.status, 200);
    const { fecha, ...snap } = v.body.validadoProduccion;
    assert.deepStrictEqual(snap, { costo: 12.5, margenProduccion: null, margenLocales: 0, precio: 80, precioSinDescuento: 100, descuentoPct: 20 });
    // exclusivo: exige margen, no descuento; snapshot sin base ni descuento, locales 0
    const ex = await exclusivo(t);
    const sinMp = await t.pedir('POST', '/codigos/900/validar-produccion', { actualizado: ex.body.actualizado });
    assert.strictEqual(sinMp.status, 400);
    assert.match(sinMp.body.error, /margen de producción/);
    const mp = await t.pedir('PUT', '/codigos/900/margen-produccion', { margenProduccion: 700, actualizado: ex.body.actualizado });
    const ve = await t.pedir('POST', '/codigos/900/validar-produccion', { actualizado: mp.body.actualizado });
    assert.strictEqual(ve.status, 200);
    const { fecha: f2, ...snapE } = ve.body.validadoProduccion;
    assert.deepStrictEqual(snapE, { costo: 12.5, margenProduccion: 700, margenLocales: 0, precio: 100 }); // sin IVA
  } finally { t.cerrar(); }
});

// Pesable tipo "Mix Tropic 500G": minorista por kg (kgMP 0.5), pack por unidad = el paquete del minorista.
// La base por kg del minorista se pasa a unidad (× 0.5) antes de redondear: el descuento sale chico, no enorme.
const pesable = async t => {
  const dueno = { tipo: 'receta', id: t.receta.id };
  await t.store.guardar('codigos', { plu: '600', dueno, kgMP: 0.5, tipo: 'minorista', venta: 'kg', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }], margenPct: null });
  await t.store.guardar('codigos', { plu: '810', dueno, kgMP: null, tipo: 'mayorista', insumos: [], margenPct: null, variante: { deMinorista: '600', tipo: 'pack' } });
};

test('variante pesable (minorista por kg, pack por unidad), base SIGA: base × kgMP, igualar da descuento chico', async () => {
  const t = await montar();
  try {
    await pesable(t);
    // caso real 3809: final $18.310/kg, kgMP 0,5 → base pack 9.155; pack SIGA 7.790 → 14,91 %
    t.estado.precios.set('600', 18310);
    t.estado.precios.set('810', 7790);
    const min = await filaDe(t, '600');
    assert.deepStrictEqual([min.kgMP, min.venta], [0.5, 'kg']);
    let b = await filaDe(t, '810');
    assert.deepStrictEqual([b.baseDescuento, b.factorUnidad, b.baseMinorista, b.precioSinDescuento], ['siga-minorista', 0.5, 18310, 9155]);
    assert.strictEqual(b.descuentoMin, 14.91); // techo de 14.9099
    const ig = await t.pedir('POST', '/codigos/810/igualar-produccion', { actualizado: b.actualizado });
    assert.strictEqual(ig.status, 200);
    cerca(ig.body.descuentoPct, (1 - 7790 / 9155) * 100);
    b = await filaDe(t, '810');
    assert.strictEqual(b.precioProduccion, 7790);
    // PUT descuento y snapshot de validar sobre la base convertida
    assert.match((await t.pedir('PUT', '/codigos/810/descuento', { descuentoPct: 1, actualizado: b.actualizado })).body.error, /Descuento mínimo: 14\.91 %/);
    const v = await t.pedir('POST', '/codigos/810/validar-produccion', { actualizado: b.actualizado });
    assert.strictEqual(v.status, 200);
    assert.strictEqual(v.body.validadoProduccion.precioSinDescuento, 9155);
    // bulto del mismo minorista en SIGA a 7.380 → 19,39 %
    await t.store.guardar('codigos', { plu: '811', dueno: { tipo: 'receta', id: t.receta.id }, kgMP: null, tipo: 'mayorista', insumos: [], margenPct: null, variante: { deMinorista: '600', tipo: 'bulto' } });
    t.estado.precios.set('811', 7380);
    const bu = await filaDe(t, '811');
    assert.deepStrictEqual([bu.precioSinDescuento, bu.descuentoMin], [9155, 19.39]);
    const igB = await t.pedir('POST', '/codigos/811/igualar-produccion', { actualizado: bu.actualizado });
    assert.strictEqual(igB.status, 200);
    cerca(igB.body.descuentoPct, (1 - 7380 / 9155) * 100);
    assert.strictEqual((await filaDe(t, '811')).precioProduccion, 7380);
    // kgMP inválido en el minorista → sin base
    const m = (await t.store.leer()).codigos.find(c => c.plu === '600');
    await t.store.guardar('codigos', { ...m, kgMP: 0 });
    b = await filaDe(t, '810');
    assert.deepStrictEqual([b.factorUnidad, b.precioSinDescuento, b.baseMinorista], [null, null, 18310]);
  } finally { t.cerrar(); }
});

test('variante pesable con minorista validado (precio-minorista): r2(r2(cv/kg) × (1 + mp + ml) × IVA × kgMP)', async () => {
  const t = await montar();
  try {
    await pesable(t);
    t.estado.precios.set('600', 60.5);
    const m = await t.pedir('PUT', '/codigos/600/margen-produccion', { margenProduccion: 75, forzar: true, actualizado: (await filaDe(t, '600')).actualizado });
    assert.strictEqual(m.status, 200);
    assert.strictEqual((await t.pedir('POST', '/codigos/600/validar-produccion', { actualizado: m.body.actualizado })).status, 200);
    assert.strictEqual((await filaDe(t, '600')).costoVenta, 25); // costo 12.5 ÷ 0.5 kg
    const b = await filaDe(t, '810');
    assert.deepStrictEqual([b.baseDescuento, b.factorUnidad, b.baseMinorista, b.precioSinDescuento], ['precio-minorista', 0.5, 60.5, 30.25]); // 25 × 2 × 1.21 por kg; × 0.5 por unidad
    t.estado.precios.set('810', 29.65);
    const ig = await t.pedir('POST', '/codigos/810/igualar-produccion', { actualizado: b.actualizado });
    assert.strictEqual(ig.status, 200);
    cerca(ig.body.descuentoPct, (1 - 29.65 / 30.25) * 100);
    assert.strictEqual((await filaDe(t, '810')).precioProduccion, 29.65);
  } finally { t.cerrar(); }
});
