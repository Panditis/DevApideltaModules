'use strict';
// Solo etiquetado (spec docs/specs/prod2_solo_etiquetado.md): modelo, costo del PLU propio, costeo y rutas.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { validarCodigo, validarFamiliaEtiquetado } = require('../lib/prod2_modelo');
const { costoCodigo, costoPropioEtiquetado } = require('../lib/prod2_costeo');
const { costosProductoSiga } = require('../lib/prod2_costos_mp');
const { componentesDe } = require('../lib/prod2_revision');
const crearRutasProd2 = require('../routes/rutas_prod2');
const { crearStore } = require('../lib/prod2_store');

const ETIQ = { tipo: 'etiquetado', id: 'fe1' };
const FAM = { id: 'fe1', nombre: 'Mieles', costosExtra: [], actualizado: '2026-01-01T00:00:00.000Z' };
const DATOS = { recetas: [], familias: [], familiasEtiquetado: [FAM], codigos: [] };
const base = (extra = {}) => ({ plu: '500', dueno: ETIQ, tipo: 'minorista', insumos: [{ plu: '301', cantidad: 1, rol: 'etiqueta' }], ...extra });

// ── Modelo ──
test('modelo: dueño etiquetado = familia existente, kgMP null, venta presentacion, costoManual y manoObraMin', () => {
  const c = validarCodigo(base({ kgMP: 3, costoManual: '800', manoObraMin: 2, fuenteCosto: 'ultimaCompra' }), { datos: DATOS });
  assert.deepStrictEqual(c.dueno, ETIQ);
  assert.deepStrictEqual([c.kgMP, c.venta, c.costoManual, c.manoObraMin, c.fuenteCosto], [null, 'presentacion', 800, 2, 'ultimaCompra']); // kgMP enviado se ignora
  const vacio = validarCodigo(base({ costoManual: '', manoObraMin: null, fuenteCosto: '' }), { datos: DATOS });
  assert.deepStrictEqual([vacio.costoManual, vacio.manoObraMin, vacio.fuenteCosto], [null, null, null]); // fuenteCosto null = automático
  assert.throws(() => validarCodigo(base({ dueno: { tipo: 'etiquetado', id: 'otra' } }), { datos: DATOS }), /Familia inexistente/);
  assert.throws(() => validarCodigo(base({ dueno: { tipo: 'etiquetado' } }), { datos: DATOS }), /Familia inexistente/);
});

test('modelo: familia de etiquetado — nombre obligatorio, costos extra $/unid >= 0 sin repetir', () => {
  const f = validarFamiliaEtiquetado({ nombre: ' Mieles ', costosExtra: [{ concepto: 'Caja', importe: '20' }], cantCodigos: 3 });
  assert.deepStrictEqual(f, { nombre: 'Mieles', costosExtra: [{ concepto: 'Caja', importe: 20 }] });
  assert.deepStrictEqual(validarFamiliaEtiquetado({ nombre: 'X' }).costosExtra, []);
  assert.throws(() => validarFamiliaEtiquetado({ nombre: '' }), /nombre/);
  assert.throws(() => validarFamiliaEtiquetado({ nombre: 'X', costosExtra: [{ concepto: 'Caja', importe: -1 }] }), /Costos extra "Caja": importe debe ser un \$\/unid >= 0/);
  assert.throws(() => validarFamiliaEtiquetado({ nombre: 'X', costosExtra: [{ concepto: 'a', importe: 1 }, { concepto: 'A', importe: 2 }] }), /repetido/);
});

test('store: archivo viejo sin familiasEtiquetado se lee como []', async () => {
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prod2e-')), 'produccion_v2.json');
  fs.writeFileSync(ruta, JSON.stringify({ version: 1, recetas: [], familias: [], codigos: [] }));
  assert.deepStrictEqual((await crearStore(ruta).leer()).familiasEtiquetado, []);
});

test('modelo: etiquetado rechaza venta kg, fraccionado y costoManual/manoObraMin inválidos', () => {
  assert.throws(() => validarCodigo(base({ venta: 'kg' }), { datos: DATOS }), /venta/);
  assert.throws(() => validarCodigo(base({ fraccionado: { tipo: 'manual', minutos: 1, insumo: 'bolsa' } }), { datos: DATOS }), /[Ff]raccionado/);
  assert.throws(() => validarCodigo(base({ costoManual: -1 }), { datos: DATOS }), /Costo manual/);
  assert.throws(() => validarCodigo(base({ manoObraMin: 'x' }), { datos: DATOS }), /Mano de obra/);
  assert.throws(() => validarCodigo(base({ fuenteCosto: 'reventa' }), { datos: DATOS }), { status: 400, message: 'Fuente del costo: debe ser sistema o ultimaCompra' });
});

test('modelo: costoManual/manoObraMin se descartan en otros dueños; variante de etiquetado hereda y no acepta kg', () => {
  const datos = { recetas: [{ id: 'r1', nombre: 'R', ingredientes: [], insumos: [] }], familias: [], codigos: [] };
  const r = validarCodigo({ plu: '600', dueno: { tipo: 'receta', id: 'r1' }, kgMP: 1, tipo: 'minorista', costoManual: 5, manoObraMin: 3, fuenteCosto: 'x' }, { datos });
  assert.ok(!('costoManual' in r) && !('manoObraMin' in r) && !('fuenteCosto' in r));
  const min = validarCodigo(base(), { datos: DATOS });
  const conMin = { ...DATOS, codigos: [min] };
  const v = validarCodigo({ plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' }, costoManual: 9, fuenteCosto: 'x' }, { datos: conMin });
  assert.deepStrictEqual(v.dueno, ETIQ);
  assert.strictEqual(v.kgMP, null);
  assert.ok(!('costoManual' in v) && !('fuenteCosto' in v));
  assert.throws(() => validarCodigo({ plu: '800', tipo: 'mayorista', venta: 'kg', variante: { deMinorista: '500', tipo: 'bulto' } }, { datos: conMin }), /venta/);
});

// ── Costeo ──
const COSTOS = { 301: 50 };
const costoDe = p => COSTOS[p];
const cod = (extra = {}) => ({ plu: '500', dueno: ETIQ, kgMP: null, tipo: 'minorista', insumos: [{ plu: '301', cantidad: 1, rol: 'etiqueta' }], manoObraMin: 2, ...extra });
const sg = (costoSistema, costoUltimaCompra, ingresoHoy = false, fechaUltimaCompra = null) => ({ costoSistema, costoUltimaCompra, ingresoHoy, fechaUltimaCompra });
const BASE = { tipo: 'propio', plu: '500', fuenteBase: 'sistema', cantidad: 1, costoUnit: 1000, importe: 1000, automatico: true, ...sg(1000, null) };

test('costosProductoSiga: costos SIGA crudos sin leer costeo.json (la decisión de Reventa no aplica); sin fila → null', async () => {
  const filas = new Map([['1767', { plu: '1767', rubro: 'Lacteos', costoSistema: 7000, costoMercaderia: 8500, fechaUltimaCompra: '2026-12-01', ingresoHoy: false }]]);
  const r = await costosProductoSiga(['1767', 9], { leerCosteo: () => assert.fail('no debe leer costeo.json'), costosSiga: async () => filas });
  assert.deepStrictEqual(r.get('1767'), sg(7000, 8500, false, '2026-12-01'));
  assert.strictEqual(r.get('9'), null);
});

test('costo propio: automático sistema / última compra si hubo compra hoy; forzado; manual gana; fuente sin dato → faltante', () => {
  const elegir = (extra, s) => { const p = costoPropioEtiquetado(cod(extra), s); return [p.costo, p.fuente, p.automatico]; };
  assert.deepStrictEqual(elegir({}, sg(7000, 8500)), [7000, 'sistema', true]); // PLU 1767: sin compra hoy → sistema
  assert.deepStrictEqual(elegir({}, sg(7000, 8500, true)), [8500, 'ultimaCompra', true]);
  assert.deepStrictEqual(elegir({}, sg(7000, 0, true)), [7000, 'sistema', true]); // compra hoy sin costo → sistema
  assert.deepStrictEqual(elegir({ fuenteCosto: 'sistema' }, sg(7000, 8500, true)), [7000, 'sistema', false]);
  assert.deepStrictEqual(elegir({ fuenteCosto: 'ultimaCompra' }, sg(7000, 8500)), [8500, 'ultimaCompra', false]);
  assert.deepStrictEqual(elegir({ costoManual: 800, fuenteCosto: 'ultimaCompra' }, sg(7000, 8500, true)), [800, 'manual', false]);
  assert.deepStrictEqual(elegir({ fuenteCosto: 'ultimaCompra' }, sg(7000, null)), [null, 'ultimaCompra', false]); // no cae a sistema
  assert.deepStrictEqual(elegir({}, null), [null, 'sistema', true]);
  const c = cod({ fuenteCosto: 'sistema' }), r = costoCodigo(c, { costoDe, propio: costoPropioEtiquetado(c, sg(0, 8500, true)), cf: { costoHora: 9000 } });
  assert.deepStrictEqual([r.costo, r.faltantes, r.base.fuenteBase, r.base.costoUltimaCompra], [null, ['base'], null, 8500]);
});

test('costeo: base propia 1000 + etiqueta 50 + 2 min a 9000 $/h = 1350', () => {
  const r = costoCodigo(cod(), { costoDe, propio: costoPropioEtiquetado(cod(), sg(1000, null)), cf: { costoHora: 9000 } });
  assert.deepStrictEqual(r.base, BASE);
  assert.strictEqual(r.lineas[0].importe, 50);
  assert.deepStrictEqual(r.manoObra, { cantidad: 2, costoUnit: 9000, importe: 300 });
  assert.deepStrictEqual(r.avisos, []);
  assert.deepStrictEqual(r.faltantes, []);
  assert.deepStrictEqual(r.extras, { familia: null, lineas: [], importe: 0 });
  assert.strictEqual(r.costo, 1350);
});

test('costeo: + costos extra de la familia (por unidad)', () => {
  const familia = { ...FAM, costosExtra: [{ concepto: 'Caja', importe: 20 }, { concepto: 'Flete', importe: 30.5 }] };
  const r = costoCodigo(cod(), { costoDe, propio: { costo: 1000, fuente: 'sistema' }, cf: { costoHora: 9000 }, familia });
  assert.deepStrictEqual(r.extras, { familia: 'Mieles', lineas: familia.costosExtra, importe: 50.5 });
  assert.strictEqual(r.costo, 1400.5);
  assert.strictEqual(costoCodigo(cod(), { costoDe, propio: { costo: null }, cf: {}, familia }).costo, null);
});

test('costeo: sin $/h → aviso costoHora y sin MO; sin costo propio → null y faltante base; sin minutos → manoObra null', () => {
  const sinHora = costoCodigo(cod(), { costoDe, propio: { costo: 1000, fuente: 'sistema' }, cf: {} });
  assert.deepStrictEqual([sinHora.avisos, sinHora.costo], [['costoHora'], 1050]);
  const sinBase = costoCodigo(cod(), { costoDe, propio: { costo: null, fuente: null }, cf: { costoHora: 9000 } });
  assert.deepStrictEqual([sinBase.costo, sinBase.faltantes], [null, ['base']]);
  const sinMO = costoCodigo(cod({ manoObraMin: null }), { costoDe, propio: { costo: 1000, fuente: 'manual' }, cf: { costoHora: 9000 } });
  assert.deepStrictEqual([sinMO.manoObra, sinMO.costo], [null, 1050]);
});

test('revisión: componentes de un etiquetado = PLU propio + insumos + extras de la familia; la variante usa los del base', () => {
  const min = cod();
  const codigos = new Map([['500', min]]);
  const ctx = { recetas: new Map(), familias: new Map(), familiasEtiquetado: new Map([['fe1', { ...FAM, costosExtra: [{ concepto: 'Caja', importe: 20 }] }]]), codigos };
  const deps = { entradaDe: p => ({ costo: COSTOS[p], fuente: 'siga' }), propioDe: p => (p === '500' ? { costo: 1000, fuente: 'sistema' } : null) };
  const esperado = [{ plu: '500', costo: 1000, fuente: 'sistema', porActualizar: false }, { plu: '301', costo: 50, fuente: 'siga', porActualizar: false },
    { plu: 'extras:fe1', costo: 20, fuente: null, porActualizar: false }];
  assert.deepStrictEqual(componentesDe(min, ctx, deps), esperado);
  assert.deepStrictEqual(componentesDe({ plu: '800', dueno: ETIQ, variante: { deMinorista: '500', tipo: 'bulto' } }, ctx, deps), esperado);
});

// ── Rutas ──
async function montar() {
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prod2e-')), 'produccion_v2.json');
  fs.writeFileSync(ruta, JSON.stringify({ familiasEtiquetado: [FAM] }));
  const store = crearStore(ruta);
  const estado = { propio: { 500: 1000 }, ultima: {}, hoy: false, costoHora: 9000 };
  const pedidosSiga = [];
  const app = express();
  app.use(express.json());
  app.use(crearRutasProd2({
    store,
    plusV2: () => new Set(),
    plusEnSiga: async plus => new Set(plus),
    nombresSiga: async () => new Map([['500', 'Miel 500g']]),
    costosMP: async plus => new Map(plus.map(p => [p, { costo: COSTOS[p] ?? null, fuente: 'siga', porActualizar: false }])),
    costosProductoSiga: async plus => { pedidosSiga.push(...plus); return new Map(plus.map(p => [p, sg(estado.propio[p] ?? null, estado.ultima[p] ?? null, estado.hoy)])); },
    costeoFraccionado: () => ({ costoHora: estado.costoHora }),
    preciosSiga: async () => new Map([['500', 2000], ['800', 10000]]),
    vinculosSiga: async () => ({ vinculos: [] }),
    ivaVentaPct: () => 21,
  }));
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const url = `http://127.0.0.1:${server.address().port}/api/precios/prod2`;
  const pedir = async (metodo, u, body) => {
    const r = await fetch(url + u, { method: metodo, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { pedir, estado, pedidosSiga, cerrar: () => server.close() };
}

test('rutas: alta etiquetado, costo 1350, filtro ?dueno=etiquetado:fe1, variante hereda', async () => {
  const t = await montar();
  try {
    const alta = await t.pedir('POST', '/codigos', base({ manoObraMin: 2, kgMP: 5 }));
    assert.strictEqual(alta.status, 200, JSON.stringify(alta.body));
    assert.strictEqual((await t.pedir('POST', '/codigos', { plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' } })).status, 200);
    const lista = (await t.pedir('GET', '/codigos?dueno=etiquetado:fe1')).body;
    assert.strictEqual(lista.length, 2);
    const [min, bulto] = lista;
    assert.strictEqual(min.kgMP, null);
    assert.strictEqual(min.costeo.costo, 1350);
    assert.deepStrictEqual(min.costeo.base, BASE);
    assert.deepStrictEqual(min.fuente, { tipo: 'etiquetado', id: 'fe1', costoKg: null });
    assert.deepStrictEqual([min.costoManual, min.manoObraMin], [null, 2]);
    assert.deepStrictEqual(min.costeo.manoObra, { cantidad: 2, costoUnit: 9000, importe: 300 });
    assert.strictEqual(bulto.costeo.costo, 1350);
    assert.deepStrictEqual(bulto.dueno, ETIQ);
    assert.ok(t.pedidosSiga.includes('500') && !t.pedidosSiga.includes('800'));
    t.estado.ultima[500] = 1100; t.estado.hoy = true; // compra cargada hoy → última compra (automático)
    const auto = (await t.pedir('GET', '/codigos/500')).body;
    assert.deepStrictEqual(auto.costeo.base, { ...BASE, fuenteBase: 'ultimaCompra', costoUnit: 1100, importe: 1100, costoUltimaCompra: 1100, ingresoHoy: true });
    const forz = await t.pedir('PUT', '/codigos/500', { ...auto, fuenteCosto: 'sistema' });
    assert.strictEqual(forz.status, 200, JSON.stringify(forz.body));
    const b = (await t.pedir('GET', '/codigos/500')).body.costeo.base;
    assert.deepStrictEqual([b.fuenteBase, b.costoUnit, b.automatico], ['sistema', 1000, false]);
    assert.strictEqual((await t.pedir('POST', '/codigos', { ...base(), plu: '501', fuenteCosto: 'reventa' })).body.error, 'Fuente del costo: debe ser sistema o ultimaCompra');
    assert.strictEqual((await t.pedir('POST', '/codigos', { ...base(), plu: '501', venta: 'kg' })).status, 400);
    assert.strictEqual((await t.pedir('POST', '/codigos', { ...base(), plu: '501', fraccionado: { tipo: 'manual', minutos: 1, insumo: 'bolsa' } })).status, 400);
  } finally { t.cerrar(); }
});

test('rutas: costoManual pisa la fuente; sin $/h aviso; sin costo propio → null sin romper la lista', async () => {
  const t = await montar();
  try {
    await t.pedir('POST', '/codigos', base({ manoObraMin: 2, costoManual: 800 }));
    let min = (await t.pedir('GET', '/codigos/500')).body;
    assert.deepStrictEqual([min.costeo.base.costoUnit, min.costeo.base.fuenteBase, min.costeo.base.automatico], [800, 'manual', false]);
    assert.strictEqual(min.costeo.costo, 1150);
    t.estado.costoHora = null;
    min = (await t.pedir('GET', '/codigos/500')).body;
    assert.deepStrictEqual(min.costeo.avisos, ['costoHora']);
    assert.strictEqual(min.costeo.costo, 850);
    await t.pedir('POST', '/codigos', { ...base({ insumos: [] }), plu: '501' });
    const lista = (await t.pedir('GET', '/codigos')).body;
    const sin = lista.find(c => c.plu === '501');
    assert.strictEqual(sin.costeo.costo, null);
    assert.deepStrictEqual(sin.costeo.faltantes, ['base']);
  } finally { t.cerrar(); }
});

test('general: dueño = familia de etiquetado; cambia el costo del PLU propio → a revisar', async () => {
  const t = await montar();
  try {
    await t.pedir('POST', '/codigos', base({ manoObraMin: 2, margenPct: 30 }));
    let g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    assert.deepStrictEqual(g.dueno, { tipo: 'etiquetado', id: 'fe1', nombre: 'Mieles' });
    assert.strictEqual(g.costo, 1350);
    assert.strictEqual(g.venta, 'presentacion');
    const v = await t.pedir('POST', '/codigos/500/validar', { actualizado: g.actualizado });
    assert.strictEqual(v.status, 200, JSON.stringify(v.body));
    g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    assert.strictEqual(g.estado, 'ok');
    t.estado.propio[500] = 1200;
    g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    assert.strictEqual(g.estado, 'a-revisar');
    assert.ok(g.motivos.some(m => m.tipo === 'costo-plu' && m.plu === '500'));
  } finally { t.cerrar(); }
});

// ── Check panda-test: márgenes, descuento, alertas y edición de un etiquetado ──
const r2 = n => Math.round(n * 100) / 100;
const fila500 = async (t, plu = '500') => (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === plu);

test('general: variante de etiquetado — precio sin descuento desde el minorista validado y descuento mayorista', async () => {
  const t = await montar();
  try {
    await t.pedir('POST', '/codigos', base({ manoObraMin: 2, margenPct: 30 }));
    await t.pedir('POST', '/codigos', { plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' } });
    let min = await fila500(t);
    const mp = await t.pedir('PUT', '/codigos/500/margen-produccion', { actualizado: min.actualizado, margenProduccion: 10, forzar: true });
    assert.strictEqual(mp.status, 200, JSON.stringify(mp.body));
    min = await fila500(t);
    const vp = await t.pedir('POST', '/codigos/500/validar-produccion', { actualizado: min.actualizado });
    assert.strictEqual(vp.status, 200, JSON.stringify(vp.body));
    assert.strictEqual(vp.body.validadoProduccion.costo, 1350);
    let v = await fila500(t, '800');
    const ds = await t.pedir('PUT', '/codigos/800/descuento', { actualizado: v.actualizado, descuentoPct: 10, forzar: true });
    assert.strictEqual(ds.status, 200, JSON.stringify(ds.body));
    v = await fila500(t, '800');
    const { margenLocales } = (await t.pedir('GET', '/general')).body;
    assert.deepStrictEqual(v.dueno, { tipo: 'etiquetado', id: 'fe1', nombre: 'Mieles' });
    assert.strictEqual(v.costo, 1350);
    assert.strictEqual(v.baseDescuento, 'precio-minorista');
    assert.strictEqual(v.minoristaValidado, true);
    assert.strictEqual(v.factorUnidad, 1); // minorista y bulto por presentación: sin kg no hace falta factor
    assert.strictEqual(v.precioSinDescuento, r2(1350 * (1 + 10 / 100 + margenLocales / 100)));
    assert.strictEqual(v.descuentoPct, 10);
    assert.strictEqual(v.precioProduccion, r2(v.precioSinDescuento * 0.9));
    const vv = await t.pedir('POST', '/codigos/800/validar-produccion', { actualizado: v.actualizado });
    assert.strictEqual(vv.status, 200, JSON.stringify(vv.body));
    assert.strictEqual(vv.body.validadoProduccion.descuentoPct, 10);
    assert.strictEqual(vv.body.validadoProduccion.precioSinDescuento, v.precioSinDescuento);
  } finally { t.cerrar(); }
});

test('márgenes: etiquetado — tope contra SIGA, variante sin margen propio, validar sin margen o sin costo → 400', async () => {
  const t = await montar();
  try {
    await t.pedir('POST', '/codigos', base({ manoObraMin: 2 }));
    await t.pedir('POST', '/codigos', { plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' } });
    let min = await fila500(t);
    const sinMargen = await t.pedir('POST', '/codigos/500/validar-produccion', { actualizado: min.actualizado });
    assert.strictEqual(sinMargen.status, 400);
    assert.match(sinMargen.body.error || JSON.stringify(sinMargen.body), /margen de producción/);
    const caro = await t.pedir('PUT', '/codigos/500/margen-produccion', { actualizado: min.actualizado, margenProduccion: 200 }); // SIGA 500 = 2000
    assert.strictEqual(caro.status, 400);
    assert.match(JSON.stringify(caro.body), /supera el de SIGA/);
    const ok = await t.pedir('PUT', '/codigos/500/margen-produccion', { actualizado: min.actualizado, margenProduccion: 5 });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    const v = await fila500(t, '800');
    assert.strictEqual((await t.pedir('PUT', '/codigos/800/margen-produccion', { actualizado: v.actualizado, margenProduccion: 5 })).status, 400);
    // sin costo del PLU propio no se valida
    t.estado.propio = {};
    min = await fila500(t);
    assert.strictEqual(min.costo, null);
    assert.strictEqual((await t.pedir('POST', '/codigos/500/validar-produccion', { actualizado: min.actualizado })).status, 400);
  } finally { t.cerrar(); }
});

test('alertas: cuenta etiquetados sin margen y a revisar cuando cambia el costo del PLU propio', async () => {
  const t = await montar();
  try {
    await t.pedir('POST', '/codigos', base({ manoObraMin: 2 }));
    await t.pedir('POST', '/codigos', { ...base({ margenPct: 30 }), plu: '501' });
    t.estado.propio[501] = 400;
    let a = (await t.pedir('GET', '/alertas')).body;
    assert.strictEqual(a.sinMargen, 1); // 500 sin margen
    assert.strictEqual(a.aRevisar, 1); // 501 con margen pero sin validar
    const c = await fila500(t, '501');
    assert.strictEqual((await t.pedir('POST', '/codigos/501/validar', { actualizado: c.actualizado })).status, 200);
    assert.strictEqual((await t.pedir('GET', '/alertas')).body.aRevisar, 0);
    t.estado.propio[501] = 600;
    a = (await t.pedir('GET', '/alertas')).body;
    assert.strictEqual(a.aRevisar, 1);
  } finally { t.cerrar(); }
});

test('edición: etiquetado con variantes no cambia de dueño ni de tipo; sin variantes sí, y kgMP se exige al salir de etiquetado', async () => {
  const t = await montar();
  try {
    await t.pedir('POST', '/codigos', base({ manoObraMin: 2 }));
    await t.pedir('POST', '/codigos', { plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' } });
    const rec = await t.pedir('POST', '/recetas', { nombre: 'R', rindeKg: 1, ingredientes: [{ plu: '302', cantidad: 1, unidad: 'kg' }] });
    assert.strictEqual(rec.status, 200, JSON.stringify(rec.body));
    const recetaId = rec.body.id;
    let min = (await t.pedir('GET', '/codigos/500')).body;
    const aFamilia = await t.pedir('PUT', '/codigos/500', { ...min, dueno: { tipo: 'familia', id: 'nada' }, kgMP: 1 });
    assert.strictEqual(aFamilia.status, 400);
    const aReceta = await t.pedir('PUT', '/codigos/500', { ...min, dueno: { tipo: 'receta', id: recetaId }, kgMP: 1 });
    assert.strictEqual(aReceta.status, 400);
    assert.match(JSON.stringify(aReceta.body), /tiene variantes/);
    const aMayorista = await t.pedir('PUT', '/codigos/500', { ...min, tipo: 'mayorista' });
    assert.strictEqual(aMayorista.status, 400);
    assert.match(JSON.stringify(aMayorista.body), /tiene variantes/);
    // la misma edición dentro de etiquetado sí pasa (mismo dueño)
    const mismo = await t.pedir('PUT', '/codigos/500', { ...min, manoObraMin: 3 });
    assert.strictEqual(mismo.status, 200, JSON.stringify(mismo.body));
    assert.deepStrictEqual(mismo.body.dueno, ETIQ);
    assert.strictEqual(mismo.body.manoObraMin, 3);
    min = (await t.pedir('GET', '/codigos/500')).body;
    assert.strictEqual(min.costeo.costo, 1500); // 1000 + 50 + 3 min a 9000 $/h
    // sin variantes sí puede pasar a receta: exige kgMP y descarta costoManual/manoObraMin
    await t.pedir('POST', '/codigos', { ...base({ costoManual: 700, manoObraMin: 1 }), plu: '501' });
    const sinVar = (await t.pedir('GET', '/codigos/501')).body;
    assert.strictEqual((await t.pedir('PUT', '/codigos/501', { ...sinVar, dueno: { tipo: 'receta', id: recetaId }, kgMP: null })).status, 400);
    const movido = await t.pedir('PUT', '/codigos/501', { ...sinVar, dueno: { tipo: 'receta', id: recetaId }, kgMP: 0.5 });
    assert.strictEqual(movido.status, 200, JSON.stringify(movido.body));
    assert.deepStrictEqual(movido.body.dueno, { tipo: 'receta', id: recetaId });
    assert.ok(!('costoManual' in movido.body) && !('manoObraMin' in movido.body));
  } finally { t.cerrar(); }
});

// ── Familias de etiquetado ──
const FE = '/familias-etiquetado';

test('familias etiquetado: CRUD, 409 por versión, código con familia inexistente → 400, borrar con códigos → 409', async () => {
  const t = await montar();
  try {
    const alta = await t.pedir('POST', FE, { id: 'pisar', nombre: 'Salsas', costosExtra: [{ concepto: 'Caja', importe: 10.255 }] });
    assert.strictEqual(alta.status, 200, JSON.stringify(alta.body));
    const f = alta.body;
    assert.ok(f.id && f.id !== 'pisar' && f.actualizado);
    assert.strictEqual((await t.pedir('POST', FE, { nombre: ' ' })).status, 400);
    const lista = (await t.pedir('GET', FE)).body;
    assert.deepStrictEqual(lista.map(x => [x.nombre, x.extrasUnid, x.cantCodigos]), [['Mieles', 0, 0], ['Salsas', 10.26, 0]]);
    assert.strictEqual((await t.pedir('PUT', `${FE}/${f.id}`, { nombre: 'S' })).status, 400); // sin actualizado
    const ed = await t.pedir('PUT', `${FE}/${f.id}`, { ...f, nombre: 'Salsas 2' });
    assert.strictEqual(ed.status, 200, JSON.stringify(ed.body));
    assert.strictEqual((await t.pedir('PUT', `${FE}/${f.id}`, { ...f, nombre: 'Vieja' })).status, 409);
    assert.strictEqual((await t.pedir('POST', '/codigos', base({ dueno: { tipo: 'etiquetado', id: 'nada' } }))).body.error, 'Familia inexistente');
    assert.strictEqual((await t.pedir('POST', '/codigos', base({ dueno: { tipo: 'etiquetado', id: f.id } }))).status, 200);
    assert.strictEqual((await t.pedir('POST', '/codigos', { plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' } })).status, 200);
    const uno = (await t.pedir('GET', `${FE}/${f.id}`)).body;
    assert.strictEqual(uno.nombre, 'Salsas 2');
    assert.strictEqual(uno.cantCodigos, 2);
    const usada = await t.pedir('DELETE', `${FE}/${f.id}?actualizado=${encodeURIComponent(uno.actualizado)}`);
    assert.strictEqual(usada.status, 409);
    assert.match(usada.body.error, /La usan los códigos 500, 800/);
    assert.strictEqual((await t.pedir('DELETE', `${FE}/fe1?actualizado=viejo`)).status, 409); // versión
    assert.strictEqual((await t.pedir('DELETE', `${FE}/fe1?actualizado=${FAM.actualizado}`)).status, 200);
    assert.strictEqual((await t.pedir('GET', `${FE}/fe1`)).status, 404);
  } finally { t.cerrar(); }
});

test('familias etiquetado: costos extra suman al costo (base y variante) y cambiarlos pone el código a revisar', async () => {
  const t = await montar();
  try {
    let f = (await t.pedir('PUT', `${FE}/fe1`, { ...FAM, costosExtra: [{ concepto: 'Caja', importe: 50 }] })).body;
    await t.pedir('POST', '/codigos', base({ manoObraMin: 2, margenPct: 30 }));
    await t.pedir('POST', '/codigos', { plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' } });
    const [min, bulto] = (await t.pedir('GET', '/codigos')).body;
    assert.deepStrictEqual(min.costeo.extras, { familia: 'Mieles', lineas: [{ concepto: 'Caja', importe: 50 }], importe: 50 });
    assert.strictEqual(min.costeo.costo, 1400); // 1000 + 50 + 300 + 50
    assert.strictEqual(bulto.costeo.costo, 1400);
    let g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    assert.strictEqual((await t.pedir('POST', '/codigos/500/validar', { actualizado: g.actualizado })).status, 200);
    assert.strictEqual((await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500').estado, 'ok');
    f = (await t.pedir('PUT', `${FE}/fe1`, { ...f, costosExtra: [{ concepto: 'Caja', importe: 100 }] })).body;
    g = (await t.pedir('GET', '/general')).body.codigos.find(c => c.plu === '500');
    assert.strictEqual(g.costo, 1450);
    assert.strictEqual(g.estado, 'a-revisar');
    assert.ok(g.motivos.some(m => m.tipo === 'costo-plu' && m.plu === 'extras:fe1' && m.antes === 50 && m.ahora === 100));
  } finally { t.cerrar(); }
});
