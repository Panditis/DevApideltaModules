'use strict';
// Rediseño Producción F2 (spec 2026-11-20, tarea 10): Envasado en el mismo editor. Árbol familia › variedad, alta/baja/
// renombrado por nodo, pestaña Granel, actualizado/409 en las rutas viejas y costo por PLU idéntico tras migrar.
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

test('GET arbol: familias A→Z con costo/kg y variedades A→Z con granel, cantidad de PLUs y actualizado', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('GET', '/envasado/arbol');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.familias, [{ familia: 'Miel', costoKg: 50, variedades: [
      { id: 'p-miel-alfalfa', nombre: 'Alfalfa', granelPlu: '910', plus: 0, actualizado: '' },
      { id: 'p-miel-pradera', nombre: 'Pradera', granelPlu: '900', plus: 1, actualizado: '' },
    ] }]);
  } finally { m.cerrar(); }
});

test('POST variedades: alta (familia nueva o existente); granel debe existir en SIGA; nombre repetido en la familia; SIGA caído → 503 sin escribir', async () => {
  const m = await montar();
  try {
    const ok = await m.pedir('POST', '/envasado/variedades', { familia: 'Miel', nombre: 'Monte', granelPlu: '902' });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.id, 'p-miel-monte');
    assert.ok(ok.producto.actualizado);
    assert.deepStrictEqual(m.archivo().productos['p-miel-monte'].presentaciones, {});
    assert.match((await m.pedir('POST', '/envasado/variedades', { familia: 'miel', nombre: 'pradera', granelPlu: '902' })).error, /ya existe/);
    assert.match((await m.pedir('POST', '/envasado/variedades', { familia: 'Miel', nombre: 'X', granelPlu: '5555' })).error, /no existe en SIGA/);
    const antes = m.archivo();
    m.estado.sigaCaido = true;
    const caido = await m.pedir('POST', '/envasado/variedades', { familia: 'Nueva', nombre: 'Y', granelPlu: '902' });
    assert.strictEqual(caido.status, 503);
    assert.deepStrictEqual(m.archivo(), antes);
  } finally { m.cerrar(); }
});

test('GET/PUT granel: nombre y costo/kg; renombrar variedad y cambiar granel con actualizado (409 si quedó viejo)', async () => {
  const m = await montar();
  try {
    const g = await m.pedir('GET', '/productos/p-miel-pradera/granel');
    assert.strictEqual(g.status, 200);
    assert.strictEqual(g.granelNombre, 'MIEL GRANEL');
    assert.strictEqual(g.costoKgFamilia, 50);
    assert.ok(g.costoKgGranel > 0);
    assert.strictEqual(g.actualizado, '');
    const ok = await m.pedir('PUT', '/productos/p-miel-pradera/granel', { nombre: 'Pradera Sur', granelPlu: '902', actualizado: '' });
    assert.strictEqual(ok.status, 200);
    const p = m.archivo().productos['p-miel-pradera'];
    assert.deepStrictEqual([p.nombre, p.granelPlu, p.creado], ['Pradera Sur', '902', '2026-01-01']);
    assert.ok(p.presentaciones[901].validado); // conserva validados
    const viejo = await m.pedir('PUT', '/productos/p-miel-pradera/granel', { nombre: 'Otra', granelPlu: '900', actualizado: '' });
    assert.strictEqual(viejo.status, 409);
    assert.match((await m.pedir('PUT', '/productos/p-miel-pradera/granel', { nombre: 'Alfalfa', granelPlu: '900', actualizado: ok.actualizado })).error, /ya existe/);
    assert.match((await m.pedir('PUT', '/productos/p-miel-pradera/granel', { nombre: 'Z', granelPlu: '901', actualizado: ok.actualizado })).error, /granel/);
  } finally { m.cerrar(); }
});

test('PUT/DELETE familias: renombra variedades y su costo/kg; borra variedades y costo', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('PUT', '/envasado/familias/Miel', { nombre: 'Mieles' });
    assert.strictEqual(r.status, 200);
    const d = m.archivo();
    assert.deepStrictEqual(Object.values(d.productos).map(p => p.familia), ['Mieles', 'Mieles']);
    assert.ok(Object.values(d.productos).every(p => p.actualizado));
    assert.deepStrictEqual(d.familias, { Mieles: { costoKg: 50 } });
    assert.match((await m.pedir('PUT', '/envasado/familias/Nada', { nombre: 'X' })).error, /no encontrada/);
    const b = await m.pedir('DELETE', '/envasado/familias/Mieles');
    assert.deepStrictEqual(b.borrados.sort(), ['p-miel-alfalfa', 'p-miel-pradera']);
    assert.deepStrictEqual(m.archivo(), { productos: {}, familias: {} });
  } finally { m.cerrar(); }
});

// Migración F2: estructural ninguna. Guardar cada PLU por el lote nuevo (PUT .../codigos, componentes sin rol) deja el
// costo por PLU idéntico al previo, sobre los datos de Envasado de data/recetas_produccion.json (de prueba en dev).
const DATOS_REALES = path.join(__dirname, '..', 'data', 'recetas_produccion.json'); // data/ no se versiona
test('migración Envasado: costo por PLU idéntico antes y después de pasar por el lote de Códigos', { skip: !fs.existsSync(DATOS_REALES) && 'sin data/recetas_produccion.json' }, () => {
  const real = JSON.parse(fs.readFileSync(DATOS_REALES, 'utf8'));
  const envasados = Object.entries(real.productos || {}).map(([id, p]) => [id, produccion.normalizarEnvasado(p)]).filter(([, p]) => p.tipo === 'envasado');
  const costoDe = plu => ({ costo: (Number(plu) % 97) + 1, fuente: 'sistema' }); // costos falsos, deterministas
  const costear = p => Object.fromEntries(Object.entries(produccion.costearProducto({ producto: p, costoDe, toleranciaPct: 0,
    costoKgFamilia: produccion.costoFamiliaDe(real.familias, p.familia), costoHora: 3000 }).presentaciones).map(([plu, c]) => [plu, c.costoUnidad]));
  for (const [id, p] of envasados) {
    const lote = Object.fromEntries(Object.entries(p.presentaciones).map(([plu, pr]) => [plu, { kgPorUnidad: pr.kgPorUnidad,
      componentes: pr.componentes, ...(pr.minutosPorUnidad == null ? {} : { minutosPorUnidad: pr.minutosPorUnidad }) }]));
    const migrado = produccion.validarEnvasado({ ...p, presentaciones: lote }, real.productos, { productoId: id });
    assert.deepStrictEqual(costear({ ...p, ...migrado }), costear(p), id);
  }
});

test('granel: no puede ser PLU de venta de ningún producto (alta y PUT granel); compartir granel entre variedades vale', async () => {
  const m = await montar();
  try {
    assert.match((await m.pedir('POST', '/envasado/variedades', { familia: 'Otra', nombre: 'X', granelPlu: '901' })).error, /granelPlu: .*901.*Miel Pradera/);
    assert.match((await m.pedir('PUT', '/productos/p-miel-alfalfa/granel', { nombre: 'Alfalfa', granelPlu: '901', actualizado: '' })).error, /granelPlu/);
    assert.strictEqual((await m.pedir('POST', '/envasado/variedades', { familia: 'Miel', nombre: 'Monte', granelPlu: '900' })).status, 200);
    assert.ok(m.archivo().productos['p-miel-monte']);
    assert.ok(!m.archivo().productos['p-otra-x']);
  } finally { m.cerrar(); }
});

test('familia vacía viaja como "~": renombrar y borrar variedades sin familia; "~" no es un nombre de familia válido', async () => {
  const m = await montar();
  try {
    assert.strictEqual((await m.pedir('POST', '/envasado/variedades', { familia: '', nombre: 'Suelta', granelPlu: '902' })).status, 200);
    assert.match((await m.pedir('POST', '/envasado/variedades', { familia: '~', nombre: 'Y', granelPlu: '902' })).error, /familia/);
    const r = await m.pedir('PUT', '/envasado/familias/~', { nombre: 'Sueltas' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(m.archivo().productos['p-suelta'].familia, 'Sueltas');
    await m.pedir('POST', '/envasado/variedades', { familia: '', nombre: 'Otra', granelPlu: '902' });
    assert.deepStrictEqual((await m.pedir('DELETE', '/envasado/familias/~')).borrados, ['p-otra']);
  } finally { m.cerrar(); }
});

test('conFamiliaRenombrada: sin costo propio no hereda una entrada huérfana con el nombre nuevo', () => {
  assert.deepStrictEqual(produccion.conFamiliaRenombrada({ Nueva: { costoKg: 9 }, Otra: { costoKg: 1 } }, 'Vieja', 'Nueva'), { Otra: { costoKg: 1 } });
  assert.deepStrictEqual(produccion.conFamiliaRenombrada({ Vieja: { costoKg: 5 } }, 'Vieja', 'Nueva'), { Nueva: { costoKg: 5 } });
});
