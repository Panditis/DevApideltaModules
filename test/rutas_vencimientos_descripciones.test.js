'use strict';
// Regresión: si TiposMovimientos de SIGA falla, las rutas responden igual que antes (descripción = código)
// y la pertenencia de movimientos a cada clase sigue decidiéndose por código. Archivo propio: caché vacía.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { crearStore } = require('../lib/vencimientos');
const crearRutas = require('../routes/rutas_vencimientos');

const USUARIOS = { ana: { id: 1, usuario: 'ana', esAdmin: false, idSucursal: 1 }, siete: { id: 6, usuario: 'siete', esAdmin: false, idSucursal: 7 } };

function armar(filas, { colgarTipos = false, topeDescripcionesMs } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'venc-desc-'));
  const store = crearStore({ rutaDatos: path.join(dir, 'v.json'), rutaConfig: path.join(dir, 'c.json') });
  const sql = { inputs: {}, consultasTipos: 0 };
  const getPool = async () => ({ request() {
    const r = { input(k, v) { sql.inputs[k] = v; return r; }, async query(q) {
      if (/FROM TiposMovimientos/.test(q)) { sql.consultasTipos++; if (colgarTipos) return new Promise(() => {}); throw new Error('TiposMovimientos caído'); }
      return { recordset: filas };
    } };
    return r;
  } });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { user: USUARIOS[req.get('x-user')] }; next(); });
  app.use(crearRutas({ store, getPool, idSucursalDe: u => u.idSucursal || null, actualizarUsuario: () => {}, topeDescripcionesMs }));
  let server;
  const pedir = async (user, metodo, ruta, body) => {
    if (!server) server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
    const res = await fetch(`http://127.0.0.1:${server.address().port}${ruta}`, {
      method: metodo, headers: { 'x-user': user, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  return { pedir, sql, store, cerrar: () => { if (server) { server.closeAllConnections(); server.close(); } } };
}

const ALTA = { idProducto: 10, vencimiento: '2030-12-31', unidades: 20, nombre: 'Yerba', codigo: '779' };
const hace = d => { const f = new Date(); f.setDate(f.getDate() - d); return new Date(`${f.toISOString().slice(0, 10)}T00:00:00Z`); };
const CODIGOS = { 'PARA OFERTA': 'PARA OFERTA', VENCIDO: 'VENCIDO', 'OFERTA VENCIDO': 'OFERTA VENCIDO' };
const silenciar = () => { const orig = console.error; console.error = () => {}; return () => { console.error = orig; }; };

test('TiposMovimientos caído: /lotes y /config conservan forma previa y caen al código', async () => {
  const a = armar([]); const restaurar = silenciar();
  try {
    await a.pedir('ana', 'POST', '/api/vencimientos/lotes', ALTA);
    const l = await a.pedir('ana', 'GET', '/api/vencimientos/lotes');
    assert.strictEqual(l.status, 200);
    assert.deepStrictEqual(Object.keys(l.body).sort(), ['lotes', 'sucursales', 'sucursalesSinOferta', 'tipos', 'tiposDescripcion', 'umbrales', 'usuario']);
    assert.strictEqual(l.body.lotes.length, 1);
    assert.deepStrictEqual(l.body.usuario, { idSucursal: 1, esAdmin: false, sinOferta: false });
    assert.deepStrictEqual(l.body.tiposDescripcion, CODIGOS);
    assert.deepStrictEqual(l.body.tipos, { oferta: 'PARA OFERTA', noVendido: 'VENCIDO', ofertaVencida: 'OFERTA VENCIDO' });
    const c = await a.pedir('ana', 'GET', '/api/vencimientos/config');
    assert.strictEqual(c.status, 200);
    assert.strictEqual(c.body.tipoOferta, 'PARA OFERTA');
    assert.deepStrictEqual(c.body.tiposDescripcion, CODIGOS);
    assert.strictEqual(a.sql.consultasTipos, 1, 'el fallo se cachea un rato: no reintenta en cada pedido');
  } finally { restaurar(); a.cerrar(); }
});

test('TiposMovimientos caído: oferta acepta/rechaza los mismos movimientos (por código) y 400 lleva el código', async () => {
  const a = armar([{ NumeroMovimiento: 9, Fecha: hace(1), Tipo: 'PARA  OFERTA ', Cantidad: 4 }]); const restaurar = silenciar();
  try {
    const { body: lote } = await a.pedir('ana', 'POST', '/api/vencimientos/lotes', ALTA);
    const m = await a.pedir('ana', 'GET', '/api/vencimientos/movimientos-oferta?idProducto=10');
    assert.strictEqual(m.status, 200);
    assert.strictEqual(m.body.tipoDescripcion, 'PARA OFERTA');
    assert.deepStrictEqual(m.body.movimientos.map(x => x.numeroMovimiento), [9]);
    const mal = await a.pedir('ana', 'POST', `/api/vencimientos/lotes/${lote.id}/oferta`, { numeroMovimiento: 77, confirmacion: 'ok' });
    assert.strictEqual(mal.status, 400);
    assert.strictEqual(mal.body.error, 'El movimiento 77 no es un PARA OFERTA de este producto en la sucursal dentro de la ventana.');
    assert.strictEqual((await a.pedir('ana', 'POST', `/api/vencimientos/lotes/${lote.id}/oferta`, { numeroMovimiento: 9, confirmacion: 'ok' })).status, 200);
  } finally { restaurar(); a.cerrar(); }
});

test('sucursal sin oferta: vencido filtra por tipoNoVendido (VENCIDO) y el 400 nombra VENCIDO', async () => {
  const a = armar([{ NumeroMovimiento: 3, Fecha: hace(1), Tipo: 'VENCIDO', Cantidad: -2, Entra: 0, Sale: 2 }]); const restaurar = silenciar();
  try {
    const { body: lote } = await a.pedir('siete', 'POST', '/api/vencimientos/lotes', ALTA);
    const m = await a.pedir('siete', 'GET', '/api/vencimientos/movimientos-vencido?idProducto=10');
    assert.strictEqual(m.status, 200);
    assert.strictEqual(m.body.tipoDescripcion, 'VENCIDO');
    assert.strictEqual(a.sql.inputs.tipoMovimientoSql, 'VENCIDO');
    assert.strictEqual((await a.pedir('siete', 'GET', '/api/vencimientos/movimientos-oferta?idProducto=10')).status, 400);
    const mal = await a.pedir('siete', 'POST', `/api/vencimientos/lotes/${lote.id}/vencido`, { numeroMovimiento: 77, confirmacion: 'ok' });
    assert.strictEqual(mal.status, 400);
    assert.match(mal.body.error, /no es un VENCIDO de este producto/);
  } finally { restaurar(); a.cerrar(); }
});

test('TiposMovimientos colgado: /lotes responde dentro del tope con los campos de antes', async () => {
  const a = armar([], { colgarTipos: true, topeDescripcionesMs: 50 });
  try {
    await a.store.guardarConfig({ tipoOferta: 'COLGADO OFERTA' }); // código fuera de la caché de los tests previos
    await a.pedir('ana', 'POST', '/api/vencimientos/lotes', ALTA);
    const t0 = Date.now();
    const l = await a.pedir('ana', 'GET', '/api/vencimientos/lotes');
    assert.ok(Date.now() - t0 < 1000, 'no espera a SIGA');
    assert.strictEqual(a.sql.consultasTipos, 1, 'la consulta se lanzó y quedó colgada');
    assert.strictEqual(l.status, 200);
    assert.strictEqual(l.body.lotes.length, 1);
    assert.strictEqual(l.body.tiposDescripcion['COLGADO OFERTA'], 'COLGADO OFERTA');
    assert.strictEqual(l.body.tipos.oferta, 'COLGADO OFERTA');
    await a.pedir('ana', 'GET', '/api/vencimientos/lotes');
    assert.strictEqual(a.sql.consultasTipos, 1, 'en vuelo: no se duplica la consulta');
  } finally { a.cerrar(); }
});
