'use strict';
// Helpers puros del master-detail Recetas | Códigos (rediseño Producción F1). Scripts de browser: sin `document`
// sólo exportan. La grilla usa prrNum/prrTxt como globales (en el navegador vienen del editor de receta).
const test = require('node:test');
const assert = require('node:assert');
const rec = require('../public/js/precios_prod_recetas.js');
const ed = require('../public/js/precios_prod_receta_editor.js');
const lista = require('../public/js/precios_prod_lista.js');
globalThis.prrNum = ed.prrNum;
globalThis.prrTxt = n => (n == null ? '' : String(n).replace('.', ','));
const grilla = require('../public/js/precios_prod_codigos_grilla.js');
const herencia = require('../lib/precios_produccion_herencia.js');
const { costearReceta } = require('../lib/precios_produccion.js');

const BASE = { nombre: 'Pepas', rendimientoKg: 10, mermaPct: 5, materiasPrimas: [
  { plu: '100', cantidad: 4, unidad: 'kg' }, { plu: '200', cantidad: 2, unidad: 'kg' }, { plu: '300', cantidad: 6, unidad: 'u' },
] };
const COSTOS = { 100: 1000, 200: 500, 300: 20, 400: 3000 };
const costoDeFront = plu => (COSTOS[plu] != null ? { nombre: 'P' + plu, costoUnit: COSTOS[plu] } : undefined);
const edVar = (extra = {}) => ({ esVar: true, nombre: 'Membrillo', rend: '', merma: '', items: [], sob: {}, quita: [], ...extra });

test('filasReceta: variante marca heredada, sobrescrita, quitada y propia', () => {
  const e = edVar({ sob: { 100: '5' }, quita: ['200'], items: [{ plu: '400', cant: '1', unidad: 'kg' }] });
  const filas = ed.filasReceta(e, BASE.materiasPrimas, costoDeFront);
  assert.deepStrictEqual(filas.map(f => [f.plu, f.origen]), [['100', 'sobrescrita'], ['200', 'quitada'], ['300', 'heredada'], ['400', 'propia']]);
  assert.strictEqual(filas[0].cant, '5');
  assert.strictEqual(filas[0].baseCant, 4);
  assert.strictEqual(filas[0].importe, 5000);
  assert.strictEqual(filas[3].i, 0);
});

test('filasReceta: base sólo muestra sus filas propias; sin costo el importe queda null', () => {
  const filas = ed.filasReceta({ esVar: false, items: [{ plu: '999', cant: '2', unidad: 'kg' }] }, BASE.materiasPrimas, costoDeFront);
  assert.deepStrictEqual(filas.map(f => [f.origen, f.importe]), [['propia', null]]);
});

test('rindeEfectivo de variante coincide con rendimientoVariante del back (sobrescribe, quita, extras, filas en u)', () => {
  const casos = [
    { sobrescribe: {}, quita: [], extras: [] },
    { sobrescribe: { 100: 5 }, quita: ['200'], extras: [{ plu: '400', cantidad: 1.5, unidad: 'kg' }] },
    { sobrescribe: { 300: 9 }, quita: [], extras: [{ plu: '400', cantidad: 2, unidad: 'u' }] },
  ];
  for (const v of casos) {
    const e = edVar({ sob: Object.fromEntries(Object.entries(v.sobrescribe).map(([k, c]) => [k, String(c)])), quita: v.quita,
      items: v.extras.map(x => ({ plu: x.plu, cant: String(x.cantidad), unidad: x.unidad })) });
    const filas = ed.filasReceta(e, BASE.materiasPrimas, costoDeFront);
    assert.strictEqual(ed.rindeEfectivo(e, BASE, filas), herencia.rendimientoVariante({ ...v, varianteDe: 'b' }, BASE));
  }
});

test('rindeEfectivo: el explícito manda; base sin rinde → null', () => {
  assert.strictEqual(ed.rindeEfectivo(edVar({ rend: '12,5' }), BASE, []), 12.5);
  assert.strictEqual(ed.rindeEfectivo({ esVar: false, rend: '' }, null, []), null);
});

test('mermaEfectiva: propia, heredada de la base o 0', () => {
  assert.strictEqual(ed.mermaEfectiva(edVar({ merma: '3' }), BASE), 3);
  assert.strictEqual(ed.mermaEfectiva(edVar(), BASE), 5);
  assert.strictEqual(ed.mermaEfectiva({ esVar: false, merma: '' }, BASE), 0);
});

test('costoVivo coincide con costearReceta del back para una variante con delta', () => {
  const variante = { nombre: 'Membrillo', varianteDe: 'b', sobrescribe: { 100: 5 }, quita: ['200'], extras: [{ plu: '400', cantidad: 1.25, unidad: 'kg' }] };
  const back = costearReceta({ receta: variante, recetasDelProducto: { b: BASE }, costoDe: plu => ({ costo: COSTOS[plu] }) });
  const e = edVar({ sob: { 100: '5' }, quita: ['200'], items: [{ plu: '400', cant: '1,25', unidad: 'kg' }] });
  const filas = ed.filasReceta(e, BASE.materiasPrimas, costoDeFront);
  const vivo = ed.costoVivo(filas, ed.rindeEfectivo(e, BASE, filas), ed.mermaEfectiva(e, BASE));
  assert.strictEqual(vivo.costoBatch, back.costoBatch);
  assert.strictEqual(vivo.costoKg, back.costoKg);
});

test('costoVivo: falta costo, rinde 0 o merma 100 → null (con la lista de faltantes)', () => {
  const filas = [{ plu: '1', origen: 'propia', importe: null }, { plu: '2', origen: 'quitada', importe: null }];
  assert.deepStrictEqual(ed.costoVivo(filas, 10, 0), { costoBatch: null, costoKg: null, faltan: ['1'] });
  const ok = [{ plu: '1', origen: 'propia', importe: 100 }];
  assert.strictEqual(ed.costoVivo(ok, 0, 0).costoKg, null);
  assert.strictEqual(ed.costoVivo(ok, 10, 100).costoKg, null);
  assert.strictEqual(ed.costoVivo(ok, 10, 0).costoKg, 10);
});

test('errorReceta: nombre, base vacía, rinde, merma, cantidades y sobrescrituras', () => {
  const base = { esVar: false, nombre: 'X', rend: '10', merma: '', items: [{ plu: '1', cant: '2' }], sob: {} };
  assert.strictEqual(ed.errorReceta(base), '');
  assert.match(ed.errorReceta({ ...base, nombre: ' ' }), /nombre/);
  assert.match(ed.errorReceta({ ...base, items: [] }), /al menos un ingrediente/);
  assert.match(ed.errorReceta({ ...base, rend: '0' }), /rinde/);
  assert.match(ed.errorReceta({ ...base, merma: '100' }), /merma/);
  assert.match(ed.errorReceta({ ...base, items: [{ plu: '1', cant: '' }] }), /cantidad de 1/);
  assert.strictEqual(ed.errorReceta(edVar({ nombre: 'V' })), '');
  assert.match(ed.errorReceta(edVar({ rend: '-1' })), /rinde propio/);
  assert.match(ed.errorReceta(edVar({ sob: { 100: '0' } })), /sobrescrita de 100/);
});

test('bodyReceta2: manda actualizado siempre y no manda sobrescrituras iguales a la base ni de filas quitadas', () => {
  const e = edVar({ sob: { 100: '4', 200: '3', 300: '7,5' }, quita: ['200'], items: [{ plu: '400', cant: '1,5', unidad: 'kg' }] });
  assert.deepStrictEqual(ed.bodyReceta2(e, 'b', BASE.materiasPrimas, ''), {
    nombre: 'Membrillo', actualizado: '', varianteDe: 'b', extras: [{ plu: '400', cantidad: 1.5, unidad: 'kg' }],
    sobrescribe: { 300: 7.5 }, quita: ['200'],
  });
  const base = ed.bodyReceta2({ esVar: false, nombre: ' Pepas ', rend: '10', merma: '0', items: [{ plu: '1', cant: '2', unidad: 'kg' }] }, null, [], 'T1');
  assert.deepStrictEqual(base, { nombre: 'Pepas', rendimientoKg: 10, mermaPct: 0, actualizado: 'T1', materiasPrimas: [{ plu: '1', cantidad: 2, unidad: 'kg' }] });
});

test('estructuraProducto y presentacionesQueUsan: base, variantes con códigos y faltantes', () => {
  const det = {
    definicion: { recetas: { b: { nombre: 'Base' }, v1: { nombre: 'Membrillo', varianteDe: 'b' }, v2: { nombre: 'Batata', varianteDe: 'b' } },
      presentaciones: { 11: { recetaId: 'v1' }, 12: { recetaId: 'v1' }, 13: { recetaId: 'b' } } },
    recetas: { b: { faltantes: ['rendimientoKg'] }, v1: { faltantes: [] } },
  };
  const est = rec.estructuraProducto(det);
  assert.strictEqual(est.baseId, 'b');
  assert.strictEqual(est.baseIncompleta, true);
  assert.deepStrictEqual(est.variantes.map(v => [v.id, v.codigos, v.falta]), [['v1', 2, false], ['v2', 0, true]]);
  assert.strictEqual(rec.presentacionesQueUsan(det, 'b'), 3);
  assert.strictEqual(rec.presentacionesQueUsan(det, 'v2'), 0);
  assert.deepStrictEqual(rec.estructuraProducto(null), { baseId: null, baseTab: 'base', baseNombre: null, baseIncompleta: false, variantes: [] });
});

test('costosDeDetalle: un costo conocido no lo pisa una línea sin costo', () => {
  const m = rec.costosDeDetalle({ recetas: { a: { componentes: [{ plu: 1, nombre: 'Harina', costoUnit: 5 }] }, b: { componentes: [{ plu: 1, costoUnit: null }] } } });
  assert.deepStrictEqual(m.get('1'), { nombre: 'Harina', costoUnit: 5 });
});

test('claveSiguiente: flechas de pestañas dan la vuelta en los dos sentidos', () => {
  assert.strictEqual(rec.claveSiguiente(['a', 'b', 'c'], 'c', 1), 'a');
  assert.strictEqual(rec.claveSiguiente(['a', 'b', 'c'], 'a', -1), 'c');
  assert.strictEqual(rec.claveSiguiente(['a', 'b', 'c'], 'a', 1), 'b');
});

test('lista: filtro y motivo de advertencia', () => {
  const ps = [{ nombre: 'Pepas' }, { nombre: 'Granola' }];
  assert.deepStrictEqual(lista.filtrarProductosRecetas(ps, ' pep').map(p => p.nombre), ['Pepas']);
  assert.strictEqual(lista.filtrarProductosRecetas(null, 'x').length, 0);
  assert.match(lista.motivoAdvertenciaProducto({ faltantes: 1, presentaciones: 2 }), /incompleta/);
  assert.strictEqual(lista.motivoAdvertenciaProducto({ faltantes: 0, presentaciones: 0 }), 'Sin códigos cargados');
  assert.strictEqual(lista.motivoAdvertenciaProducto({ faltantes: 0, presentaciones: 3 }), '');
  const est = { baseIncompleta: true, variantes: [{ sinCodigos: true, recetaIncompleta: false }, { sinCodigos: true, recetaIncompleta: true }] };
  assert.strictEqual(lista.motivoAdvertenciaProducto({}, est), '2 variedades sin códigos · 2 recetas incompletas');
});

test('grilla: parseo de insumo y de "Otros"', () => {
  assert.deepStrictEqual(grilla.prcParseInsumo('123'), { plu: '123', cantidad: 1 });
  assert.deepStrictEqual(grilla.prcParseInsumo(' 123 × 2,5 '), { plu: '123', cantidad: 2.5 });
  assert.strictEqual(grilla.prcParseInsumo(''), null);
  assert.ok(grilla.prcParseInsumo('abc').error);
  assert.ok(grilla.prcParseInsumo('12x0').error);
  assert.deepStrictEqual(grilla.prcParseOtros('1, 2x3; '), [{ plu: '1', cantidad: 1 }, { plu: '2', cantidad: 3 }]);
  assert.ok(grilla.prcParseOtros('1, zz').error);
});

test('grilla: código API → fila (roles a columnas, rol repetido a Otros, Sin SIGA)', () => {
  const f = grilla.prcFilaDeCodigo({ plu: '7001', kgPorUnidad: 0.5, minutosPorUnidad: 2, insumos: [
    { plu: '1', cantidad: 1, rol: 'envase' }, { plu: '2', cantidad: 2, rol: 'envase' }, { plu: '3', cantidad: 1, rol: 'etiqueta' }, { plu: '4', cantidad: 1.5, rol: null },
  ] }, 'Pepas 500', 120);
  assert.deepStrictEqual([f.plu, f.kg, f.min, f.env, f.tapa, f.etq, f.otros, f.costo, f.estado.t], ['7001', '0,5', '2', '1', '', '3', '2×2, 4×1,5', 120, 'ok']);
  const s = grilla.prcFilaDeCodigo({ plu: 'n-1', sinSiga: true, kgPorUnidad: 1 });
  assert.deepStrictEqual([s.sinSiga, s.estado], [true, { t: 'sin', m: 'Sin SIGA' }]);
});

test('grilla: armado del lote omite Sin SIGA, guarda índices y valida en cliente', () => {
  const filas = [
    grilla.prcNuevaFila({ plu: '7001', kg: '0,5', env: '1', otros: '9×2', min: '' }),
    grilla.prcNuevaFila({ plu: 'n-1', kg: '1', sinSiga: true }),
    grilla.prcNuevaFila({ plu: '7002', kg: '1', min: '3' }),
  ];
  const r = grilla.prcArmarLote(filas);
  assert.deepStrictEqual(r.errores, []);
  assert.deepStrictEqual(r.indices, [0, 2]);
  assert.deepStrictEqual(r.codigos, [
    { plu: '7001', kgPorUnidad: 0.5, insumos: [{ plu: '1', cantidad: 1, rol: 'envase' }, { plu: '9', cantidad: 2 }] },
    { plu: '7002', kgPorUnidad: 1, minutosPorUnidad: 3 },
  ]);
  const mal = grilla.prcArmarLote([
    grilla.prcNuevaFila({ plu: '', kg: '0' }), grilla.prcNuevaFila({ plu: '5', kg: '1', env: '8', otros: '8' }), grilla.prcNuevaFila({ plu: '5', kg: '1', min: '-1' }),
  ]);
  assert.deepStrictEqual(mal.errores.map(e => [e.i, e.campo]), [[0, 'plu'], [0, 'kg'], [1, 'otros'], [2, 'plu'], [2, 'min']]);
});

test('grilla: errores[{fila}] del server se ubican por indices (saltea Sin SIGA) y en su columna', () => {
  const { indices } = grilla.prcArmarLote([
    grilla.prcNuevaFila({ plu: 'n-1', sinSiga: true }), grilla.prcNuevaFila({ plu: '1', kg: '1' }), grilla.prcNuevaFila({ plu: '2', kg: '1' }),
  ]);
  assert.strictEqual(indices[1], 2); // errores[{fila:1}] → tercera fila de la grilla
  assert.strictEqual(grilla.prcCampoDeError('plu: no existe en SIGA'), 'plu');
  assert.strictEqual(grilla.prcCampoDeError('kgPorUnidad: tiene que ser > 0'), 'kg');
  assert.strictEqual(grilla.prcCampoDeError('minutosPorUnidad: inválido'), 'min');
  assert.strictEqual(grilla.prcCampoDeError('insumos[0].plu: no existe'), 'otros');
  assert.strictEqual(grilla.prcCampoDeError(undefined), 'plu');
});

test('grilla: pegado de Excel acepta TSV con CRLF, ignora líneas vacías y rechaza con número de línea', () => {
  const r = grilla.prcParsearPegado('7001\t0,5\t1\t\t3\t9x2\r\n\r\nabc\t1\n7002\t0\n7003\t1\tzz\n7004\t2');
  assert.deepStrictEqual(r.filas, [
    { plu: '7001', kg: '0,5', env: '1', tapa: '', etq: '3', otros: '9x2' }, { plu: '7004', kg: '2', env: '', tapa: '', etq: '', otros: '' },
  ]);
  assert.deepStrictEqual(r.rechazos.map(x => x.linea), [3, 4, 5]);
  assert.deepStrictEqual(grilla.prcParsearPegado(''), { filas: [], rechazos: [] });
});

test('prrPedir: fetch que rechaza por red → {ok:false,status:0} con mensaje, sin lanzar', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  try {
    const r = await rec.prrPedir('PUT', '/x', { a: 1 });
    assert.deepStrictEqual(r, { status: 0, ok: false, datos: { error: rec.PRR_MSG_RED } });
  } finally { globalThis.fetch = orig; }
});

test('prrPedir: respuesta HTTP normal conserva status y datos', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 409, ok: false, json: async () => ({ error: 'x' }) });
  try {
    const r = await rec.prrPedir('GET', '/x');
    assert.strictEqual(r.status, 409); assert.strictEqual(r.ok, false); assert.strictEqual(r.datos.error, 'x');
  } finally { globalThis.fetch = orig; }
});
