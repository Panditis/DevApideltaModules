'use strict';
// El tipo VENCIDO (tipoNoVendido) se nombra por su código, no por la Descripcion de SIGA ('VENCIMIENTO').
// OFERTA VENCIDO sí usa su Descripcion. Archivo propio: la caché de descripciones es del módulo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { crearStore } = require('../lib/vencimientos');
const crearRutas = require('../routes/rutas_vencimientos');

const USUARIOS = { ana: { id: 1, usuario: 'ana', esAdmin: false, idSucursal: 1 }, siete: { id: 6, usuario: 'siete', esAdmin: false, idSucursal: 7 } };
const TIPOS = [{ IdTipoMovimiento: 'OFERTA VENCIDO', Descripcion: 'Oferta no vendida' }, { IdTipoMovimiento: 'VENCIDO', Descripcion: 'VENCIMIENTO' }, { IdTipoMovimiento: 'PARA OFERTA', Descripcion: 'PARA OFERTA' }];
const ALTA = { idProducto: 10, vencimiento: '2030-12-31', unidades: 20, nombre: 'Yerba', codigo: '779' };

test('vencido: "Oferta no vendida o VENCIDO" con oferta y "VENCIDO" en sucursal 7', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'venc-nombre-'));
  const store = crearStore({ rutaDatos: path.join(dir, 'v.json'), rutaConfig: path.join(dir, 'c.json') });
  const getPool = async () => ({ request() {
    const r = { input() { return r; }, async query(q) { return { recordset: /FROM TiposMovimientos/.test(q) ? TIPOS : [] }; } };
    return r;
  } });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { user: USUARIOS[req.get('x-user')] }; next(); });
  app.use(crearRutas({ store, getPool, idSucursalDe: u => u.idSucursal || null, actualizarUsuario: () => {} }));
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const pedir = async (user, metodo, ruta, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${ruta}`, {
      method: metodo, headers: { 'x-user': user, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return res.json();
  };
  try {
    await pedir('ana', 'POST', '/api/vencimientos/lotes', ALTA);
    assert.strictEqual((await pedir('ana', 'GET', '/api/vencimientos/movimientos-vencido?idProducto=10')).tipoDescripcion, 'Oferta no vendida o VENCIDO');
    await pedir('siete', 'POST', '/api/vencimientos/lotes', ALTA);
    assert.strictEqual((await pedir('siete', 'GET', '/api/vencimientos/movimientos-vencido?idProducto=10')).tipoDescripcion, 'VENCIDO');
  } finally { server.closeAllConnections(); server.close(); }
});
