'use strict';
// Bordes de Envasado F2 + envasado simple 2026-11-24 (QA): familias, granel por código, concurrencia y dueño único de PLU.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const rutas = require('../routes/rutas_precios_produccion');
const produccion = require('../lib/precios_produccion');

const EN_SIGA = { 900: 'MIEL GRANEL', 901: 'MIEL 500', 902: 'MIEL 1KG', 910: 'MIEL ALFALFA GRANEL', 6334: 'ENVASE', 6335: 'TAPA' };
const DATOS = { productos: {
  'p-miel-pradera': { tipo: 'envasado', familia: 'Miel', nombre: 'Pradera', granelPlu: '900', creado: '2026-01-01',
    presentaciones: { 901: { kgPorUnidad: 0.5, componentes: [{ plu: '6334', cantidad: 1 }, { plu: '6335', cantidad: 1 }], validado: { fecha: 'x', costos: {} } } } },
  'p-miel-alfalfa': { tipo: 'envasado', familia: 'Miel', nombre: 'Alfalfa', granelPlu: '910', presentaciones: {} },
}, familias: { Miel: { costoKg: 50 } } };

async function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envasado-'));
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

// Convención del módulo: error de validación = 200 con { error } (ErrorEntrada status por defecto 200).
const rechazado = r => r.status === 200 && typeof r.error === "string" && r.error.length > 0;

test('PUT familia: renombrar a una familia que ya existe → error sin escribir', async () => {
  const m = await montar();
  try {
    await m.pedir('POST', '/envasado/variedades', { familia: 'Dulce', nombre: 'Leche' });
    const antes = m.archivo();
    const r = await m.pedir('PUT', '/envasado/familias/Miel', { nombre: 'dulce' });
    assert.ok(rechazado(r), `status ${r.status}`);
    assert.deepStrictEqual(m.archivo(), antes);
  } finally { m.cerrar(); }
});

test('DELETE familia inexistente → error y el archivo no cambia', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('DELETE', '/envasado/familias/NoExiste');
    assert.ok(rechazado(r));
    assert.deepStrictEqual(m.archivo(), DATOS);
  } finally { m.cerrar(); }
});

test('PUT familia con nombre __proto__ no contamina el mapa de familias', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('PUT', '/envasado/familias/Miel', { nombre: '__proto__' });
    assert.strictEqual(r.status, 200);
    const a = m.archivo();
    assert.strictEqual(a.productos['p-miel-pradera'].familia, '__proto__');
    assert.strictEqual(({}).costoKg, undefined);
  } finally { m.cerrar(); }
});

// Spec 2026-11-24: el granel va por código (PUT .../codigos); renombrar la variedad, por PUT envasado/variedades/:id.
const codigo = (plu, granelPlu) => ({ actualizado: '', codigos: [{ plu, kgPorUnidad: 1, granelPlu }] });

test('PUT codigos: granel inexistente en SIGA → error; SIGA caído → 503; ninguno escribe', async () => {
  const m = await montar();
  try {
    const antes = m.archivo();
    const r1 = await m.pedir('PUT', '/productos/p-miel-alfalfa/codigos', codigo('902', '777'));
    assert.ok(rechazado(r1));
    assert.match(r1.errores[0].error, /^granelPlu: el PLU 777 no existe en SIGA/);
    m.estado.sigaCaido = true;
    const r2 = await m.pedir('PUT', '/productos/p-miel-alfalfa/codigos', codigo('902', '910'));
    assert.strictEqual(r2.status, 503);
    assert.deepStrictEqual(m.archivo(), antes);
  } finally { m.cerrar(); }
});

test('PUT codigos: granel igual a un PLU de venta propio → error', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('PUT', '/productos/p-miel-pradera/codigos', { actualizado: '', codigos: [{ plu: '901', kgPorUnidad: 0.5, granelPlu: '900' }, { plu: '902', kgPorUnidad: 1, granelPlu: '901' }] });
    assert.ok(rechazado(r));
    assert.match(r.errores[0].error, /^granelPlu:/);
  } finally { m.cerrar(); }
});

test('dos PUT envasado/variedades/:id concurrentes con el mismo actualizado: uno 200 y otro 409', async () => {
  const m = await montar();
  try {
    const [a, b] = await Promise.all([
      m.pedir('PUT', '/envasado/variedades/p-miel-alfalfa', { nombre: 'Uno', actualizado: '' }),
      m.pedir('PUT', '/envasado/variedades/p-miel-alfalfa', { nombre: 'Dos', actualizado: '' }),
    ]);
    assert.deepStrictEqual([a.status, b.status].sort(), [200, 409]);
  } finally { m.cerrar(); }
});

test('PUT codigos: granel que ya es PLU de venta de otra variedad → error (spec: sin otro dueño)', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('PUT', '/productos/p-miel-alfalfa/codigos', codigo('902', '901'));
    assert.ok(rechazado(r), `status ${r.status}: el granel 901 es PLU de venta de Pradera`);
    assert.match(r.errores[0].error, /^granelPlu: .*Miel Pradera/);
  } finally { m.cerrar(); }
});

test('duenioDe: otro producto es dueño; el PLU propio no cuenta; otra variedad del mismo producto con receta sí', () => {
  const ps = {
    a: { tipo: 'envasado', familia: 'F', nombre: 'A', presentaciones: { 1: {} } },
    r: { tipo: 'receta', nombre: 'R', presentaciones: { 2: { recetaId: 'v1' } } },
  };
  assert.deepStrictEqual(produccion.duenioDe(ps, '1', 'r', null), { productoId: 'a', producto: 'F A', recetaId: null });
  assert.strictEqual(produccion.duenioDe(ps, '1', 'a', null), null);
  assert.strictEqual(produccion.duenioDe(ps, '2', 'r', 'v1'), null);
  assert.deepStrictEqual(produccion.duenioDe(ps, '2', 'r', 'v2'), { productoId: 'r', producto: 'R', recetaId: 'v1' });
  assert.strictEqual(produccion.duenioDe(ps, '9', 'r', null), null);
  assert.doesNotThrow(() => produccion.duenioDelPlu(ps, '2', 'r'));
  assert.throws(() => produccion.duenioDelPlu(ps, '1', 'r'), /ya pertenece al producto "F A"/);
});
