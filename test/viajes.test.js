'use strict';
// Viajes de reparto: lib/viajes.js y rutas /api/reparto/viajes* (Central, permiso reparto-central).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vj = require('../lib/viajes');

const esSuc = k => k === 'riv' || k === 'urq';
const VIAJE = { fecha: '2026-12-09', conductor: ' Juan ', acompanantes: ['Pedro', ''], salidaCentral: '07:30', llegadaCentral: '',
  paradas: [{ tipo: 'fija', suc: 'riv', llegada: '08:05', salida: '08:40' }, { tipo: 'eventual', nombre: 'Proveedor X' }] };

test('normalizar: recorta textos, horas vacías → null, nombre de sucursal del servidor', () => {
  const d = vj.normalizar(VIAJE, { esSuc, nombreSuc: () => 'Rivadavia' });
  assert.strictEqual(d.conductor, 'Juan');
  assert.deepStrictEqual(d.acompanantes, ['Pedro']);
  assert.strictEqual(d.llegadaCentral, null);
  assert.deepStrictEqual(d.paradas[0], { tipo: 'fija', suc: 'riv', nombre: 'Rivadavia', llegada: '08:05', salida: '08:40' });
  assert.deepStrictEqual(d.paradas[1], { tipo: 'eventual', suc: null, nombre: 'Proveedor X', llegada: null, salida: null });
});

test('normalizar: rechaza hora, fecha, sucursal y eventual sin lugar', () => {
  const mal = cambios => assert.throws(() => vj.normalizar({ ...VIAJE, ...cambios }, { esSuc }), e => e.status === 400);
  mal({ salidaCentral: '25:00' });
  mal({ fecha: '9/12/2026' });
  mal({ paradas: [{ tipo: 'fija', suc: 'logia' }] });
  mal({ paradas: [{ tipo: 'eventual', nombre: '  ' }] });
});

test('guardar/borrar/delDia/sugerencias sin mutar el store', () => {
  const s0 = { seq: 0, viajes: [] };
  const d = vj.normalizar(VIAJE, { esSuc });
  const a = vj.guardar(s0, d, { usuario: 'ana', ts: 'T1' });
  const b = vj.guardar(a.store, { ...d, salidaCentral: '06:00', conductor: 'Luis' }, { ts: 'T2' });
  assert.deepStrictEqual(s0, { seq: 0, viajes: [] });
  assert.deepStrictEqual(vj.delDia(b.store, '2026-12-09').map(v => v.id), [2, 1]);   // por hora de salida
  const c = vj.guardar(b.store, { ...d, conductor: 'Ana' }, { id: 1, usuario: 'leo', ts: 'T3' });
  assert.strictEqual(c.viaje.creadoPor, 'ana');
  assert.strictEqual(c.viaje.actualizadoPor, 'leo');
  assert.deepStrictEqual(vj.sugerencias(c.store), { personas: ['Luis', 'Pedro', 'Ana'], lugares: ['Proveedor X'] });
  assert.throws(() => vj.guardar(c.store, d, { id: 9 }), e => e.status === 404);
  assert.deepStrictEqual(vj.borrar(c.store, 1).viajes.map(v => v.id), [2]);
});

function montar({ central = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viajes-rutas-'));
  const router = require('../routes/rutas_reparto')({
    DATA_DIR: dir, DISTRIB_CONFIG_PATH: 'DIST', idSucursalDe: () => 5,
    leerJSON: () => ({ sucursales: { riv: { idSucursal: 5, idCliente: 979, T: 10 }, urq: { idSucursal: 2, idCliente: 618, T: 9 } } }),
    tienePermiso: (u, ref) => central && ref === 'reparto-central',
    sucursalesSiga: async () => [{ id: 5, nombre: 'Rivadavia' }, { id: 2, nombre: 'Urquiza' }],
    siga: {},
  });
  const llamar = async (metodo, url, { body = {}, query = {} } = {}) => {
    const capa = router.stack.find(l => l.route && l.route.methods[metodo] && l.match(url));
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await capa.route.stack[0].handle({ method: metodo.toUpperCase(), originalUrl: url, params: capa.params, body, query,
      session: { user: { id: 1, usuario: 'ana', esAdmin: false } } }, res, () => {});
    return res;
  };
  return { llamar, limpiar: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('rutas viajes: alta, edición, listado del día con sucursales, borrado', async () => {
  const { llamar, limpiar } = montar();
  try {
    const alta = await llamar('post', '/api/reparto/viajes/guardar', { body: VIAJE });
    assert.strictEqual(alta.code, 200);
    assert.strictEqual(alta.body.viaje.paradas[0].nombre, 'Rivadavia');
    const id = alta.body.viaje.id;
    await llamar('post', '/api/reparto/viajes/guardar', { body: { ...VIAJE, id, llegadaCentral: '12:10' } });
    const dia = await llamar('get', '/api/reparto/viajes', { query: { fecha: '2026-12-09' } });
    assert.strictEqual(dia.body.viajes.length, 1);
    assert.strictEqual(dia.body.viajes[0].llegadaCentral, '12:10');
    assert.deepStrictEqual(dia.body.sucursales.map(s => s.nombre), ['Rivadavia', 'Urquiza']);
    assert.strictEqual((await llamar('get', '/api/reparto/viajes', { query: { fecha: '2026-12-10' } })).body.viajes.length, 0);
    await llamar('post', '/api/reparto/viajes/borrar', { body: { id } });
    assert.strictEqual((await llamar('get', '/api/reparto/viajes', { query: { fecha: '2026-12-09' } })).body.viajes.length, 0);
    assert.strictEqual((await llamar('post', '/api/reparto/viajes/guardar', { body: { ...VIAJE, salidaCentral: 'x' } })).code, 400);
  } finally { limpiar(); }
});

test('rutas viajes: sin permiso reparto-central → 403', async () => {
  const { llamar, limpiar } = montar({ central: false });
  try {
    assert.strictEqual((await llamar('get', '/api/reparto/viajes', { query: { fecha: '2026-12-09' } })).code, 403);
    assert.strictEqual((await llamar('post', '/api/reparto/viajes/guardar', { body: VIAJE })).code, 403);
  } finally { limpiar(); }
});
