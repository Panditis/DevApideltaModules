'use strict';
// Recetas como ingrediente de otras recetas (subrecetas): costeo en vivo, validación y borrado.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const crearRutasProd2 = require('../routes/rutas_prod2');
const { crearStore } = require('../lib/prod2_store');
const { costeadorRecetas, plusDeReceta } = require('../lib/prod2_costeo');

const A = { id: 'A', nombre: 'Base', rindeKg: 10, mermaPct: 0, ingredientes: [{ plu: '100', cantidad: 10, unidad: 'kg' }], costosIndirectos: [{ concepto: 'Luz', importe: 1 }] };
const B = { id: 'B', nombre: 'Intermedia', rindeKg: 5, mermaPct: 0, ingredientes: [{ recetaId: 'A', cantidad: 2, unidad: 'kg' }, { plu: '200', cantidad: 3, unidad: 'kg' }] };
const C = { id: 'C', nombre: 'Final', rindeKg: 1, mermaPct: 0, ingredientes: [{ recetaId: 'B', cantidad: 1, unidad: 'kg' }] };

test('costo con subreceta: cantidad × costoKg completo de la subreceta, línea rol receta', () => {
  const costeo = costeadorRecetas([A, B], p => ({ 100: 5, 200: 10 })[p], {});
  assert.equal(costeo('A').costoKg, 6); // 10×5/10 + 1 indirecto
  const b = costeo('B');
  assert.deepStrictEqual(b.lineas.find(l => l.rol === 'receta'), { rol: 'receta', recetaId: 'A', nombre: 'Base', cantidad: 2, unidad: 'kg', costoUnit: 6, importe: 12 });
  assert.equal(b.costoKg, 8.4); // (12 + 30) / 5
  assert.deepStrictEqual(plusDeReceta(C, new Map([A, B, C].map(r => [r.id, r]))).sort(), ['100', '200']);
});

test('recálculo en cadena de 2 niveles: cambia la base, cambian las que la usan', () => {
  const costos = { 100: 5, 200: 10 };
  assert.equal(costeadorRecetas([A, B, C], p => costos[p], {})('C').costoKg, 8.4);
  costos[100] = 7; // A = 8 → B = (16 + 30) / 5 = 9.2 → C = 9.2
  assert.equal(costeadorRecetas([A, B, C], p => costos[p], {})('C').costoKg, 9.2);
  const A2 = { ...A, costosIndirectos: [{ concepto: 'Luz', importe: 3 }] }; // cambio en la definición de la base
  assert.equal(costeadorRecetas([A2, B, C], p => costos[p], {})('C').costoKg, 10);
});

test('faltante: subreceta sin costoKg → receta:<id> y costoKg null en toda la cadena', () => {
  const costeo = costeadorRecetas([A, B, C], p => ({ 200: 10 })[p], {});
  assert.deepStrictEqual(costeo('B').faltantes, ['receta:A']);
  assert.equal(costeo('B').costoKg, null);
  assert.deepStrictEqual(costeo('C').faltantes, ['receta:B']);
  assert.equal(costeo('C').costoKg, null);
  assert.deepStrictEqual(costeadorRecetas([B], () => 10, {})('B').faltantes, ['receta:A']); // inexistente (dato viejo)
});

async function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prod2-sub-'));
  const ruta = path.join(dir, 'produccion_v2.json');
  const store = crearStore(ruta);
  const app = express();
  app.use(express.json());
  app.use(crearRutasProd2({
    store,
    plusV2: () => new Set(),
    plusEnSiga: async plus => new Set(plus),
    costosMP: async plus => new Map(plus.map(p => [p, { costo: 10, fuente: 'mock', porActualizar: false }])),
    costeoFraccionado: () => ({}),
  }));
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/precios/prod2/recetas`;
  const pedir = async (metodo, url, body) => {
    const r = await fetch(base + url, { method: metodo, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { pedir, leer: () => JSON.parse(fs.readFileSync(ruta, 'utf8')), cerrar: () => server.close() };
}
const sinId = ({ id, ...r }) => r;

test('rutas: alta con subreceta, costeo en vivo, validaciones 400 y borrado 409', async () => {
  const t = await montar();
  try {
    const a = (await t.pedir('POST', '', sinId(A))).body;
    const b = (await t.pedir('POST', '', { ...sinId(B), ingredientes: [{ recetaId: a.id, cantidad: 2 }, { plu: '200', cantidad: 3, unidad: 'kg' }] }));
    assert.equal(b.status, 200);
    assert.deepStrictEqual(b.body.ingredientes[0], { recetaId: a.id, cantidad: 2, unidad: 'kg' });
    const c = (await t.pedir('POST', '', { ...sinId(C), ingredientes: [{ recetaId: b.body.id, cantidad: 1 }] })).body;

    // costeo: A = 10×10/10 + 1 = 11; B = (2×11 + 30)/5 = 10.4; C = 10.4
    const det = (await t.pedir('GET', `/${c.id}`)).body;
    assert.deepStrictEqual(det.costeo.lineas[0], { rol: 'receta', recetaId: b.body.id, nombre: 'Intermedia', cantidad: 1, unidad: 'kg', costoUnit: 10.4, importe: 10.4 });
    assert.equal(det.costeo.costoKg, 10.4);
    // editar la base recalcula la final
    await t.pedir('PUT', `/${a.id}`, { ...a, costosIndirectos: [{ concepto: 'Luz', importe: 6 }] });
    assert.equal((await t.pedir('GET', `/${c.id}`)).body.costeo.costoKg, 12.4); // A = 16 → B = (32+30)/5

    const err = async (metodo, url, body) => { const r = await t.pedir(metodo, url, body); assert.equal(r.status, 400, JSON.stringify(r.body)); return r.body.error; };
    const aAct = t.leer().recetas.find(r => r.id === a.id);
    // autorreferencia
    assert.match(await err('PUT', `/${a.id}`, { ...aAct, ingredientes: [{ recetaId: a.id, cantidad: 1 }] }), /"Base" no puede usarse a sí misma/);
    // ciclo directo: A usa B, y B ya usa A
    assert.match(await err('PUT', `/${a.id}`, { ...aAct, ingredientes: [{ recetaId: b.body.id, cantidad: 1 }] }), /ciclo \(Base → Intermedia → Base\)/);
    // ciclo indirecto: A usa C → B → A
    assert.match(await err('PUT', `/${a.id}`, { ...aAct, ingredientes: [{ recetaId: c.id, cantidad: 1 }] }), /No se puede usar "Final" en "Base": se forma un ciclo \(Base → Final → Intermedia → Base\)/);
    // inexistente y cantidad <= 0
    assert.match(await err('POST', '', { ...sinId(C), ingredientes: [{ recetaId: 'nope', cantidad: 1 }] }), /Ingrediente 1: la receta nope no existe/);
    assert.match(await err('POST', '', { ...sinId(C), ingredientes: [{ recetaId: a.id, cantidad: 0 }] }), /Ingrediente 1 \(receta "Base"\): debe ser un número mayor a 0/);
    assert.match(await err('POST', '', { ...sinId(C), ingredientes: [{ recetaId: a.id, cantidad: 1 }, { recetaId: a.id, cantidad: 2 }] }), /"Base" está repetida/);

    // borrado bloqueado: A la usa B
    const del = await t.pedir('DELETE', `/${a.id}?actualizado=${encodeURIComponent(aAct.actualizado)}`);
    assert.equal(del.status, 409);
    assert.match(del.body.error, /La usan como componente las recetas "Intermedia"/);
    // C no la usa nadie: se borra
    assert.equal((await t.pedir('DELETE', `/${c.id}?actualizado=${encodeURIComponent(c.actualizado)}`)).status, 200);
  } finally { t.cerrar(); }
});

// ── QA: memo, ciclos guardados, validación de ciclos largos y consumidores de ingredientes ──────
const { validarReceta, validarCodigo } = require('../lib/prod2_modelo');
const { componentesDe } = require('../lib/prod2_revision');
const { costearCodigos } = require('../lib/prod2_costear');
const { diffIngredientes } = require('../routes/rutas_prod2');

test('memo: subreceta compartida (diamante) se costea una sola vez', () => {
  const B2 = { ...B, id: 'B2', nombre: 'Otra intermedia' };
  const D = { id: 'D', nombre: 'Diamante', rindeKg: 1, mermaPct: 0, ingredientes: [{ recetaId: 'B', cantidad: 1 }, { recetaId: 'B2', cantidad: 1 }] };
  let llamadas100 = 0;
  const costeo = costeadorRecetas([A, B, B2, D], p => { if (p === '100') llamadas100 += 1; return ({ 100: 5, 200: 10 })[p]; }, {});
  assert.equal(costeo('D').costoKg, 16.8); // 8.4 + 8.4
  assert.equal(llamadas100, 1);
  assert.strictEqual(costeo('nope'), null);
});

test('ciclo guardado (dato corrupto): el costeo y plusDeReceta terminan, sin costo', () => {
  const X = { id: 'X', nombre: 'X', rindeKg: 1, mermaPct: 0, ingredientes: [{ recetaId: 'Y', cantidad: 1 }, { plu: '100', cantidad: 1, unidad: 'kg' }] };
  const Y = { id: 'Y', nombre: 'Y', rindeKg: 1, mermaPct: 0, ingredientes: [{ recetaId: 'X', cantidad: 1 }] };
  const Z = { id: 'Z', nombre: 'Z', rindeKg: 1, mermaPct: 0, ingredientes: [{ recetaId: 'Z', cantidad: 1 }] };
  const costeo = costeadorRecetas([X, Y, Z], () => 5, {});
  assert.equal(costeo('X').costoKg, null);
  assert.equal(costeo('Y').costoKg, null);
  assert.deepStrictEqual(costeo('Z').faltantes, ['receta:Z']);
  assert.deepStrictEqual(plusDeReceta(X, new Map([X, Y].map(r => [r.id, r]))), ['100']);
});

test('validarReceta: ciclo indirecto de 4 recetas y receta nueva (sin id) no cierra ciclo', () => {
  const r = (id, sub) => ({ id, nombre: `R${id}`, rindeKg: 1, mermaPct: 0, ingredientes: sub ? [{ recetaId: sub, cantidad: 1 }] : [{ plu: '100', cantidad: 1, unidad: 'kg' }] });
  const guardadas = [r('1', '2'), r('2', '3'), r('3', '4'), r('4')];
  assert.throws(() => validarReceta(r('4', '1'), { recetas: guardadas }), /se forma un ciclo \(R4 → R1 → R2 → R3 → R4\)/);
  assert.throws(() => validarReceta(r('4', '3'), { recetas: guardadas }), /ciclo \(R4 → R3 → R4\)/);
  // camino repetido sin ciclo (1 → 4 directo y 1 → 2 → 3 → 4) es válido
  assert.doesNotThrow(() => validarReceta({ ...r('1'), ingredientes: [{ recetaId: '2', cantidad: 1 }, { recetaId: '4', cantidad: 1 }] }, { recetas: guardadas }));
  const { id, ...nueva } = r('9', '1');
  assert.deepStrictEqual(validarReceta(nueva, { recetas: guardadas }).ingredientes, [{ recetaId: '1', cantidad: 1, unidad: 'kg' }]);
  assert.throws(() => validarReceta({ ...nueva, ingredientes: [{ recetaId: '  ', cantidad: 1 }] }, { recetas: guardadas }), /elegí la receta/);
  // PLU y subreceta en la misma receta, sin plusValidos de SIGA para la subreceta
  const mixta = validarReceta({ ...nueva, ingredientes: [{ plu: '100', cantidad: 1, unidad: 'kg' }, { recetaId: '4', cantidad: 2 }] }, { recetas: guardadas, plusValidos: new Set(['100']) });
  assert.equal(mixta.ingredientes.length, 2);
});

test('consumidores de ingredientes con filas sin plu: diff SIGA, reglas de código, "a revisar" y costeo masivo', async () => {
  const d = diffIngredientes([{ recetaId: 'A', cantidad: 2, unidad: 'kg' }, { plu: '100', cantidad: 1, unidad: 'kg' }], [{ plu: '100', cantidad: 1, unidad: 'kg' }]);
  assert.deepStrictEqual([d.nuevos.length, d.quitados.length, d.cambiados.length], [0, 0, 0]);

  const datos = { recetas: [A, B, C], familias: [], codigos: [] };
  const cod = { plu: '500', dueno: { tipo: 'receta', id: 'C' }, kgMP: 1, tipo: 'minorista', insumos: [] };
  assert.deepStrictEqual(validarCodigo(cod, { datos }).dueno, cod.dueno);
  assert.throws(() => validarCodigo({ ...cod, plu: '200' }, { datos }), /ingrediente o insumo de una receta v2/);

  const recetas = new Map([A, B, C].map(r => [r.id, r]));
  const comp = componentesDe(cod, { recetas, familias: new Map() }, { entradaDe: p => ({ costo: 1, fuente: 'siga' }) });
  assert.deepStrictEqual(comp.map(c => c.plu).sort(), ['100', '200']);

  const res = await costearCodigos({ ...datos, codigos: [cod] }, {
    costosMP: async plus => new Map(plus.map(p => [p, { costo: ({ 100: 5, 200: 10 })[p] }])),
    nombresDe: async () => new Map(), cf: {},
  });
  assert.equal(res.lista[0].fuente.costoKg, 8.4); // C = B = 8.4 en cadena
  assert.equal(res.lista[0].costeo.costo, 8.4);
});

test('aplicar-importacion conserva las subrecetas; importar-siga no las cuenta en el diff', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prod2-sub-imp-'));
  const app = express();
  app.use(express.json());
  app.use(crearRutasProd2({
    store: crearStore(path.join(dir, 'produccion_v2.json')),
    plusV2: () => new Set(), plusEnSiga: async plus => new Set(plus),
    costosMP: async plus => new Map(plus.map(p => [p, { costo: 10 }])), costeoFraccionado: () => ({}),
    formulaSiga: async () => ({ plu: '900', nombre: 'F', componentes: [{ plu: '300', cantPorUnidad: 4, tipo: 'otro' }] }),
  }));
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/precios/prod2/recetas`;
  const pedir = async (metodo, url, body) => { const r = await fetch(base + url, { method: metodo, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  try {
    const a = (await pedir('POST', '', sinId(A))).body;
    const b = (await pedir('POST', '', { ...sinId(B), ingredientes: [{ recetaId: a.id, cantidad: 2 }, { plu: '200', cantidad: 3, unidad: 'kg' }] })).body;
    const imp = (await pedir('POST', `/${b.id}/importar-siga`, { pluOrigen: '900' })).body;
    assert.deepStrictEqual(imp.diff.quitados.map(i => i.plu), ['200']);
    const ap = await pedir('POST', `/${b.id}/aplicar-importacion`, { pluOrigen: '900', expectedActualizado: b.actualizado });
    assert.equal(ap.status, 200, JSON.stringify(ap.body));
    assert.deepStrictEqual(ap.body.ingredientes, [{ plu: '300', cantidad: 4, unidad: 'kg' }, { recetaId: a.id, cantidad: 2, unidad: 'kg' }]);
    // GET del listado: subreceta incluida en el conteo de ingredientes, sin romper
    assert.equal((await pedir('GET', '')).body.find(r => r.id === b.id).ingredientes.length, 2);
  } finally { server.close(); }
});
