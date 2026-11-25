'use strict';
// Tarea 4 Producción v2: los PLU de plusProd2() no aparecen ni se deciden en Reventa, Fraccionado, Producción vieja,
// export ni pack/bulto. plusProd2 inyectado por deps; SIGA falso (query) y archivos en un directorio temporal.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { migrarEsquemaCanales, migrarConfigFraccionado } = require('../lib/precios_config_esquema');

const COSTOS = { 1: ['Arroz', 1000], 50: ['Almendra granel', 10000], 300: ['Harina', 330.58] };
const siga = async (sql) => {
  if (sql.includes('b.IdRubro = 25')) return [
    { plu: '2', nombre: 'Arroz BULTO x10', basePlu: '1', cantidad: 10, baseNombre: 'Arroz', baseRubro: 'Almacen' },
    { plu: '7', nombre: 'Huerfano BULTO', basePlu: null, cantidad: null, baseNombre: null, baseRubro: null }];
  if (sql.includes("NombreRubro = 'Almacen'")) return [{ IdProducto: '1', NombreProducto: 'Arroz', CostoSistema: 1000, IvaCompraPct: 21 }];
  if (sql.includes("NombreRubro = 'Pesables Deposito'")) return [{ IdProducto: '50', NombreProducto: 'Almendra granel' }];
  if (sql.includes("NombreRubro = 'Pesables Fraccionado'")) return [{ IdProducto: '51', NombreProducto: 'Almendra 500G' }, { IdProducto: '52', NombreProducto: 'Almendra 1KG' }];
  const ids = (sql.match(/p\.IdProducto IN \(([^)]*)\)/) || [])[1];
  if (ids) return ids.match(/\w+/g).filter(id => COSTOS[id]).map(id => ({ IdProducto: id, NombreProducto: COSTOS[id][0], CostoSistema: COSTOS[id][1], IvaCompraPct: 21 }));
  return [];
};
const ARCHIVOS = {
  'pesables_listas.json': { formulas: { 51: { granel: '50' }, 52: { granel: '50' } } },
  'recetas_produccion.json': { productos: { 'p-mezcla': { nombre: 'Mezcla',
    recetas: { base: { nombre: 'Base', rendimientoKg: 1, materiasPrimas: [{ plu: '300', cantidad: 1, unidad: 'kg' }] } },
    presentaciones: { 6319: { recetaId: 'base', kgPorUnidad: 1, insumos: [] } } } } },
};
const COSTEO = migrarConfigFraccionado(migrarEsquemaCanales({ toleranciaPct: 3 }).costeo).costeo;

// v2 = Set mutable: el test lo cambia entre pedidos (plusProd2 se llama en cada pedido).
function appCon(router, v2) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prod2-excl-'));
  fs.writeFileSync(path.join(dir, 'costeo.json'), JSON.stringify(COSTEO));
  for (const [n, d] of Object.entries(ARCHIVOS)) fs.writeFileSync(path.join(dir, n), JSON.stringify(d));
  const leerJSON = (p, def) => { try { return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : def; } catch { return def; } };
  const guardarJSON = (p, d) => fs.writeFileSync(p, JSON.stringify(d));
  const apiRoute = fn => async (req, res) => { try { res.json(await fn(req)); } catch (err) { res.status(500).json({ error: err.message }); } };
  const app = express();
  app.use(express.json());
  app.use(require(`../routes/${router}`)({ apiRoute, query: siga, leerJSON, guardarJSON, DATA_DIR: dir, LISTA_PRECIOS_VENTA: 0,
    FORMULA_ACTIVA_SQL: '1=1', SIN_FORMULA_GENERICO_SQL: '1=1', plusProd2: () => v2 }));
  let server;
  const pedir = async (metodo, ruta, body) => {
    if (!server) server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
    const res = await fetch(`http://127.0.0.1:${server.address().port}${ruta}`,
      { method: metodo, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return res.json();
  };
  return { pedir, cerrar: () => server && server.close() };
}

const plusDe = filas => filas.flatMap(f => [f.plu, ...(f.presentaciones || []).map(p => p.plu)]);
const LISTADO = t => `/api/precios/esquema/listado?tipo=${t}`;

test('esquema: Set vacío ≡ Set sin PLU del universo (listados, detalle y export idénticos)', async () => {
  const vacio = appCon('rutas_precios_esquema', new Set());
  const ajeno = appCon('rutas_precios_esquema', new Set(['999999']));
  try {
    for (const ruta of [LISTADO('almacen'), LISTADO('fraccionado'), LISTADO('produccion'), '/api/precios/esquema/detalle/1?tipo=almacen', '/api/precios/esquema/export']) {
      const a = await vacio.pedir('GET', ruta);
      assert.ok(!a.error, `${ruta}: ${a.error}`);
      assert.deepStrictEqual(await ajeno.pedir('GET', ruta), a, ruta);
    }
    assert.deepStrictEqual(plusDe((await vacio.pedir('GET', LISTADO('almacen'))).filas), ['1']);
  } finally { vacio.cerrar(); ajeno.cerrar(); }
});

test('esquema: PLU v2 fuera de Reventa, Fraccionado, Producción vieja y del bulto vinculado', async () => {
  const a = appCon('rutas_precios_esquema', new Set(['1', '51', '6319']));
  try {
    assert.deepStrictEqual((await a.pedir('GET', LISTADO('almacen'))).filas, []);
    const fr = plusDe((await a.pedir('GET', LISTADO('fraccionado'))).filas);
    assert.ok(fr.includes('52') && !fr.includes('51'), String(fr));
    assert.deepStrictEqual((await a.pedir('GET', LISTADO('produccion'))).filas, []);
  } finally { a.cerrar(); }
});

test('esquema: detalle, decisión e importar rechazan PLU v2; quitar decisión pasa', async () => {
  const a = appCon('rutas_precios_esquema', new Set(['1']));
  try {
    assert.match((await a.pedir('GET', '/api/precios/esquema/detalle/1?tipo=almacen')).error, /Producción v2/);
    assert.match((await a.pedir('PUT', '/api/precios/decision/1', { fuente: 'sistema' })).error, /Producción v2/);
    assert.strictEqual((await a.pedir('PUT', '/api/precios/decision/1', { fuente: null })).decision, null);
    const r = await a.pedir('POST', '/api/precios/esquema/importar-decisiones', { filas: [{ codigo: '1', costo: 1000, precio: 1 }] });
    assert.deepStrictEqual(r.noEncontrados.map(n => n.motivo), ['Es de Producción v2']);
    assert.strictEqual(r.decisiones, undefined);
  } finally { a.cerrar(); }
});

test('export: un PLU decidido que pasa a v2 deja de exportarse (sale de los listados)', async () => {
  const v2 = new Set();
  const a = appCon('rutas_precios_esquema', v2);
  try {
    for (const plu of ['1', '50']) assert.ok(!(await a.pedir('PUT', `/api/precios/decision/${plu}`, { fuente: 'sistema' })).error);
    const codigos = async () => (await a.pedir('GET', '/api/precios/esquema/export')).listas.minorista.slice(1).map(f => String(f[0]));
    assert.deepStrictEqual((await codigos()).sort(), ['1', '50', '51', '52']);
    v2.add('1'); v2.add('51');
    assert.deepStrictEqual((await codigos()).sort(), ['50', '52']);
  } finally { a.cerrar(); }
});

test('fraccionado /costeo: sin presentaciones v2; Set vacío igual que ajeno', async () => {
  const URL = '/api/precios/config/esquema/fraccionado/costeo';
  const vacio = appCon('rutas_precios_fraccionado', new Set());
  const ajeno = appCon('rutas_precios_fraccionado', new Set(['999999']));
  const conV2 = appCon('rutas_precios_fraccionado', new Set(['51']));
  try {
    const base = await vacio.pedir('GET', URL);
    assert.deepStrictEqual(await ajeno.pedir('GET', URL), base);
    assert.match(JSON.stringify(base), /"plu":"51"/);
    const j = JSON.stringify(await conV2.pedir('GET', URL));
    assert.ok(!/"plu":"51"/.test(j) && /"plu":"52"/.test(j), j);
  } finally { vacio.cerrar(); ajeno.cerrar(); conV2.cerrar(); }
});

test('pack/bulto: no lista vínculos ni sin vincular de PLU v2 y rechaza configurarlos', async () => {
  const vacio = appCon('rutas_precios_pack_bulto', new Set());
  const a = appCon('rutas_precios_pack_bulto', new Set(['1', '7', '9']));
  try {
    const base = await vacio.pedir('GET', '/api/precios/pack-bulto/vinculos');
    assert.deepStrictEqual([base.vinculos.length, base.sinVincular.length], [1, 1]);
    assert.deepStrictEqual(await a.pedir('GET', '/api/precios/pack-bulto/vinculos'), { vinculos: [], sinVincular: [] });
    assert.match((await a.pedir('PUT', '/api/precios/pack-bulto/venta/9', { modo: 'kg' })).error, /Producción v2/);
    assert.match((await a.pedir('PUT', '/api/precios/pack-bulto/vinculo/9', { basePlu: '300', tipo: 'pack' })).error, /Producción v2/);
    assert.match((await a.pedir('PUT', '/api/precios/pack-bulto/vinculo/8', { basePlu: '1', tipo: 'pack' })).error, /basePlu: .*Producción v2/);
  } finally { vacio.cerrar(); a.cerrar(); }
});
