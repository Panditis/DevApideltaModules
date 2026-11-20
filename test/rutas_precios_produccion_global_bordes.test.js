'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const rutas = require('../routes/rutas_precios_produccion');

// F3 lote global: bordes de la semántica todo-o-nada, límites, claves n-…, recetas ajenas y entradas hostiles.
const EN_SIGA = { 300: 'Harina', 6319: 'GRANOLA 500G', 6320: 'GRANOLA 1KG', 6334: 'ENVASE', 6335: 'FRASCO', 900: 'MIEL GRANEL', 901: 'MIEL 500', 902: 'MIEL 1KG' };
const BASE = { nombre: 'Base', rendimientoKg: 10, materiasPrimas: [{ plu: '300', cantidad: 5, unidad: 'kg' }] };
const DATOS = { productos: {
  'p-granola': { nombre: 'Granola', actualizado: 'g1', recetas: { base: BASE, clasica: { nombre: 'Clásica', varianteDe: 'base', extras: [] }, miel: { nombre: 'Miel', varianteDe: 'base', extras: [] } },
    presentaciones: { 6319: { recetaId: 'clasica', kgPorUnidad: 0.5, insumos: [{ plu: '6334', cantidad: 3, rol: 'envase' }] }, 'n-vieja': { recetaId: 'clasica', kgPorUnidad: 1, nombre: 'Vieja' } } },
  'p-otro': { nombre: 'Otro', actualizado: 'o1', recetas: { base: BASE, ajena: { nombre: 'Ajena', varianteDe: 'base', extras: [] } }, presentaciones: {} },
  'p-miel': { tipo: 'envasado', familia: 'Miel', nombre: 'Pradera', granelPlu: '900', actualizado: 'm1', presentaciones: { 901: { kgPorUnidad: 0.5, componentes: [{ plu: '6334', cantidad: 1 }] } } },
} };
const ACT = { 'p-granola': 'g1', 'p-otro': 'o1', 'p-miel': 'm1' };

async function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'global-b-'));
  fs.writeFileSync(path.join(dir, 'recetas_produccion.json'), JSON.stringify(DATOS));
  const estado = { consultas: 0 };
  const query = async (sql) => {
    estado.consultas++;
    const ids = [...sql.matchAll(/'(\d+)'/g)].map(m => m[1]);
    return ids.filter(id => EN_SIGA[id]).map(id => ({ IdProducto: id, NombreProducto: EN_SIGA[id], CostoSistema: 100, IvaCompraPct: 21, Rubro: null }));
  };
  const leerJSON = (p, def) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : def);
  const guardarJSON = (p, d) => fs.writeFileSync(p, JSON.stringify(d, null, 2));
  const apiRoute = fn => async (req, res) => { try { res.json(await fn(req)); } catch (err) { res.status(500).json({ error: err.message }); } };
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(rutas({ apiRoute, query, leerJSON, guardarJSON, DATA_DIR: dir, LISTA_PRECIOS_VENTA: 0, tiposPackaging: () => ({}), FORMULA_ACTIVA_SQL: '1=1', SIN_FORMULA_GENERICO_SQL: '1=1' }));
  const server = await new Promise(ok => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/precios/produccion`;
  const lote = async body => {
    const r = await fetch(base + '/presentaciones/lote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const get = async () => (await fetch(base + '/presentaciones')).json();
  const crudo = () => fs.readFileSync(path.join(dir, 'recetas_produccion.json'), 'utf8');
  return { lote, get, crudo, archivo: () => JSON.parse(crudo()), estado, cerrar: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('lote de 101 items se rechaza sin escribir; 100 es aceptado', async () => {
  const m = await montar();
  try {
    const antes = m.crudo();
    const items = n => Array.from({ length: n }, () => ({ productoId: 'p-granola', plu: '6319' }));
    const r = await m.lote({ accion: 'validar', actualizados: ACT, items: items(101) });
    assert.match(r.error, /1 a 100/);
    assert.strictEqual(m.crudo(), antes);
    const ok = await m.lote({ accion: 'eliminar', actualizados: ACT, items: items(100) });
    assert.ok(!/1 a 100/.test(ok.error || ''));
  } finally { m.cerrar(); }
});

test('validar con un código sin costeo (n-…) y un producto inexistente: errores de fila, nada guardado', async () => {
  const m = await montar();
  try {
    const antes = m.crudo();
    const r = await m.lote({ accion: 'validar', actualizados: { ...ACT, 'p-nada': '' }, items: [{ productoId: 'p-granola', plu: '6319' }, { productoId: 'p-granola', plu: '7777' }, { productoId: 'p-nada', plu: '1' }] });
    assert.match(r.error, /no se guardó nada/);
    assert.deepStrictEqual(r.errores.map(e => e.fila), [1, 2]);
    assert.strictEqual(m.crudo(), antes);
  } finally { m.cerrar(); }
});

test('asignar-envase sobre clave n-… es error de fila', async () => {
  const m = await montar();
  try {
    const r = await m.lote({ accion: 'asignar-envase', envasePlu: '6335', actualizados: ACT, items: [{ productoId: 'p-granola', plu: 'n-vieja' }] });
    assert.deepStrictEqual((r.errores || []).map(e => e.fila), [0], `respuesta: ${JSON.stringify(r)}`);
  } finally { m.cerrar(); }
});

test('asignar-receta sobre clave n-… es error de fila', async () => {
  const m = await montar();
  try {
    const r = await m.lote({ accion: 'asignar-receta', recetaId: 'miel', actualizados: ACT, items: [{ productoId: 'p-granola', plu: 'n-vieja' }] });
    assert.deepStrictEqual((r.errores || []).map(e => e.fila), [0], `respuesta: ${JSON.stringify(r)}`);
  } finally { m.cerrar(); }
});

test('asignar-envase conserva la cantidad del envase previo', async () => {
  const m = await montar();
  try {
    await m.lote({ accion: 'asignar-envase', envasePlu: '6335', actualizados: ACT, items: [{ productoId: 'p-granola', plu: '6319' }] });
    assert.deepStrictEqual(m.archivo().productos['p-granola'].presentaciones['6319'].insumos, [{ plu: '6335', cantidad: 3, rol: 'envase' }]);
  } finally { m.cerrar(); }
});

test('asignar-receta con receta base o de otro producto es error de fila', async () => {
  const m = await montar();
  try {
    for (const recetaId of ['base', 'ajena', 'inexistente']) {
      const r = await m.lote({ accion: 'asignar-receta', recetaId, actualizados: ACT, items: [{ productoId: 'p-granola', plu: '6319' }] });
      assert.strictEqual(r.errores && r.errores.length, 1, `${recetaId}: ${JSON.stringify(r)}`);
    }
    assert.strictEqual(m.archivo().productos['p-granola'].presentaciones['6319'].recetaId, 'clasica');
  } finally { m.cerrar(); }
});

test('duplicar a PLU inexistente en SIGA o con dueño en otro producto es error; no copia nombre', async () => {
  const m = await montar();
  try {
    const r = await m.lote({ accion: 'duplicar', actualizados: ACT, items: [{ productoId: 'p-granola', plu: '6319', nuevoPlu: '5555' }, { productoId: 'p-granola', plu: '6319', nuevoPlu: '901' }] });
    assert.deepStrictEqual(r.errores.map(e => e.fila), [0, 1]);
    await m.lote({ accion: 'duplicar', actualizados: ACT, items: [{ productoId: 'p-granola', plu: 'n-vieja', nuevoPlu: '6320' }] });
    const copia = m.archivo().productos['p-granola'].presentaciones['6320'];
    assert.ok(copia && !('nombre' in copia) && !('validado' in copia), JSON.stringify(copia));
  } finally { m.cerrar(); }
});

test('eliminar n-… lo borra y la variedad queda como fila sin código en el GET', async () => {
  const m = await montar();
  try {
    await m.lote({ accion: 'eliminar', actualizados: ACT, items: [{ productoId: 'p-granola', plu: 'n-vieja' }, { productoId: 'p-granola', plu: '6319' }] });
    const g = await m.get();
    const clasica = g.filas.filter(f => f.productoId === 'p-granola' && f.recetaId === 'clasica');
    assert.deepStrictEqual(clasica.map(f => f.plu), [null]);
    assert.ok(m.archivo().productos['p-granola'].recetas.clasica, 'la receta sigue');
  } finally { m.cerrar(); }
});

test('dos lotes con el mismo actualizado: el segundo da 409 para ese producto', async () => {
  const m = await montar();
  try {
    const items = [{ productoId: 'p-miel', plu: '901' }];
    const [a, b] = await Promise.all([m.lote({ accion: 'validar', actualizados: ACT, items }), m.lote({ accion: 'validar', actualizados: ACT, items })]);
    const fallas = [...a.fallidos, ...b.fallidos];
    assert.deepStrictEqual(fallas.map(f => f.status), [409]);
  } finally { m.cerrar(); }
});

test('entradas hostiles: __proto__/constructor, objetos y tipos raros dan error controlado sin escribir', async () => {
  const m = await montar();
  try {
    const antes = m.crudo();
    const casos = [
      { accion: '__proto__', items: [{ productoId: 'p-miel', plu: '901' }] },
      { accion: 'eliminar', items: 'x' },
      { accion: 'eliminar', items: { length: 1 } },
      { accion: 'eliminar', actualizados: ACT, items: [{ productoId: '__proto__', plu: '901' }] },
      { accion: 'eliminar', actualizados: { constructor: '' }, items: [{ productoId: 'constructor', plu: '901' }] },
      { accion: 'eliminar', actualizados: ACT, items: [{ productoId: 'p-miel', plu: '__proto__' }] },
      { accion: 'eliminar', actualizados: ACT, items: [{ productoId: { a: 1 }, plu: ['901'] }] },
      { accion: 'eliminar', actualizados: ACT, items: [null, 5] },
      { accion: 'eliminar', actualizados: ACT, items: [{ productoId: 'p-miel', plu: 'x'.repeat(200000) }] },
      { accion: 'eliminar', actualizados: 'g1', items: [{ productoId: 'p-miel', plu: '901' }] },
    ];
    for (const c of casos) {
      const r = await m.lote(c);
      assert.strictEqual(r.status, 200, JSON.stringify(c).slice(0, 80));
      assert.ok(r.error, JSON.stringify(c).slice(0, 80));
    }
    assert.strictEqual(m.crudo(), antes);
  } finally { m.cerrar(); }
});

test('GET global no consulta SIGA', async () => {
  const m = await montar();
  try {
    await m.get();
    assert.strictEqual(m.estado.consultas, 0);
  } finally { m.cerrar(); }
});
