'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const rutas = require('../routes/rutas_precios_produccion');
const { componenteFormula } = require('../lib/precios_consultas');

// SIGA falso: 6320 tiene fórmula (granel pesable + envase), 300 existe sin fórmula; sigaCaido hace fallar la consulta.
const PRODUCTOS = { 6320: 'GRANOLA 1KG', 300: 'Harina' };
const FORMULAS = { 6320: [
  { plu: '900', nombre: 'GRANOLA DEPOSITO GRANEL', cantidad: 1.02, rubro: 'Pesables Deposito' },
  { plu: '6334', nombre: 'ENVASE 1KG', cantidad: 1, rubro: 'Insumos' },
] };

async function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'formula-siga-'));
  fs.writeFileSync(path.join(dir, 'recetas_produccion.json'), JSON.stringify({ productos: {} }));
  const estado = { sigaCaido: false };
  const query = async (sql) => {
    if (estado.sigaCaido) throw new Error('timeout SQL');
    const id = (sql.match(/'(\d+)'/) || [])[1];
    if (/FROM ProductosComponentes/.test(sql)) return FORMULAS[id] || [];
    return PRODUCTOS[id] ? [{ nombre: PRODUCTOS[id] }] : [];
  };
  const leerJSON = (p, def) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : def);
  const apiRoute = fn => async (req, res) => { try { res.json(await fn(req)); } catch (err) { res.status(500).json({ error: err.message }); } };
  const app = express();
  app.use(express.json());
  app.use(rutas({ apiRoute, query, leerJSON, guardarJSON: () => { throw new Error('no debe escribir'); }, DATA_DIR: dir, LISTA_PRECIOS_VENTA: 0,
    tiposPackaging: () => ({}), FORMULA_ACTIVA_SQL: '1=1', SIN_FORMULA_GENERICO_SQL: '1=1' }));
  const server = await new Promise(ok => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/precios/produccion/siga/formula/`;
  const pedir = async plu => { const r = await fetch(base + plu); return { status: r.status, ...(await r.json()) }; };
  return { pedir, estado, cerrar: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('fórmula SIGA: ok, plu inválido, no existe, sin fórmula, SIGA caído → 503', async () => {
  const m = await montar();
  try {
    assert.deepStrictEqual(await m.pedir('6320'), { status: 200, plu: '6320', nombre: 'GRANOLA 1KG', componentes: [
      { plu: '900', nombre: 'GRANOLA DEPOSITO GRANEL', cantidad: 1.02, unidad: 'kg' },
      { plu: '6334', nombre: 'ENVASE 1KG', cantidad: 1, unidad: 'u' },
    ] });
    const invalido = await m.pedir('abc');
    assert.strictEqual(invalido.status, 200);
    assert.match(invalido.error, /plu/);
    assert.deepStrictEqual(await m.pedir('5555'), { status: 200, error: 'El código 5555 no existe en SIGA' });
    assert.deepStrictEqual(await m.pedir('300'), { status: 200, error: 'El código 300 no tiene fórmula en SIGA' });
    m.estado.sigaCaido = true;
    assert.deepStrictEqual(await m.pedir('6320'), { status: 503, error: 'No se pudo verificar en SIGA, reintentá' });
  } finally { m.cerrar(); }
});

test('componenteFormula: rubro Pesables … → kg, resto → u', () => {
  for (const rubro of ['Pesables Deposito', 'Pesables Fraccionado', 'pesables venta directa']) assert.strictEqual(componenteFormula({ plu: 1, rubro }).unidad, 'kg');
  for (const rubro of ['Insumos', 'Embalajes', null, 'Almacen']) assert.strictEqual(componenteFormula({ plu: 1, rubro }).unidad, 'u');
  assert.deepStrictEqual(componenteFormula({ plu: ' 7 ', nombre: ' X ', cantidad: '2.5', rubro: 'Bobinas' }), { plu: '7', nombre: 'X', cantidad: 2.5, unidad: 'u' });
});
