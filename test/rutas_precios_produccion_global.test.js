'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const rutas = require('../routes/rutas_precios_produccion');

// F3 (vista global Presentaciones): GET global de ambas clases + POST lote de acciones masivas. SIGA falso como en _codigos.
const EN_SIGA = { 300: 'Harina', 7067: 'Azúcar', 6319: 'GRANOLA 500G', 6320: 'GRANOLA 1KG', 6321: 'GRANOLA 2KG', 6334: 'ENVASE', 6335: 'FRASCO', 900: 'MIEL GRANEL', 901: 'MIEL 500', 902: 'MIEL 1KG' };
const BASE = { nombre: 'Base', rendimientoKg: 10, materiasPrimas: [{ plu: '300', cantidad: 5, unidad: 'kg' }] };
const DATOS = { productos: {
  'p-granola': { nombre: 'Granola', actualizado: 'g1', recetas: { base: BASE, clasica: { nombre: 'Clásica', varianteDe: 'base', extras: [] }, miel: { nombre: 'Miel', varianteDe: 'base', extras: [] } },
    presentaciones: { 6319: { recetaId: 'clasica', kgPorUnidad: 0.5, insumos: [{ plu: '6334', cantidad: 1, rol: 'envase' }], validado: { fecha: 'x', costos: {} } }, 'n-vieja': { recetaId: 'clasica', kgPorUnidad: 1, nombre: 'Vieja' } } },
  'p-miel': { tipo: 'envasado', familia: 'Miel', nombre: 'Pradera', granelPlu: '900', actualizado: 'm1', presentaciones: { 901: { kgPorUnidad: 0.5, componentes: [{ plu: '6334', cantidad: 1 }] } } },
} };

async function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'global-'));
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
  const archivo = () => JSON.parse(fs.readFileSync(path.join(dir, 'recetas_produccion.json'), 'utf8'));
  return { pedir, archivo, estado, cerrar: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const ACT = { 'p-granola': 'g1', 'p-miel': 'm1' };

test('GET global: filas de ambas clases, variedades sin código, receta/envase y actualizado por producto', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('GET', '/presentaciones');
    assert.deepStrictEqual(r.actualizados, ACT);
    const f = Object.fromEntries(r.filas.map(x => [`${x.productoId}|${x.recetaId}|${x.plu}`, x]));
    const g = f['p-granola|clasica|6319'];
    assert.deepStrictEqual([g.clase, g.producto, g.variante, g.envase, g.receta, g.sinSiga], ['receta', 'Granola', 'Clásica', '6334', 'Clásica', false]);
    assert.strictEqual(f['p-granola|clasica|n-vieja'].sinSiga, true);
    assert.strictEqual(f['p-granola|miel|null'].plu, null); // variedad sin código
    const e = f['p-miel|null|901'];
    assert.deepStrictEqual([e.clase, e.producto, e.variante, e.envase, e.receta], ['envasado', 'Miel', 'Pradera', null, '900']);
  } finally { m.cerrar(); }
});

test('lote eliminar en dos productos: guarda ambos y devuelve actualizado nuevo', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('POST', '/presentaciones/lote', { accion: 'eliminar', actualizados: ACT, items: [{ productoId: 'p-granola', plu: 'n-vieja' }, { productoId: 'p-miel', plu: '901' }] });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.guardados.map(x => x.productoId).sort(), ['p-granola', 'p-miel']);
    assert.deepStrictEqual(r.fallidos, []);
    const a = m.archivo();
    assert.ok(!a.productos['p-granola'].presentaciones['n-vieja']);
    assert.deepStrictEqual(a.productos['p-miel'].presentaciones, {});
  } finally { m.cerrar(); }
});

test('lote con una fila inválida no guarda nada y lista fila y motivo', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('POST', '/presentaciones/lote', { accion: 'eliminar', actualizados: ACT, items: [{ productoId: 'p-miel', plu: '901' }, { productoId: 'p-granola', plu: '7777' }] });
    assert.strictEqual(r.status, 200);
    assert.match(r.error, /no se guardó nada/);
    assert.deepStrictEqual(r.errores.map(e => e.fila), [1]);
    assert.ok(m.archivo().productos['p-miel'].presentaciones['901']);
  } finally { m.cerrar(); }
});

test('lote: actualizado viejo en un producto → ese falla con 409, el otro se guarda', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('POST', '/presentaciones/lote', { accion: 'eliminar', actualizados: { ...ACT, 'p-miel': 'viejo' }, items: [{ productoId: 'p-granola', plu: 'n-vieja' }, { productoId: 'p-miel', plu: '901' }] });
    assert.deepStrictEqual(r.guardados.map(x => x.productoId), ['p-granola']);
    assert.deepStrictEqual(r.fallidos.map(x => [x.productoId, x.status]), [['p-miel', 409]]);
    assert.ok(m.archivo().productos['p-miel'].presentaciones['901']);
  } finally { m.cerrar(); }
});

test('asignar-envase en ambas clases: reemplaza el rol envase, conserva cantidad; PLU fuera de SIGA es error; SIGA caído → 503', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('POST', '/presentaciones/lote', { accion: 'asignar-envase', envasePlu: '6335', actualizados: ACT, items: [{ productoId: 'p-granola', plu: '6319' }, { productoId: 'p-miel', plu: '901' }] });
    assert.deepStrictEqual(r.fallidos, []);
    const a = m.archivo().productos;
    assert.deepStrictEqual(a['p-granola'].presentaciones['6319'].insumos, [{ plu: '6335', cantidad: 1, rol: 'envase' }]);
    assert.ok(a['p-granola'].presentaciones['6319'].validado);
    assert.deepStrictEqual(a['p-miel'].presentaciones['901'].componentes, [{ plu: '6334', cantidad: 1 }, { plu: '6335', cantidad: 1, rol: 'envase' }]);
    const no = await m.pedir('POST', '/presentaciones/lote', { accion: 'asignar-envase', envasePlu: '5555', actualizados: ACT, items: [{ productoId: 'p-miel', plu: '901' }] });
    assert.match(no.error, /no existe en SIGA/);
    m.estado.sigaCaido = true;
    const c = await m.pedir('POST', '/presentaciones/lote', { accion: 'asignar-envase', envasePlu: '6334', actualizados: ACT, items: [{ productoId: 'p-miel', plu: '901' }] });
    assert.strictEqual(c.status, 503);
  } finally { m.cerrar(); }
});

test('asignar-receta: mueve a otra variedad; Envasado no tiene receta (error de fila)', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('POST', '/presentaciones/lote', { accion: 'asignar-receta', recetaId: 'miel', actualizados: ACT, items: [{ productoId: 'p-granola', plu: '6319' }] });
    assert.deepStrictEqual(r.fallidos, []);
    assert.strictEqual(m.archivo().productos['p-granola'].presentaciones['6319'].recetaId, 'miel');
    const e = await m.pedir('POST', '/presentaciones/lote', { accion: 'asignar-receta', recetaId: 'miel', actualizados: ACT, items: [{ productoId: 'p-miel', plu: '901' }] });
    assert.match(e.errores[0].error, /Envasado/);
  } finally { m.cerrar(); }
});

test('duplicar: copia a un PLU nuevo de SIGA sin validado; PLU con dueño o repetido es error', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('POST', '/presentaciones/lote', { accion: 'duplicar', actualizados: ACT, items: [{ productoId: 'p-granola', plu: '6319', nuevoPlu: '6320' }, { productoId: 'p-miel', plu: '901', nuevoPlu: '902' }] });
    assert.deepStrictEqual(r.fallidos, []);
    const a = m.archivo().productos;
    assert.deepStrictEqual(a['p-granola'].presentaciones['6320'], { recetaId: 'clasica', kgPorUnidad: 0.5, insumos: [{ plu: '6334', cantidad: 1, rol: 'envase' }] });
    assert.ok(a['p-miel'].presentaciones['902']);
    const d = await m.pedir('POST', '/presentaciones/lote', { accion: 'duplicar', actualizados: ACT, items: [{ productoId: 'p-granola', plu: '6319', nuevoPlu: '901' }, { productoId: 'p-granola', plu: '6319', nuevoPlu: '6321' }, { productoId: 'p-miel', plu: '901', nuevoPlu: '6321' }] });
    assert.deepStrictEqual(d.errores.map(e => e.fila), [0, 2]);
  } finally { m.cerrar(); }
});

test('validar: snapshot por código en varios productos; acción o items inválidos → error', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('POST', '/presentaciones/lote', { accion: 'validar', actualizados: ACT, items: [{ productoId: 'p-miel', plu: '901' }] });
    assert.deepStrictEqual(r.fallidos, []);
    assert.ok(m.archivo().productos['p-miel'].presentaciones['901'].validado);
    assert.match((await m.pedir('POST', '/presentaciones/lote', { accion: 'otra', items: [] })).error, /accion/);
    assert.match((await m.pedir('POST', '/presentaciones/lote', { accion: 'eliminar', items: [] })).error, /items/);
    assert.match((await m.pedir('POST', '/presentaciones/lote', { accion: 'eliminar', items: [{ productoId: 'p-miel', plu: '901' }] })).error, /actualizados/);
  } finally { m.cerrar(); }
});

test('validar con SIGA caído → 503 y archivo intacto', async () => {
  const m = await montar();
  try {
    const antes = m.archivo();
    m.estado.sigaCaido = true;
    const r = await m.pedir('POST', '/presentaciones/lote', { accion: 'validar', actualizados: ACT, items: [{ productoId: 'p-miel', plu: '901' }] });
    assert.strictEqual(r.status, 503);
    assert.match(r.error, /No se pudo verificar en SIGA/);
    assert.deepStrictEqual(m.archivo(), antes);
  } finally { m.cerrar(); }
});

test('duplicar: nuevoPlu vacío en varias filas da sólo el error de formato, no "repetido"', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('POST', '/presentaciones/lote', { accion: 'duplicar', actualizados: ACT, items: [{ productoId: 'p-miel', plu: '901' }, { productoId: 'p-miel', plu: '901' }] });
    assert.strictEqual(r.errores.length, 2);
    assert.ok(r.errores.every(e => /numérico/.test(e.error)));
  } finally { m.cerrar(); }
});
