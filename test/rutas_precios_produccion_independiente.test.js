'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const rutas = require('../routes/rutas_precios_produccion');

// SIGA falso: existen los PLUs de EN_SIGA; sigaCaido=true hace fallar toda consulta.
const EN_SIGA = { 300: 'Harina', 7067: 'Azúcar', 6319: 'GRANOLA 500G', 6320: 'GRANOLA 1KG', 6321: 'GRANOLA 2KG', 6334: 'ENVASE', 6335: 'TAPA', 6336: 'ETIQUETA', 900: 'MIEL GRANEL', 901: 'MIEL 500', 902: 'MIEL 1KG' };
const BASE = { nombre: 'Base', rendimientoKg: 10, materiasPrimas: [{ plu: '300', cantidad: 5, unidad: 'kg' }] };
const DATOS = {
  familias: { Miel: { costoKg: 50 } },
  productos: {
    'p-granola': { nombre: 'Granola', actualizado: 'g0', recetas: { base: BASE, clasica: { nombre: 'Clásica', varianteDe: 'base', extras: [] }, miel: { nombre: 'Miel', varianteDe: 'base', extras: [] } },
      presentaciones: {
        6319: { recetaId: 'clasica', kgPorUnidad: 0.5, insumos: [{ plu: '6334', cantidad: 1, rol: 'envase' }], minutosPorUnidad: 2, validado: { fecha: 'x', costos: {} } },
        6320: { recetaId: 'miel', kgPorUnidad: 1, insumos: [{ plu: '6334', cantidad: 2, rol: 'envase' }, { plu: '6335', cantidad: 1 }], minutosPorUnidad: 4 },
      } },
    'p-gran-ind': { nombre: 'Granolas', modoRecetas: 'independiente', actualizado: 'i0', catalogoInsumos: [{ plu: '6334', cantidad: 1, rol: 'envase' }], minutosDefault: 3, recetas: {
      choco: { nombre: 'Choco', rendimientoKg: 10, materiasPrimas: [{ plu: '300', cantidad: 8, unidad: 'kg' }] },
      frutal: { nombre: 'Frutal', rendimientoKg: 5, mermaPct: 2, materiasPrimas: [{ plu: '7067', cantidad: 5, unidad: 'kg' }] } },
      presentaciones: { 6321: { recetaId: 'choco', kgPorUnidad: 0.5 } } },
    'p-miel': { tipo: 'envasado', familia: 'Miel', nombre: 'Pradera', granelPlu: '900', actualizado: 'm0', presentaciones: { 901: { kgPorUnidad: 0.5, componentes: [{ plu: '6334', cantidad: 1 }] } } },
    'p-miel2': { tipo: 'envasado', familia: 'Miel', nombre: 'Monte', granelPlu: '900', actualizado: 'n0', presentaciones: { 902: { kgPorUnidad: 1, componentes: [{ plu: '6334', cantidad: 3 }] } } },
  },
};

async function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'indep-'));
  fs.writeFileSync(path.join(dir, 'recetas_produccion.json'), JSON.stringify(DATOS));
  const estado = { sigaCaido: false };
  const query = async (sql) => {
    if (estado.sigaCaido) throw new Error('timeout SQL');
    const ids = [...sql.matchAll(/'(\d+)'/g)].map(m => m[1]);
    return ids.filter(id => EN_SIGA[id]).map(id => ({ IdProducto: id, NombreProducto: EN_SIGA[id], CostoSistema: 100, IvaCompraPct: 21, Rubro: null }));
  };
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
  const crudo = () => fs.readFileSync(path.join(dir, 'recetas_produccion.json'), 'utf8');
  const archivo = () => JSON.parse(crudo());
  const lista = async url => (await fetch(base + url)).json();
  return { pedir, lista, archivo, crudo, estado, cerrar: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const conM = fn => async () => { const m = await montar(); try { await fn(m); } finally { m.cerrar(); } };

const RECETA = { nombre: 'Nueva', rendimientoKg: 4, materiasPrimas: [{ plu: '300', cantidad: 4 }] };

test('modoDe / esVariedad', () => {
  const h = require('../lib/precios_produccion_herencia');
  assert.strictEqual(h.modoDe({}), 'compartida');
  assert.strictEqual(h.modoDe({ modoRecetas: 'independiente' }), 'independiente');
  const ind = { modoRecetas: 'independiente', recetas: { a: { nombre: 'A' } } };
  assert.strictEqual(h.esVariedad(ind, 'a'), true);
  assert.strictEqual(h.esVariedad(ind, 'x'), false);
  const comp = { recetas: { base: {}, v: { varianteDe: 'base' } } };
  assert.strictEqual(h.esVariedad(comp, 'base'), false);
  assert.strictEqual(h.esVariedad(comp, 'v'), true);
});

test('validarReceta independiente: completa y sin campos de herencia', () => {
  const pr = require('../lib/precios_produccion');
  const p = { modoRecetas: 'independiente', recetas: { a: RECETA } };
  assert.deepStrictEqual(pr.validarReceta({ ...RECETA, mermaPct: 3 }, p, 'b'),
    { nombre: 'Nueva', rendimientoKg: 4, materiasPrimas: [{ plu: '300', cantidad: 4, unidad: 'kg' }], mermaPct: 3 });
  for (const k of ['varianteDe', 'extras', 'sobrescribe', 'quita']) {
    assert.throws(() => pr.validarReceta({ ...RECETA, [k]: k === 'varianteDe' ? 'a' : [] }, p, 'b'), { message: `${k}: no aplica en recetas independientes` });
  }
  assert.throws(() => pr.validarReceta({ ...RECETA, materiasPrimas: [] }, p, 'b'), /materiasPrimas: la receta necesita/);
  assert.throws(() => pr.validarReceta({ ...RECETA, rendimientoKg: 0 }, p, 'b'), /rendimientoKg/);
  assert.throws(() => pr.validarProducto({ nombre: 'X', modoRecetas: 'otro' }), { message: 'modoRecetas: debe ser compartida o independiente' });
  assert.deepStrictEqual(pr.validarProducto({ nombre: 'X', modoRecetas: 'compartida' }), { nombre: 'X' });
});

test('validarPresentacion y aviso variedad: cualquier receta independiente', () => {
  const pr = require('../lib/precios_produccion');
  const p = { modoRecetas: 'independiente', recetas: { a: RECETA }, presentaciones: { 6319: { recetaId: 'a', kgPorUnidad: 1 } } };
  assert.strictEqual(pr.validarPresentacion({ recetaId: 'a', kgPorUnidad: 1 }, p, { x: p }, { plu: '6319', productoId: 'x' }).recetaId, 'a');
  const c = pr.costearProducto({ producto: p, costoDe: () => 10 });
  assert.ok(!c.presentaciones['6319'].avisos.includes('variedad'));
});

test('POST productos con modo: independiente nace vacío; compartida no escribe el campo; inválido → error 200', conM(async (m) => {
  const a = await m.pedir('POST', '/productos', { nombre: 'Ind', modoRecetas: 'independiente' });
  assert.strictEqual(a.producto.modoRecetas, 'independiente');
  assert.deepStrictEqual(a.producto.recetas, {});
  const b = await m.pedir('POST', '/productos', { nombre: 'Comp', modoRecetas: 'compartida' });
  assert.ok(!('modoRecetas' in b.producto));
  const c = await m.pedir('POST', '/productos', { nombre: 'Mal', modoRecetas: 'x' });
  assert.deepStrictEqual(c, { status: 200, error: 'modoRecetas: debe ser compartida o independiente' });
  const d = await m.pedir('POST', '/productos/desde-siga', { nombre: 'S', modoRecetas: 'independiente', plu: '300', rendimientoKg: 1 });
  assert.match(d.error, /^modoRecetas:/);
}));

test('PUT receta independiente: guarda sin variedad automática, sin escalar ni 409; rechaza herencia', conM(async (m) => {
  const r = await m.pedir('PUT', '/productos/p-gran-ind/recetas/nueva', { ...RECETA, actualizado: 'i0' });
  assert.strictEqual(r.variedadCreada, null);
  assert.deepStrictEqual(Object.keys(m.archivo().productos['p-gran-ind'].recetas), ['choco', 'frutal', 'nueva']);
  const e = await m.pedir('PUT', '/productos/p-gran-ind/recetas/choco', { ...RECETA, rendimientoKg: 20, materiasPrimas: [{ plu: '7067', cantidad: 1 }], actualizado: r.actualizado, escalarVariantes: true });
  assert.strictEqual(e.status, 200);
  assert.ok(!e.error, e.error);
  assert.strictEqual(m.archivo().productos['p-gran-ind'].recetas.frutal.rendimientoKg, 5);
  const q = await m.pedir('PUT', '/productos/p-gran-ind/recetas/x', { ...RECETA, quita: [], actualizado: e.actualizado });
  assert.deepStrictEqual(q, { status: 200, error: 'quita: no aplica en recetas independientes' });
}));

test('DELETE receta independiente: usada → error, libre → borra', conM(async (m) => {
  const u = await m.pedir('DELETE', '/productos/p-gran-ind/recetas/choco');
  assert.match(u.error, /la usan las presentaciones 6321/);
  const l = await m.pedir('DELETE', '/productos/p-gran-ind/recetas/frutal');
  assert.ok(!l.error, l.error);
  assert.ok(!m.archivo().productos['p-gran-ind'].recetas.frutal);
}));

test('selector: modoRecetas, variantes = recetas y costoKgBase null en independiente', conM(async (m) => {
  const l = await m.lista('/productos');
  const ind = l.find(f => f.id === 'p-gran-ind');
  assert.strictEqual(ind.modoRecetas, 'independiente');
  assert.strictEqual(ind.variantes, 2);
  assert.strictEqual(ind.costoKgBase, null);
  const comp = l.find(f => f.id === 'p-granola');
  assert.strictEqual(comp.modoRecetas, 'compartida');
  assert.strictEqual(comp.variantes, 2);
  assert.notStrictEqual(comp.costoKgBase, null);
}));

test('insumos/codigos aceptan cualquier receta independiente; compartida sigue rechazando la base', conM(async (m) => {
  const g = await m.pedir('GET', '/productos/p-gran-ind/insumos?recetaId=choco');
  assert.strictEqual(g.recetaId, 'choco');
  assert.deepStrictEqual(g.efectivo.catalogo.map(x => x.plu), ['6334']);
  const v = await m.pedir('PUT', '/productos/p-gran-ind/insumos/variedad', { recetaId: 'frutal', actualizado: 'i0', delta: { extras: [{ plu: '6335', cantidad: 1 }] } });
  assert.ok(!v.error, v.error);
  assert.deepStrictEqual(m.archivo().productos['p-gran-ind'].recetas.frutal.insumosDelta.extras, [{ plu: '6335', cantidad: 1 }]);
  const c = await m.pedir('GET', '/productos/p-gran-ind/codigos?recetaId=frutal');
  assert.ok(!c.error, c.error);
  const pc = await m.pedir('PUT', '/productos/p-gran-ind/codigos', { recetaId: 'frutal', actualizado: m.archivo().productos['p-gran-ind'].actualizado, codigos: [{ plu: '6336', kgPorUnidad: 1 }] });
  assert.ok(!pc.error, JSON.stringify(pc));
  assert.strictEqual(m.archivo().productos['p-gran-ind'].presentaciones['6336'].recetaId, 'frutal');
  const ap = await m.pedir('POST', '/productos/p-gran-ind/insumos/aplicar', { que: 'insumo', plu: '6334', alcance: 'producto' });
  assert.ok(!ap.error, ap.error);
  assert.strictEqual(ap.simulacion, true);
  const pp = await m.pedir('GET', '/productos/p-gran-ind/insumos/propuesta');
  assert.deepStrictEqual(pp.variedades.map(x => x.recetaId), ['choco', 'frutal']);
  const b = await m.pedir('GET', '/productos/p-granola/insumos?recetaId=base');
  assert.match(b.error, /no la receta base/);
}));
