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

// ── Mayoristas con descuento sobre el minorista ──
// Minorista 500: costoVenta 12.5; mp 675 + locales 25 → neto 100 (con IVA 121).
// Mayoristas sin locales: 12.5 × 7.75 = 96.875 neto (exclusivo con IVA 117.21875). Variantes sin IVA, exclusivo con IVA.
const filaDe = async (t, plu) => (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === plu);
const exclusivo = t => t.pedir('POST', '/codigos', { plu: '900', dueno: { tipo: 'receta', id: t.receta.id }, kgMP: 0.5, tipo: 'mayorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }] });
const mpMinorista = async (t, mp) => t.pedir('PUT', '/codigos/500/margen-produccion', { margenProduccion: mp, forzar: true, actualizado: (await filaDe(t, '500')).actualizado });

test('descuento: variante pack/bulto sobre el minorista sin IVA; exclusivo con IVA; pesable por kg; editar código lo conserva', async () => {
  const t = await montar();
  try {
    let b = await filaDe(t, '800');
    assert.deepStrictEqual([b.descuentoPct, b.margenProduccionEfectivo, b.precioProduccion, b.precioSinDescuento, b.margenProduccionMax, b.descuentoMin], [null, null, null, null, null, null]);
    const pack = await t.pedir('POST', '/codigos', { plu: '801', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'pack' }, insumos: [] });
    assert.strictEqual(pack.status, 200);
    assert.strictEqual(pack.body.descuentoPct, null);
    const ex = await exclusivo(t);
    assert.strictEqual(ex.status, 200);
    assert.strictEqual((await mpMinorista(t, 675)).status, 200);
    assert.strictEqual((await t.pedir('PUT', '/codigos/800/descuento', { descuentoPct: 20, actualizado: t.bulto.actualizado })).status, 200);
    assert.strictEqual((await t.pedir('PUT', '/codigos/801/descuento', { descuentoPct: 10, actualizado: pack.body.actualizado })).status, 200);
    b = await filaDe(t, '800');
    assert.strictEqual(b.margenProduccion, null); // el propio se ignora
    assert.strictEqual(b.margenProduccionEfectivo, 675);
    assert.strictEqual(b.precioSinDescuento, 96.88);
    assert.strictEqual(b.precioProduccion, 77.5);
    assert.strictEqual(b.margenLocales, 0); // mayorista: sin el margen de locales
    assert.strictEqual(b.conIva, false);
    assert.strictEqual((await filaDe(t, '801')).precioProduccion, 87.19); // no en cascada
    const m = await filaDe(t, '500');
    assert.deepStrictEqual([m.descuentoPct, m.precioSinDescuento, m.descuentoMin, m.precioProduccion, m.margenProduccionEfectivo], [null, null, null, 121, 675]);
    assert.strictEqual(m.margenLocales, 25);
    // exclusivo: su propio mp, con IVA
    const mp = await t.pedir('PUT', '/codigos/900/margen-produccion', { margenProduccion: 675, actualizado: ex.body.actualizado });
    const d = await t.pedir('PUT', '/codigos/900/descuento', { descuentoPct: 10, actualizado: mp.body.actualizado });
    let e = await filaDe(t, '900');
    assert.strictEqual(e.precioSinDescuento, 117.22);
    assert.strictEqual(e.precioProduccion, 105.5);
    assert.strictEqual(e.margenLocales, 0);
    assert.strictEqual(e.margenProduccionMax, null);
    // editar desde Códigos sin mandar margen ni descuento: los conserva; pasar a kg → precio por kg (costoVenta 25)
    const { descuentoPct, margenProduccion, ...sin } = d.body;
    const k = await t.pedir('PUT', '/codigos/900', { ...sin, venta: 'kg' });
    assert.strictEqual(k.status, 200);
    assert.strictEqual(k.body.descuentoPct, 10);
    assert.strictEqual(k.body.margenProduccion, 675);
    e = await filaDe(t, '900');
    assert.strictEqual(e.precioProduccion, 210.99); // 25 × 7.75 × 1.21 × 0.9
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
    // exclusivo con SIGA 100: sin descuento 117.21875 → mínimo (1 − 100/117.21875) = 14.689… → 14.69
    const ex = await exclusivo(t);
    const mp = await t.pedir('PUT', '/codigos/900/margen-produccion', { margenProduccion: 675, actualizado: ex.body.actualizado });
    t.estado.precios.set('900', 100);
    assert.strictEqual((await filaDe(t, '900')).descuentoMin, 14.69);
    const supera = await t.pedir('PUT', '/codigos/900/descuento', { descuentoPct: 10, actualizado: mp.body.actualizado });
    assert.strictEqual(supera.status, 400);
    assert.match(supera.body.error, /supera el de SIGA \(\$ 100\)\. Descuento mínimo: 14\.69 %/);
    const f = await t.pedir('PUT', '/codigos/900/descuento', { descuentoPct: 10, forzar: true, actualizado: mp.body.actualizado });
    assert.strictEqual(f.status, 200);
    assert.strictEqual(f.body.descuentoPct, 10);
    const ok = await t.pedir('PUT', '/codigos/900/descuento', { descuentoPct: 14.69, actualizado: f.body.actualizado });
    assert.strictEqual(ok.status, 200);
    // margen del exclusivo que supera SIGA con su descuento → mensaje con descuento mínimo
    const m = await t.pedir('PUT', '/codigos/900/margen-produccion', { margenProduccion: 775, actualizado: ok.body.actualizado });
    assert.strictEqual(m.status, 400);
    assert.match(m.body.error, /Descuento mínimo: /);
    t.estado.precios.set('900', 200); // SIGA ≥ sin descuento → 0
    assert.strictEqual((await filaDe(t, '900')).descuentoMin, 0);
  } finally { t.cerrar(); }
});

test('igualar-produccion en mayoristas: calcula el descuento; sin mp o SIGA mayor al precio sin descuento → 400', async () => {
  const t = await montar();
  try {
    const sinMp = await t.pedir('POST', '/codigos/800/igualar-produccion', { actualizado: t.bulto.actualizado });
    assert.strictEqual(sinMp.status, 400);
    assert.match(sinMp.body.error, /El minorista 500 no tiene margen/);
    const ex = await exclusivo(t);
    const exSin = await t.pedir('POST', '/codigos/900/igualar-produccion', { actualizado: ex.body.actualizado });
    assert.strictEqual(exSin.status, 400);
    assert.match(exSin.body.error, /margen de producción/);
    await mpMinorista(t, 675);
    t.estado.precios.set('800', 77.5); // sin descuento 96.875 → 20 %
    const r = await t.pedir('POST', '/codigos/800/igualar-produccion', { actualizado: t.bulto.actualizado });
    assert.strictEqual(r.status, 200);
    cerca(r.body.descuentoPct, 20);
    const g = await filaDe(t, '800');
    assert.ok(Math.abs(g.precioProduccion - g.precioSiga) <= 0.005);
    assert.strictEqual(g.margenProduccion, null); // el mp no se toca
    t.estado.precios.set('800', 150);
    const caro = await t.pedir('POST', '/codigos/800/igualar-produccion', { actualizado: r.body.actualizado });
    assert.strictEqual(caro.status, 400);
    assert.match(caro.body.error, /supera el precio sin descuento/);
  } finally { t.cerrar(); }
});

test('validar-produccion en mayoristas: exige mp efectivo y descuento; snapshot con mp del minorista y descuentoPct', async () => {
  const t = await montar();
  try {
    const sinMp = await t.pedir('POST', '/codigos/800/validar-produccion', { actualizado: t.bulto.actualizado });
    assert.strictEqual(sinMp.status, 400);
    assert.match(sinMp.body.error, /El minorista 500 no tiene margen/);
    await mpMinorista(t, 675);
    const sinD = await t.pedir('POST', '/codigos/800/validar-produccion', { actualizado: t.bulto.actualizado });
    assert.strictEqual(sinD.status, 400);
    assert.match(sinD.body.error, /descuento/);
    const d = await t.pedir('PUT', '/codigos/800/descuento', { descuentoPct: 20, actualizado: t.bulto.actualizado });
    const v = await t.pedir('POST', '/codigos/800/validar-produccion', { actualizado: d.body.actualizado });
    assert.strictEqual(v.status, 200);
    const { fecha, ...snap } = v.body.validadoProduccion;
    assert.deepStrictEqual(snap, { costo: 12.5, margenProduccion: 675, margenLocales: 0, precio: 77.5, descuentoPct: 20 });
  } finally { t.cerrar(); }
});
