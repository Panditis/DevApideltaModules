'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const crearRutasProd2 = require('../routes/rutas_prod2');
const { crearStore } = require('../lib/prod2_store');

const SIGA = new Set(['100', '200', '300', '900']);
const FORMULA = { plu: '900', nombre: 'Granola', mensaje: null, componentes: [
  { plu: '100', cantPorUnidad: 2, tipo: 'otro' }, { plu: '300', cantPorUnidad: 1, tipo: 'otro' }, { plu: '200', cantPorUnidad: 1, tipo: 'envase' },
] };

async function montar({ sigaCaido = false, nombres } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prod2-'));
  const ruta = path.join(dir, 'produccion_v2.json');
  const store = crearStore(ruta);
  const app = express();
  app.use(express.json());
  app.use(crearRutasProd2({
    store,
    plusV2: () => new Set(['555']),
    plusEnSiga: async plus => { if (sigaCaido) throw new Error('down'); return new Set(plus.filter(p => SIGA.has(p))); },
    costosMP: async plus => new Map(plus.map(p => [p, { costo: 10, fuente: 'mock', porActualizar: false }])),
    formulaSiga: async () => { if (sigaCaido) throw new Error('down'); return FORMULA; },
    nombresSiga: nombres && (async plus => { if (nombres === 'caido') throw new Error('down'); return new Map(plus.map(p => [p, `N${p}`])); }),
  }));
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/precios/prod2/recetas`;
  const pedir = async (metodo, url, body) => {
    const r = await fetch(base + url, { method: metodo, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const leer = () => (fs.existsSync(ruta) ? JSON.parse(fs.readFileSync(ruta, 'utf8')) : null);
  return { pedir, leer, store, cerrar: () => server.close() };
}

const RECETA = { nombre: 'Base', rindeKg: 10, mermaPct: 0, ingredientes: [{ plu: '100', cantidad: 5, unidad: 'kg' }], costosIndirectos: { manoObra: 2 } };

test('CRUD de recetas con costeo y 409', async () => {
  const t = await montar();
  try {
    const alta = await t.pedir('POST', '', RECETA);
    assert.equal(alta.status, 200);
    const { id, actualizado } = alta.body;
    assert.equal((await t.pedir('GET', '')).body.length, 1);
    const det = await t.pedir('GET', `/${id}`);
    assert.equal(det.body.costeo.costoKg, 5); // 5×10 / 10; conceptos fijos viejos del body → []
    assert.ok(!('costoKgMayorista' in det.body.costeo));
    assert.deepStrictEqual(t.leer().recetas[0].costosIndirectos, []);
    const ed = await t.pedir('PUT', `/${id}`, { ...RECETA, nombre: 'Otra', costosIndirectos: [{ concepto: 'Mano de obra', importe: 1.5 }], actualizado });
    assert.equal(ed.status, 200);
    const det2 = (await t.pedir('GET', `/${id}`)).body;
    assert.deepStrictEqual(det2.costosIndirectos, [{ concepto: 'Mano de obra', importe: 1.5 }]);
    assert.deepStrictEqual([det2.costeo.indirectosKg, det2.costeo.costoKg], [1.5, 6.5]); // 5 + 1.5
    assert.equal((await t.pedir('PUT', `/${id}`, { ...RECETA, costosIndirectos: [{ concepto: 'A', importe: -1 }], actualizado: ed.body.actualizado })).status, 400);
    assert.equal((await t.pedir('POST', '', { ...RECETA, costosIndirectos: 'x' })).status, 400);
    assert.equal((await t.pedir('PUT', `/${id}`, { ...RECETA, actualizado })).status, 409);
    assert.equal((await t.pedir('PUT', `/${id}`, RECETA)).status, 400);
    assert.equal((await t.pedir('DELETE', `/${id}?actualizado=${encodeURIComponent(actualizado)}`)).status, 409);
    assert.equal((await t.pedir('DELETE', `/${id}?actualizado=${encodeURIComponent(ed.body.actualizado)}`)).status, 200);
    assert.equal(t.leer().recetas.length, 0);
  } finally { t.cerrar(); }
});

test('costosIndirectos forma vieja por canal: GET lee la minorista; aplicar-importacion la deja como lista; PUT pisa', async () => {
  const t = await montar();
  try {
    const MIN = [{ concepto: 'Mano de obra', importe: 2 }];
    const r = await t.store.guardar('recetas', { ...RECETA, insumos: [], costosIndirectos: { minorista: MIN, mayorista: [{ concepto: 'X', importe: 99 }] } }); // dato viejo
    const det = (await t.pedir('GET', `/${r.id}`)).body;
    assert.deepStrictEqual(det.costosIndirectos, MIN);
    assert.equal(det.costeo.costoKg, 7); // 5 + 2 (minorista)
    assert.deepStrictEqual((await t.pedir('GET', '')).body[0].costosIndirectos, MIN);
    const ap = await t.pedir('POST', `/${r.id}/aplicar-importacion`, { pluOrigen: '900', expectedActualizado: r.actualizado });
    assert.equal(ap.status, 200);
    assert.deepStrictEqual(t.leer().recetas[0].costosIndirectos, MIN); // guardado como lista única
    const ENV = [{ concepto: 'Luz', importe: 1 }];
    const ed = await t.pedir('PUT', `/${r.id}`, { ...RECETA, costosIndirectos: ENV, actualizado: ap.body.actualizado });
    assert.equal(ed.status, 200);
    assert.deepStrictEqual(t.leer().recetas[0].costosIndirectos, ENV); // el PUT pisa el campo
    assert.equal((await t.pedir('GET', `/${r.id}`)).body.costeo.costoKg, 6); // 5 + 1
    const sinCampo = await t.pedir('PUT', `/${r.id}`, { ...RECETA, costosIndirectos: undefined, actualizado: ed.body.actualizado });
    assert.equal(sinCampo.status, 200);
    assert.deepStrictEqual(t.leer().recetas[0].costosIndirectos, []); // sin el campo en el body → []
  } finally { t.cerrar(); }
});

test('costosIndirectos conceptos fijos viejos: GET lee [] y no suma', async () => {
  const t = await montar();
  try {
    const r = await t.store.guardar('recetas', { ...RECETA, insumos: [], costosIndirectos: { maquinaria: 5, manoObra: 2 } });
    const det = (await t.pedir('GET', `/${r.id}`)).body;
    assert.deepStrictEqual(det.costosIndirectos, []);
    assert.equal(det.costeo.costoKg, 5);
  } finally { t.cerrar(); }
});

test('PLU inexistente → 400, PLU v2 como ingrediente → 400, SIGA caído → 503; nada se escribe', async () => {
  const t = await montar();
  try {
    assert.equal((await t.pedir('POST', '', { ...RECETA, ingredientes: [{ plu: '777', cantidad: 1, unidad: 'kg' }] })).status, 400);
    assert.equal((await t.pedir('POST', '', { ...RECETA, ingredientes: [{ plu: '555', cantidad: 1, unidad: 'kg' }] })).status, 400);
    assert.equal(t.leer(), null);
  } finally { t.cerrar(); }
  const c = await montar({ sigaCaido: true });
  try {
    assert.equal((await c.pedir('POST', '', RECETA)).status, 503);
    assert.equal(c.leer(), null);
  } finally { c.cerrar(); }
});

test('receta usada por códigos no se borra', async () => {
  const t = await montar();
  try {
    const r = await t.store.guardar('recetas', { ...RECETA, insumos: [] });
    await t.store.guardar('codigos', { plu: '4000', dueno: { tipo: 'receta', id: r.id } });
    const del = await t.pedir('DELETE', `/${r.id}?actualizado=${encodeURIComponent(r.actualizado)}`);
    assert.equal(del.status, 409);
    assert.match(del.body.error, /4000/);
  } finally { t.cerrar(); }
});

test('importar-siga devuelve diff sin escribir; aplicar escribe', async () => {
  const t = await montar();
  try {
    const { body: r } = await t.pedir('POST', '', RECETA);
    const antes = JSON.stringify(t.leer());
    const imp = await t.pedir('POST', `/${r.id}/importar-siga`, { pluOrigen: '900' });
    assert.equal(imp.status, 200);
    assert.deepEqual(imp.body.diff.nuevos.map(i => i.plu), ['300']);
    assert.deepEqual(imp.body.diff.cambiados.map(c => c.plu), ['100']);
    assert.equal(imp.body.diff.quitados.length, 0);
    assert.equal(JSON.stringify(t.leer()), antes);
    const vacia = await t.pedir('POST', '/nueva/importar-siga', { pluOrigen: '900' });
    assert.equal(vacia.body.diff.nuevos.length, 2);
    assert.equal((await t.pedir('POST', `/${r.id}/aplicar-importacion`, { pluOrigen: '900', expectedActualizado: 'viejo' })).status, 409);
    const ap = await t.pedir('POST', `/${r.id}/aplicar-importacion`, { pluOrigen: '900', expectedActualizado: r.actualizado });
    assert.equal(ap.status, 200);
    const guardada = t.leer().recetas[0];
    assert.equal(guardada.importacion.pluOrigen, '900');
    assert.deepEqual(guardada.ingredientes.map(i => i.plu), ['100', '300']);
  } finally { t.cerrar(); }
});

test('importar con kg escala la fórmula; kg inválido → 400; sin kg = 1', async () => {
  const t = await montar();
  try {
    const { body: r } = await t.pedir('POST', '', RECETA);
    const imp = await t.pedir('POST', `/${r.id}/importar-siga`, { pluOrigen: '900', kg: '0,3' });
    assert.equal(imp.status, 200);
    assert.equal(imp.body.kg, 0.3);
    assert.deepEqual(imp.body.copia.map(i => [i.plu, i.cantidad]), [['100', 0.6], ['300', 0.3]]); // sin ruido de flotante
    const imp5 = await t.pedir('POST', `/${r.id}/importar-siga`, { pluOrigen: '900', kg: 5 });
    assert.deepEqual(imp5.body.copia.map(i => i.cantidad), [10, 5]);
    assert.deepEqual(imp5.body.diff.cambiados.map(c => [c.plu, c.despues.cantidad]), [['100', 10]]);
    const sin = await t.pedir('POST', `/${r.id}/importar-siga`, { pluOrigen: '900', kg: '' });
    assert.equal(sin.body.kg, 1);
    assert.deepEqual(sin.body.copia.map(i => i.cantidad), [2, 1]);
    for (const kg of [0, -1, 'abc', true, '1e999']) {
      const mal = await t.pedir('POST', `/${r.id}/importar-siga`, { pluOrigen: '900', kg });
      assert.equal(mal.status, 400, String(kg));
      assert.match(mal.body.error, /kg inválido/);
    }
    assert.equal((await t.pedir('POST', `/${r.id}/aplicar-importacion`, { pluOrigen: '900', kg: 0, expectedActualizado: r.actualizado })).status, 400);
    const ap = await t.pedir('POST', `/${r.id}/aplicar-importacion`, { pluOrigen: '900', kg: 5, expectedActualizado: r.actualizado });
    assert.equal(ap.status, 200);
    const g = t.leer().recetas[0];
    assert.equal(g.importacion.kg, 5);
    assert.deepEqual(g.importacion.copia.map(i => i.cantidad), [10, 5]);
    assert.deepEqual(g.ingredientes.map(i => [i.plu, i.cantidad]), [['100', 10], ['300', 5]]);
    const ap1 = await t.pedir('POST', `/${r.id}/aplicar-importacion`, { pluOrigen: '900', expectedActualizado: ap.body.actualizado });
    assert.equal(ap1.status, 200);
    assert.equal(t.leer().recetas[0].importacion.kg, 1);
  } finally { t.cerrar(); }
});

test('importar con SIGA caído → 503 sin escribir', async () => {
  const t = await montar({ sigaCaido: true });
  try {
    assert.equal((await t.pedir('POST', '/nueva/importar-siga', { pluOrigen: '900' })).status, 503);
    assert.equal((await t.pedir('POST', '/nueva/importar-siga', { pluOrigen: 'x' })).status, 400);
  } finally { t.cerrar(); }
});

test('importar-siga devuelve nombres de todos los PLU; SIGA de nombres caído → null y 200', async () => {
  const t = await montar({ nombres: 'ok' });
  try {
    const imp = await t.pedir('POST', '/nueva/importar-siga', { pluOrigen: '900' });
    assert.equal(imp.status, 200);
    assert.equal(imp.body.nombre, 'Granola');
    assert.deepEqual(imp.body.nombres, { 900: 'N900', 100: 'N100', 300: 'N300' });
  } finally { t.cerrar(); }
  const c = await montar({ nombres: 'caido' });
  try {
    const imp = await c.pedir('POST', '/nueva/importar-siga', { pluOrigen: '900' });
    assert.equal(imp.status, 200);
    assert.equal(imp.body.nombres['100'], null);
    assert.equal(imp.body.diff.nuevos.length, 2);
  } finally { c.cerrar(); }
});
