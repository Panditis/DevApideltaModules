'use strict';
// QA F2: POST /productos/:id/validar sigue funcionando por código para una variedad envasada (el botón llega en F3),
// y el árbol agrupa las variedades sin familia bajo '' (FAMILIA_VACIA '~' en la URL).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const rutas = require('../routes/rutas_precios_produccion');
const { arbolEnvasado } = require('../routes/rutas_precios_produccion_envasado');

const EN_SIGA = { 900: 'MIEL GRANEL', 901: 'MIEL 500', 6334: 'ENVASE' };
const DATOS = { productos: {
  'p-miel-pradera': { tipo: 'envasado', familia: 'Miel', nombre: 'Pradera', granelPlu: '900',
    presentaciones: { 901: { kgPorUnidad: 0.5, componentes: [{ plu: '6334', cantidad: 1 }] } } },
}, familias: {} };

async function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envasado-validar-'));
  fs.writeFileSync(path.join(dir, 'recetas_produccion.json'), JSON.stringify(DATOS));
  const query = async (sql) => [...sql.matchAll(/'(\d+)'/g)].map(m => m[1]).filter(id => EN_SIGA[id])
    .map(id => ({ IdProducto: id, NombreProducto: EN_SIGA[id], CostoSistema: 100, IvaCompraPct: 21, Rubro: null }));
  const leerJSON = (p, def) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : def);
  const guardarJSON = (p, d) => fs.writeFileSync(p, JSON.stringify(d, null, 2));
  const apiRoute = fn => async (req, res) => { try { res.json(await fn(req)); } catch (err) { res.status(500).json({ error: err.message }); } };
  const app = express();
  app.use(express.json());
  app.use(rutas({ apiRoute, query, leerJSON, guardarJSON, DATA_DIR: dir, LISTA_PRECIOS_VENTA: 0, tiposPackaging: () => ({}), FORMULA_ACTIVA_SQL: '1=1', SIN_FORMULA_GENERICO_SQL: '1=1' }));
  const server = await new Promise(ok => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/precios/produccion`;
  const pedir = async (metodo, url, body) => {
    const r = await fetch(base + url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json()) };
  };
  const archivo = () => JSON.parse(fs.readFileSync(path.join(dir, 'recetas_produccion.json'), 'utf8'));
  return { pedir, archivo, cerrar: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('POST validar de una variedad envasada: por código y "todo" guardan el snapshot en la presentación', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('POST', '/productos/p-miel-pradera/validar', { tipo: 'presentacion', id: '901' });
    assert.strictEqual(r.status, 200, JSON.stringify(r));
    assert.ok(!r.error, r.error);
    assert.ok(m.archivo().productos['p-miel-pradera'].presentaciones['901'].validado, 'quedó sin validado');
    const todo = await m.pedir('POST', '/productos/p-miel-pradera/validar', { tipo: 'todo' });
    assert.strictEqual(todo.status, 200);
    assert.ok(!todo.error, todo.error);
  } finally { m.cerrar(); }
});

test('arbolEnvasado: sin familia va como "" primero, ignora no-envasados y productos null; vacío → []', () => {
  assert.deepStrictEqual(arbolEnvasado(null, {}), []);
  const a = arbolEnvasado({
    x: null, r: { tipo: 'receta', nombre: 'R' },
    b: { tipo: 'envasado', familia: '  ', nombre: 'Suelta', granelPlu: '1' },
    c: { tipo: 'envasado', familia: 'miel', nombre: 'B', granelPlu: '2', presentaciones: { 3: {} } },
    d: { tipo: 'envasado', familia: 'Miel', nombre: 'A', granelPlu: '4' },
  }, {});
  assert.deepStrictEqual(a.map(f => f.familia), ['', 'miel']);
  assert.deepStrictEqual(a[1].variedades.map(v => [v.id, v.plus]), [['d', 0], ['c', 1]]);
});
