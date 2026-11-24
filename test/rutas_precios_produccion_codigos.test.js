'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const rutas = require('../routes/rutas_precios_produccion');

// SIGA falso: existen los PLUs de EN_SIGA; sigaCaido=true hace fallar la consulta.
const EN_SIGA = { 300: 'Harina', 7067: 'Azúcar', 6319: 'GRANOLA 500G', 6320: 'GRANOLA 1KG', 6334: 'ENVASE', 900: 'MIEL GRANEL', 901: 'MIEL 500' };
const BASE = { nombre: 'Base', rendimientoKg: 10, materiasPrimas: [{ plu: '300', cantidad: 5, unidad: 'kg' }, { plu: '7067', cantidad: 1, unidad: 'kg' }] };
const DATOS = { productos: {
  'p-granola': { nombre: 'Granola', recetas: { base: BASE, clasica: { nombre: 'Clásica', varianteDe: 'base', extras: [] }, miel: { nombre: 'Miel', varianteDe: 'base', extras: [], sobrescribe: { 300: 6 } } },
    presentaciones: { 6319: { recetaId: 'clasica', kgPorUnidad: 0.5, validado: { fecha: 'x', costos: {} } }, 'n-vieja': { recetaId: 'clasica', kgPorUnidad: 1, nombre: 'Vieja' } } },
  'p-miel': { tipo: 'envasado', familia: 'Miel', nombre: 'Pradera', granelPlu: '900', presentaciones: { 901: { kgPorUnidad: 0.5, componentes: [{ plu: '6334', cantidad: 1 }] } } },
} };

async function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codigos-'));
  fs.writeFileSync(path.join(dir, 'recetas_produccion.json'), JSON.stringify(DATOS));
  const estado = { sigaCaido: false, consultas: 0 };
  const query = async (sql) => {
    estado.consultas++;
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

test('chequeo de PLU: existe, nombre, dueño (otro producto u otra variedad); caché corta; SIGA caído → 503', async () => {
  const m = await montar();
  try {
    const libre = await m.pedir('GET', '/plu/6320/chequeo?productoId=p-granola&recetaId=clasica');
    assert.deepStrictEqual(libre, { status: 200, plu: '6320', existe: true, nombre: 'GRANOLA 1KG', duenio: null });
    assert.strictEqual((await m.pedir('GET', '/plu/6319/chequeo?productoId=p-granola&recetaId=clasica')).duenio, null); // el propio
    assert.deepStrictEqual((await m.pedir('GET', '/plu/6319/chequeo?productoId=p-granola&recetaId=miel')).duenio, { productoId: 'p-granola', producto: 'Granola', recetaId: 'clasica' });
    assert.strictEqual((await m.pedir('GET', '/plu/901/chequeo?productoId=p-granola&recetaId=miel')).duenio.producto, 'Miel Pradera');
    assert.strictEqual((await m.pedir('GET', '/plu/5555/chequeo')).existe, false);
    assert.match((await m.pedir('GET', '/plu/abc/chequeo')).error, /plu inválido/);
    const n = m.estado.consultas;
    await m.pedir('GET', '/plu/6320/chequeo');
    assert.strictEqual(m.estado.consultas, n); // cacheado
    m.estado.sigaCaido = true;
    const caido = await m.pedir('GET', '/plu/7777/chequeo');
    assert.strictEqual(caido.status, 503);
    assert.match(caido.error, /No se pudo verificar en SIGA/);
  } finally { m.cerrar(); }
});

test('GET codigos: forma común con rol, sinSiga para n-…; recetaId debe ser variedad', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('GET', '/productos/p-granola/codigos?recetaId=clasica');
    assert.strictEqual(r.tipo, 'receta');
    assert.deepStrictEqual(r.codigos.map(c => [c.plu, c.sinSiga]), [['6319', false], ['n-vieja', true]]);
    const e = await m.pedir('GET', '/productos/p-miel/codigos');
    // Envasado (spec 2026-11-24): forma amistosa; el componente viejo sin rol migra a extra y el granel de la variedad al código.
    assert.deepStrictEqual([e.codigos[0].granelPlu, e.codigos[0].envase, e.codigos[0].extras.map(x => x.plu)], ['900', null, ['6334']]);
    assert.match((await m.pedir('GET', '/productos/p-granola/codigos?recetaId=base')).error, /variedad/);
  } finally { m.cerrar(); }
});

test('PUT codigos (Con receta): reemplaza los de la variedad, conserva validado y n-…, guarda rol; sella actualizado', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('PUT', '/productos/p-granola/codigos', { actualizado: '', recetaId: 'clasica', codigos: [
      { plu: '6319', kgPorUnidad: 0.5, insumos: [{ plu: '6334', cantidad: 1, rol: 'envase' }] }, { plu: '6320', kgPorUnidad: 1 }] });
    assert.strictEqual(r.status, 200);
    const pres = m.archivo().productos['p-granola'].presentaciones;
    assert.deepStrictEqual(Object.keys(pres).sort(), ['6319', '6320', 'n-vieja']);
    assert.deepStrictEqual(pres['6319'].insumos, [{ plu: '6334', cantidad: 1, rol: 'envase' }]);
    assert.ok(pres['6319'].validado);
    assert.ok(r.actualizado);
    // Quitar 6320: no viene en el lote.
    const q = await m.pedir('PUT', '/productos/p-granola/codigos', { actualizado: r.actualizado, recetaId: 'clasica', codigos: [{ plu: '6319', kgPorUnidad: 0.5 }] });
    assert.deepStrictEqual(q.quitados, ['6320']);
    // actualizado viejo → 409 sin escribir.
    const viejo = await m.pedir('PUT', '/productos/p-granola/codigos', { actualizado: r.actualizado, recetaId: 'clasica', codigos: [] });
    assert.strictEqual(viejo.status, 409);
    assert.strictEqual(viejo.actualizado, q.actualizado);
  } finally { m.cerrar(); }
});

test('PUT codigos: lote inválido no guarda nada y lista fila y motivo; SIGA caído → 503 sin escribir', async () => {
  const m = await montar();
  try {
    const antes = m.archivo();
    const r = await m.pedir('PUT', '/productos/p-granola/codigos', { actualizado: '', recetaId: 'miel', codigos: [
      { plu: '6320', kgPorUnidad: 1 }, { plu: '5555', kgPorUnidad: 1 }, { plu: '6320', kgPorUnidad: 1 }, { plu: '6319', kgPorUnidad: 1 },
      { plu: '901', kgPorUnidad: 1 }, { plu: 'n-nueva', kgPorUnidad: 1 }, { plu: '6320', kgPorUnidad: 1, insumos: [{ plu: '6334', cantidad: 1, rol: 'caja' }] }] });
    assert.deepStrictEqual(r.errores.map(e => e.fila), [1, 2, 3, 4, 5, 6]);
    assert.match(r.errores[0].error, /no existe en SIGA/);
    assert.match(r.errores[1].error, /repetido/);
    assert.match(r.errores[2].error, /variedad "Clásica"/);
    assert.match(r.errores[3].error, /Miel Pradera/);
    assert.match(r.errores[4].error, /SIGA/);
    assert.deepStrictEqual(m.archivo(), antes);
    m.estado.sigaCaido = true;
    const c = await m.pedir('PUT', '/productos/p-granola/codigos', { actualizado: '', recetaId: 'miel', codigos: [{ plu: '6320', kgPorUnidad: 1 }] });
    assert.strictEqual(c.status, 503);
    assert.deepStrictEqual(m.archivo(), antes);
  } finally { m.cerrar(); }
});

test('PUT codigos (Envasado): guarda granel, componentes con rol y minutos por código', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('PUT', '/productos/p-miel/codigos', { actualizado: '', codigos: [{ plu: '901', kgPorUnidad: 0.5, granelPlu: '900', tapa: { plu: '6334' }, minutosPorUnidad: 2 }] });
    assert.strictEqual(r.status, 200);
    // Envasado simple (spec 2026-11-24): minutosPorUnidad va por fila.
    assert.deepStrictEqual(m.archivo().productos['p-miel'].presentaciones['901'], { kgPorUnidad: 0.5, granelPlu: '900', minutosPorUnidad: 2, componentes: [{ plu: '6334', cantidad: 1, rol: 'tapa' }] });
    assert.match((await m.pedir('PUT', '/productos/p-miel/codigos', { actualizado: r.actualizado, codigos: [{ plu: '901', kgPorUnidad: 1, granelPlu: '900', envase: { plu: '900' } }] })).errores[0].error, /^envase.plu: .*granel/);
  } finally { m.cerrar(); }
});

test('PUT receta base: 409 con variantes si borra una fila sobrescrita; no escribe', async () => {
  const m = await montar();
  try {
    const antes = m.archivo();
    const r = await m.pedir('PUT', '/productos/p-granola/recetas/base', { ...BASE, materiasPrimas: [BASE.materiasPrimas[1]] });
    assert.strictEqual(r.status, 409);
    assert.deepStrictEqual(r.variantes, [{ id: 'miel', nombre: 'Miel', claves: ['300'] }]);
    assert.deepStrictEqual(m.archivo(), antes);
  } finally { m.cerrar(); }
});

test('chequeo de PLU: la caché vence a los 60 s (antes no consulta, después sí)', async (t) => {
  const m = await montar();
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  try {
    await m.pedir('GET', '/plu/6320/chequeo');
    const n = m.estado.consultas;
    t.mock.timers.tick(59_999);
    await m.pedir('GET', '/plu/6320/chequeo');
    assert.strictEqual(m.estado.consultas, n);
    t.mock.timers.tick(1);
    await m.pedir('GET', '/plu/6320/chequeo');
    assert.strictEqual(m.estado.consultas, n + 1);
  } finally { t.mock.timers.reset(); m.cerrar(); }
});

test('PUT codigos concurrente: dos PUT con el mismo actualizado → el segundo 409 y no pisa', async () => {
  const m = await montar();
  try {
    const cuerpo = plu => ({ actualizado: '', recetaId: 'clasica', codigos: [{ plu, kgPorUnidad: 1 }] });
    const [a, b] = await Promise.all([m.pedir('PUT', '/productos/p-granola/codigos', cuerpo('6319')), m.pedir('PUT', '/productos/p-granola/codigos', cuerpo('6320'))]);
    assert.deepStrictEqual([a.status, b.status].sort(), [200, 409]);
    const gano = a.status === 200 ? '6319' : '6320';
    const pres = m.archivo().productos['p-granola'].presentaciones;
    assert.ok(pres[gano]);
    assert.ok(!pres[gano === '6319' ? '6320' : '6319']);
  } finally { m.cerrar(); }
});
