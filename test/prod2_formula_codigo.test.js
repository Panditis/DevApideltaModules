'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const crearRutasProd2 = require('../routes/rutas_prod2');
const { crearStore } = require('../lib/prod2_store');

const FORMULA = {
  plu: '500', nombre: 'Granola 500g', componentes: [
    { plu: '100', nombre: 'Avena', cantPorUnidad: 0.5, tipo: 'otro' },
    { plu: '301', nombre: 'Frasco', cantPorUnidad: 1, tipo: 'envase' },
    { plu: '302', nombre: null, cantPorUnidad: 1, tipo: 'tapa' },
    { plu: '303', nombre: 'Etiqueta', cantPorUnidad: 1, tipo: 'etiqueta' },
    { plu: '304', nombre: 'Bolsa', cantPorUnidad: 1, tipo: 'sachet' },
    { plu: '305', nombre: 'Precinto', cantPorUnidad: 1, tipo: 'precinto' },
    { plu: '306', nombre: 'Sal', cantPorUnidad: 0.01 },
    { plu: '500', nombre: 'Granola 500g', cantPorUnidad: 1, tipo: 'otro' },
  ],
};

async function montar({ formula = FORMULA, caido = false, nombresCaido = false } = {}) {
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prod2f-')), 'produccion_v2.json');
  const store = crearStore(ruta);
  const app = express();
  app.use(express.json());
  app.use(crearRutasProd2({
    store,
    plusV2: () => new Set(),
    plusEnSiga: async plus => new Set(plus),
    formulaSiga: async () => { if (caido) throw new Error('down'); return formula; },
    nombresSiga: async plus => { if (nombresCaido) throw new Error('down'); return new Map(plus.map(p => [p, `N${p}`])); },
    costosMP: async () => new Map(),
  }));
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/precios/prod2/codigos/formula-siga/`;
  const pedir = async plu => { const r = await fetch(base + plu); return { status: r.status, body: await r.json() }; };
  return { pedir, store, cerrar: () => server.close() };
}

test('mapea tipos, sugeridoInsumo, excluye el propio PLU y completa nombres', async () => {
  const m = await montar();
  try {
    const { status, body } = await m.pedir('500');
    assert.strictEqual(status, 200);
    assert.strictEqual(body.nombre, 'Granola 500g');
    const t = Object.fromEntries(body.componentes.map(c => [c.plu, [c.tipo, c.sugeridoInsumo]]));
    assert.deepStrictEqual(t, {
      100: ['otro', false], 301: ['envase', true], 302: ['tapa', true], 303: ['etiqueta', true],
      304: ['bolsa', true], 305: ['otro', true], 306: ['otro', false], // 305 = precinto: empaque, se sugiere como insumo
    });
    const c302 = body.componentes.find(c => c.plu === '302');
    assert.strictEqual(c302.nombre, 'N302');
    assert.strictEqual(body.componentes[0].cantidad, 0.5);
    assert.ok(body.componentes.every(c => c.yaEsInsumo === false));
  } finally { m.cerrar(); }
});

test('yaEsInsumo marca los insumos del código existente', async () => {
  const m = await montar();
  try {
    const rec = await m.store.guardar('recetas', { nombre: 'B', rindeKg: 10, mermaPct: 0, ingredientes: [{ plu: '100', cantidad: 5, unidad: 'kg' }], insumos: [], costosIndirectos: {} });
    await m.store.guardar('codigos', { plu: '500', dueno: { tipo: 'receta', id: rec.id }, kgMP: 0.5, tipo: 'minorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }] });
    const { body } = await m.pedir('500');
    assert.deepStrictEqual(body.componentes.filter(c => c.yaEsInsumo).map(c => c.plu), ['301']);
  } finally { m.cerrar(); }
});

test('sin fórmula → 200 con componentes vacíos', async () => {
  const m = await montar({ formula: { plu: '9', nombre: null, componentes: [], mensaje: 'x' } });
  try {
    const { status, body } = await m.pedir('9');
    assert.strictEqual(status, 200);
    assert.deepStrictEqual(body, { plu: '9', nombre: null, componentes: [] });
  } finally { m.cerrar(); }
});

test('plu no numérico → 400; SIGA caído → 503', async () => {
  const m = await montar({ caido: true });
  try {
    assert.strictEqual((await m.pedir('abc')).status, 400);
    assert.strictEqual((await m.pedir('500')).status, 503);
  } finally { m.cerrar(); }
});

test('nombresSiga caído → nombre null sin romper', async () => {
  const m = await montar({ nombresCaido: true });
  try {
    const { status, body } = await m.pedir('500');
    assert.strictEqual(status, 200);
    assert.strictEqual(body.componentes.find(c => c.plu === '302').nombre, null);
  } finally { m.cerrar(); }
});
