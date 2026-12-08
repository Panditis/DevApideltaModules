'use strict';
// Control físico: lógica pura (lista única, calendario, estado, cierre) y rutas con store real en tmp, Siga y reloj falsos.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const cf = require('../lib/control_fisico');
const { crearStore } = require('../lib/control_fisico_store');
const { sqlStock, sqlStockTodas, agruparStock, sqlBuscar, esPesable } = require('../lib/control_fisico_siga');
const crearRutas = require('../routes/rutas_control_fisico');

const P = (idProducto, stock, nombre = `Prod ${idProducto}`, pesable = false) => ({ idProducto, nombre, stock, pesable });
const G = (idProducto, stocks, nombre = `Prod ${idProducto}`) => ({ idProducto, nombre, pesable: false, stocks });
const PREG = cf.PREGUNTAS_DEFAULT;

// ── Calendario y horario ───────────────────────────────────────────────────────
test('calendario global: diasSemana con 0 = domingo; sinControl global o por sucursal', () => {
  const cfg = cf.normalizarConfig({ diasSemana: [1, 3], sinControl: [{ fecha: '2026-12-09', sucursal: 3 }, { fecha: '2026-12-14', sucursal: null }] });
  assert.ok(cf.esDiaControl(cfg, '2026-12-07')); // lunes
  assert.ok(!cf.esDiaControl(cfg, '2026-12-08')); // martes
  assert.ok(cf.hayControl(cfg, '2026-12-09') && !cf.tocaControl(cfg, 3, '2026-12-09') && cf.tocaControl(cfg, 2, '2026-12-09'));
  assert.ok(!cf.hayControl(cfg, '2026-12-14') && cf.sinControlGlobal(cfg, '2026-12-14'));
  assert.strictEqual(cf.proximoDiaControl(cfg, 3, '2026-12-08'), '2026-12-16');
  assert.strictEqual(cf.proximoDiaControl(cfg, 2, '2026-12-08'), '2026-12-09');
  assert.deepStrictEqual(cf.normalizarConfig({}).diasSemana, [0, 1, 2, 3, 4, 5, 6]);
  assert.strictEqual(cf.normalizarConfig({}).cantidad, 8);
});

test('horario: carga hasta las 13 del día; motivos para no enviar', () => {
  assert.ok(cf.enHorario('2026-12-08', new Date(2026, 11, 8, 7, 0)));
  assert.ok(!cf.enHorario('2026-12-08', new Date(2026, 11, 8, 13, 0)));
  assert.ok(!cf.enHorario('2026-12-09', new Date(2026, 11, 8, 9, 0)));
  assert.ok(cf.pasoCierre('2026-12-08', new Date(2026, 11, 8, 13, 0)) && !cf.pasoCierre('2026-12-08', new Date(2026, 11, 8, 12, 59)));
  const cfg = cf.normalizarConfig({});
  const borrador = { estado: 'borrador', productos: [{ idProducto: '1' }] };
  const a9 = new Date(2026, 11, 8, 9, 0);
  assert.strictEqual(cf.motivoNoEnvio(cfg, '2026-12-08', borrador, a9), null);
  assert.match(cf.motivoNoEnvio(cfg, '2026-12-08', { ...borrador, estado: 'enviada' }, a9), /ya fue enviada/);
  assert.match(cf.motivoNoEnvio(cfg, '2026-12-09', borrador, a9), /de hoy/);
  assert.match(cf.motivoNoEnvio(cfg, '2026-12-08', borrador, new Date(2026, 11, 8, 13, 0)), /13:00/);
  assert.match(cf.motivoNoEnvio(cf.normalizarConfig({ diasSemana: [1] }), '2026-12-08', borrador, a9), /día de control/);
  assert.match(cf.motivoNoEnvio(cfg, '2026-12-08', { ...borrador, productos: [] }, a9), /vacía/);
});

test('validarConfig: forma global, defaults y rechazos', () => {
  const c = cf.validarConfig({ cantidad: 5, diasSemana: [6, 0, 6], sinControl: [{ fecha: '2026-12-25', sucursal: '3' }, { fecha: '2026-12-31', sucursal: null }], preguntas: [{ id: 'pmabc12', texto: 'x' }] });
  assert.deepStrictEqual(c, { cantidad: 5, diasSemana: [0, 6], sinControl: [{ fecha: '2026-12-25', sucursal: 3 }, { fecha: '2026-12-31', sucursal: null }], preguntas: [{ id: 'pmabc12', texto: 'x' }] });
  assert.deepStrictEqual(cf.validarConfig(undefined), { cantidad: 8, diasSemana: [0, 1, 2, 3, 4, 5, 6], sinControl: [], preguntas: PREG });
  const bad = [
    [{ cantidad: 0 }, /entre 1 y 100/], [{ cantidad: 101 }, /entre 1 y 100/], [{ cantidad: 2.5 }, /entre 1 y 100/], [{ cantidad: '5' }, /entre 1 y 100/],
    [{ diasSemana: [7] }, /0 \(domingo\) a 6/], [{ diasSemana: 'lunes' }, /0 \(domingo\) a 6/], [{ diasSemana: [1.5] }, /0 \(domingo\) a 6/],
    [{ sinControl: [{ fecha: '2026-02-30' }] }, /fecha/], [{ sinControl: [null] }, /fecha/], [{ sinControl: [{ fecha: '2026-12-25', sucursal: 'x' }] }, /entero o vacía/],
    [{ preguntas: [] }, /al menos una/], [{ preguntas: 'p1' }, /al menos una/],
    [{ preguntas: [{ id: 'a', texto: 'x' }, { id: 'a', texto: 'y' }] }, /id único/], [{ preguntas: [{ id: 'a b', texto: 'x' }] }, /id único/],
    [{ preguntas: [{ id: 'a', texto: '   ' }] }, /200 caracteres/], [{ preguntas: [{ id: 'a', texto: 'x'.repeat(201) }] }, /200 caracteres/],
  ];
  for (const [body, re] of bad) assert.throws(() => cf.validarConfig(body), e => e.status === 400 && re.test(e.message), JSON.stringify(body));
});

// ── Armado de la lista única ───────────────────────────────────────────────────
test('armarLista: asignados, negativos por cantidad de sucursales y desempate por suma, después azar con stock > 0 en alguna', () => {
  const productos = [G('A', { 2: -1, 3: -1 }), G('B', { 2: -9, 3: 4 }), G('C', { 2: -1, 3: -5 }), G('M', { 2: 3 }), G('Z', { 2: 0, 3: 0 }), G('S', { 2: 0, 3: 2 })];
  const asignados = [cf.itemLista(G('M', {}), 'asignado')];
  const r = cf.armarLista({ asignados, productos, cantidad: 5, rnd: () => 0 });
  assert.deepStrictEqual(r.productos.map(p => [p.idProducto, p.origen]), [['M', 'asignado'], ['C', 'negativo'], ['A', 'negativo'], ['B', 'negativo'], ['S', 'azar']]);
  assert.deepStrictEqual([r.productos[1].sucursalesNegativas, r.productos[1].negativoTotal], [2, -6]);
  assert.deepStrictEqual(r.vuelta, { reiniciar: false, ids: ['S'] });
  const corto = cf.armarLista({ productos, cantidad: 1, rnd: () => 0 });
  assert.deepStrictEqual(corto.productos.map(p => p.idProducto), ['C']);
});

test('armarLista: excluye savona y bulto (sin importar mayúsculas)', () => {
  const productos = [G('1', { 2: 5 }, 'Jabón SAVONA'), G('2', { 2: -3 }, 'Harina x bulto'), G('3', { 2: 5 }, 'Yerba')];
  assert.deepStrictEqual(cf.armarLista({ productos, rnd: () => 0 }).productos.map(p => p.idProducto), ['3']);
});

test('armarLista + aplicarVuelta: no repite al azar hasta recorrer todos, después arranca otra vuelta', () => {
  const productos = ['1', '2', '3', '4', '5'].map(id => G(id, { 2: 1 }));
  let vistos = [];
  const salidos = [];
  for (let i = 0; i < 2; i++) {
    const r = cf.armarLista({ productos, vistos, cantidad: 2 });
    const ids = r.productos.map(p => p.idProducto);
    salidos.push(...ids);
    vistos = cf.aplicarVuelta(vistos, r.vuelta, ids);
  }
  assert.strictEqual(new Set(salidos).size, 4);
  const r3 = cf.armarLista({ productos, vistos, cantidad: 2 });
  const ids = r3.productos.map(p => p.idProducto);
  const faltante = productos.map(p => p.idProducto).find(id => !salidos.includes(id));
  assert.ok(ids.includes(faltante), 'el que faltaba sale antes de repetir');
  assert.ok(r3.vuelta.reiniciar);
  assert.deepStrictEqual(cf.aplicarVuelta(vistos, r3.vuelta, ids), ids.filter(id => id !== faltante), 'la vuelta nueva arranca con el repetido');
  assert.deepStrictEqual(cf.aplicarVuelta(['9'], { reiniciar: false, ids: ['1', '2'] }, ['2']), ['9', '2'], 'quitado en borrador no cuenta como visto');
});

// ── Cantidades, estado y cierre ────────────────────────────────────────────────
test('parsearContada: pesable en kg con hasta 3 decimales; resto entero', () => {
  assert.strictEqual(cf.parsearContada('1,250', true), 1.25);
  assert.strictEqual(cf.parsearContada(2, false), 2);
  assert.strictEqual(cf.parsearContada(null, false), null);
  assert.throws(() => cf.parsearContada('1.5', false), /entero/);
  assert.throws(() => cf.parsearContada('1.2345', true), /3 decimales/);
  assert.throws(() => cf.parsearContada(-1, false), /mayor o igual/);
});

test('estadoFila y faltantesCierre: checklist solo pesa con diferencia; al volver a 0 conserva tildes', () => {
  const base = { ...cf.filaNueva(P('1', 10), 'azar') };
  const marca = { usuario: 'u', fecha: 'x' };
  const todo = Object.fromEntries(PREG.map(p => [p.id, marca]));
  assert.strictEqual(cf.estadoFila(base, PREG, 'abierto'), 'sin_contar');
  assert.strictEqual(cf.estadoFila(base, PREG, 'error_operativo'), 'sin_control');
  assert.strictEqual(cf.estadoFila({ ...base, contada: 10 }, PREG), 'ok');
  assert.strictEqual(cf.estadoFila({ ...base, contada: 8 }, PREG), 'pendiente');
  assert.strictEqual(cf.estadoFila({ ...base, contada: 8, checklist: todo }, PREG), 'revisada');
  const v = cf.vistaFila({ ...base, contada: 10, checklist: { [PREG[0].id]: marca } }, PREG, 'abierto');
  assert.strictEqual(v.diferencia, 0);
  assert.deepStrictEqual(v.checklist[PREG[0].id], marca);
  assert.strictEqual(v.checklist[PREG[1].id], null);
  const filas = [{ ...base, idProducto: 'a', contada: 8 }, { ...base, idProducto: 'b', contada: 8, checklist: todo }, { ...base, idProducto: 'c', contada: 10 }, { ...base, idProducto: 'd' }];
  assert.deepStrictEqual(cf.faltantesCierre(filas, PREG), ['a']);
  assert.strictEqual(cf.diferencia({ contada: 1.1, stockSistema: 1 }), 0.1);
});

// ── Siga (SQL armado) ──────────────────────────────────────────────────────────
test('Siga: ids validados y escapados, stock de todas las sucursales en una consulta, rubros del control', () => {
  const rubros = "IN ('Almacen','Pesables Fraccionado','Pesables Deposito','Pesables Venta Directa')";
  assert.throws(() => sqlStock('1; DROP', ['1']), /idSucursal/);
  assert.throws(() => sqlStockTodas([2, '1; DROP']), /idSucursal/);
  assert.match(sqlStock(3, ["O'1"]), /IN \('O''1'\)/);
  const todas = sqlStockTodas([2, 3]);
  assert.ok(todas.includes(rubros) && todas.includes('pd.IdSucursal IN (2,3)') && /GROUP BY .*pd\.IdSucursal/.test(todas));
  assert.ok(!sqlStockTodas([2], ['1023']).includes(rubros), 'por ids (asignados) sin filtro de rubro');
  assert.ok(sqlBuscar('miel').includes(rubros));
  assert.match(sqlBuscar("a'%"), /LIKE '%a''\[%\]%'/);
  assert.ok(esPesable('Pesables Fraccionado') && !esPesable('Almacen'));
  assert.deepStrictEqual(agruparStock([
    { IdProducto: '7 ', NombreProducto: 'Queso', NombreRubro: 'Pesables Deposito', IdSucursal: 2, Stock: -1 },
    { IdProducto: '7', NombreProducto: 'Queso', NombreRubro: 'Pesables Deposito', IdSucursal: 3, Stock: 4 },
    { IdProducto: '8', NombreProducto: 'X', NombreRubro: 'Almacen', IdSucursal: null, Stock: 0 },
  ]), [{ idProducto: '7', nombre: 'Queso', pesable: true, stocks: { 2: -1, 3: 4 } }, { idProducto: '8', nombre: 'X', pesable: false, stocks: {} }]);
});

// ── Rutas ──────────────────────────────────────────────────────────────────────
const USUARIOS = {
  suc2: { id: 1, usuario: 'suc2', modulos: ['sucursales'], idSucursal: 2 },
  suc3: { id: 2, usuario: 'suc3', modulos: ['sucursales'], idSucursal: 3 },
  central: { id: 3, usuario: 'central', modulos: ['control-fisico-central'] },
  admin: { id: 4, usuario: 'admin', esAdmin: true, idSucursal: 2 },
  ambos: { id: 6, usuario: 'ambos', modulos: ['sucursales', 'control-fisico-central'], idSucursal: 3 },
  otro: { id: 5, usuario: 'otro', modulos: ['tickets'] },
};
// 10: negativo en las dos sucursales; 20: negativo en una; 13: bulto (excluido).
const STOCK = { 2: [P('10', -2), P('11', 5), P('12', 3, 'Queso', true), P('13', 4, 'Algo bulto'), P('20', 0)], 3: [P('10', -1), P('20', -5), P('11', 1)] };
const HOY = '2026-12-08';

function armar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-rutas-'));
  const reloj = { ahora: new Date(2026, 11, 8, 9, 0) };
  const stock = JSON.parse(JSON.stringify(STOCK));
  const extra = id => (id === '99' ? [P('99', 7)] : []);
  const siga = {
    stockTodas: async (idsSuc, ids) => {
      const m = new Map();
      for (const s of idsSuc) {
        for (const p of (stock[s] || []).concat(ids ? ids.flatMap(extra) : [])) {
          if (ids && !ids.includes(p.idProducto)) continue;
          const g = m.get(p.idProducto) || { idProducto: p.idProducto, nombre: p.nombre, pesable: p.pesable, stocks: {} };
          m.set(p.idProducto, { ...g, stocks: { ...g.stocks, [s]: p.stock } });
        }
      }
      return [...m.values()];
    },
    stockProductos: async (id, ids) => (stock[id] || []).filter(p => ids.includes(p.idProducto)).concat(ids.flatMap(extra)),
    buscar: async () => [{ idProducto: '99', plu: '99', nombre: 'Prod 99' }],
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { user: USUARIOS[req.get('x-user')] }; next(); });
  const puedeAcceder = (u, ref) => !!u && (u.esAdmin || (u.modulos || []).includes(ref));
  const router = crearRutas({
    store: crearStore(dir), siga, idSucursalDe: u => u.idSucursal || 1, puedeAcceder, ahora: () => reloj.ahora, sinTimer: true,
    sucursalesSiga: async () => [{ id: 1, nombre: 'Central', central: true, activa: true }, { id: 2, nombre: 'Suc 2', activa: true }, { id: 3, nombre: 'Suc 3', activa: true }, { id: 6, nombre: 'Ficticia', activa: false }],
  });
  app.use(router);
  let server;
  const pedir = async (user, metodo, ruta, body) => {
    if (!server) server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
    const res = await fetch(`http://127.0.0.1:${server.address().port}${ruta}`, { method: metodo, headers: { 'content-type': 'application/json', ...(user ? { 'x-user': user } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  const enviar = async (fecha = HOY) => {
    await pedir('central', 'GET', `/api/control-fisico/lista?fecha=${fecha}`);
    return pedir('central', 'POST', '/api/control-fisico/lista/enviar', { fecha });
  };
  const leer = fecha => JSON.parse(fs.readFileSync(path.join(dir, 'listas', `${fecha}.json`), 'utf8'));
  return { pedir, enviar, leer, reloj, stock, router, dir, cerrar: () => server && server.close() };
}

test('rutas: sesión, módulo y aislamiento de sucursal', async () => {
  const t = armar();
  try {
    assert.strictEqual((await t.pedir(null, 'GET', '/api/control-fisico/hoy')).status, 401);
    assert.strictEqual((await t.pedir('otro', 'GET', '/api/control-fisico/hoy')).status, 403);
    const r = await t.pedir('suc2', 'GET', '/api/control-fisico/hoy?sucursal=3');
    assert.strictEqual(r.body.sucursal.id, 2, 'ignora la sucursal pedida');
    assert.strictEqual((await t.pedir('suc2', 'POST', '/api/control-fisico/mensaje', { sucursal: 3, idProducto: '20', texto: 'x' })).status, 403);
    assert.strictEqual((await t.pedir('central', 'GET', '/api/control-fisico/hoy')).status, 400);
    assert.strictEqual((await t.pedir('suc2', 'GET', '/api/control-fisico/panel')).status, 403);
    assert.strictEqual((await t.pedir('central', 'GET', '/api/control-fisico/hoy?sucursal=1')).status, 400, 'la central no tiene control');
    for (const [m, ruta] of [['GET', 'lista'], ['POST', 'lista/enviar'], ['POST', 'lista/regenerar'], ['POST', 'asignar'], ['POST', 'quitar'], ['POST', 'reabrir'], ['POST', 'aprobar'], ['POST', 'rechazar'], ['GET', 'historial']]) {
      assert.strictEqual((await t.pedir('suc2', m, `/api/control-fisico/${ruta}`, m === 'POST' ? { fecha: HOY, sucursal: 2, idProducto: '99' } : undefined)).status, 403, ruta);
    }
  } finally { t.cerrar(); }
});

test('rutas: borrador, edición, envío único y flujo completo de la sucursal', async () => {
  const t = armar();
  try {
    let r = await t.pedir('suc2', 'GET', '/api/control-fisico/hoy');
    assert.deepStrictEqual([r.body.estado, r.body.enHorario, r.body.filas.length], ['esperando_lista', false, 0]);
    assert.strictEqual((await t.pedir('suc2', 'POST', '/api/control-fisico/actualizar', { items: [{ idProducto: '10', contada: 1 }] })).status, 409);

    r = await t.pedir('central', 'GET', `/api/control-fisico/lista?fecha=${HOY}`);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual([r.body.estado, r.body.puedeEnviar, r.body.motivoNoEnvio, r.body.cantidad], ['borrador', true, null, 8]);
    assert.deepStrictEqual(r.body.productos.slice(0, 2).map(p => [p.idProducto, p.origen, p.sucursalesNegativas, p.negativoTotal]), [['10', 'negativo', 2, -3], ['20', 'negativo', 1, -5]]);
    assert.ok(!r.body.productos.some(p => p.idProducto === '13'), 'excluye bulto');

    r = await t.pedir('central', 'POST', '/api/control-fisico/asignar', { fecha: HOY, idProducto: '99' });
    const { stocks, ...sinStock } = r.body.productos[0];
    assert.deepStrictEqual(sinStock, { idProducto: '99', plu: '99', nombre: 'Prod 99', pesable: false, origen: 'asignado', sucursalesNegativas: 0, negativoTotal: 0 });
    // Stock para la central: una columna por sucursal (central primero si existe) y su valor por producto.
    assert.ok(r.body.columnasStock.length > 0);
    assert.ok(r.body.columnasStock.every(c => c.id in stocks));
    assert.strictEqual((await t.pedir('central', 'POST', '/api/control-fisico/asignar', { fecha: HOY, idProducto: '99' })).status, 409);
    r = await t.pedir('central', 'POST', '/api/control-fisico/quitar', { fecha: HOY, idProducto: '20' });
    assert.ok(!r.body.productos.some(p => p.idProducto === '20'), 'quitar aplica a cualquier producto');
    r = await t.pedir('central', 'POST', '/api/control-fisico/lista/regenerar', { fecha: HOY });
    assert.strictEqual(r.body.productos[0].idProducto, '99', 'regenerar conserva los asignados');

    r = await t.pedir('central', 'POST', '/api/control-fisico/lista/enviar', { fecha: HOY });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual([r.body.estado, r.body.enviadaPor, r.body.puedeEnviar], ['enviada', 'central', false]);
    const ids = r.body.productos.map(p => p.idProducto);
    r = await t.pedir('central', 'POST', '/api/control-fisico/lista/enviar', { fecha: HOY });
    assert.deepStrictEqual([r.status, r.body.error], [409, 'La lista ya fue enviada.']);
    for (const ruta of ['asignar', 'quitar', 'lista/regenerar']) assert.strictEqual((await t.pedir('central', 'POST', `/api/control-fisico/${ruta}`, { fecha: HOY, idProducto: '11' })).status, 409, ruta);
    const vistos = JSON.parse(fs.readFileSync(path.join(t.dir, 'vistos.json'), 'utf8'));
    assert.ok(vistos.length && vistos.every(id => ids.includes(id)), 'los vistos se aplican al enviar');

    r = await t.pedir('suc2', 'GET', '/api/control-fisico/hoy');
    assert.deepStrictEqual([r.body.estado, r.body.enHorario], ['abierto', true]);
    assert.deepStrictEqual(r.body.filas.map(f => f.idProducto), ids, 'misma lista para todas');
    assert.strictEqual(r.body.filas.find(f => f.idProducto === '10').stockSistema, -2, 'stock de la sucursal al enviar');
    assert.strictEqual((await t.pedir('suc3', 'GET', '/api/control-fisico/hoy')).body.filas.find(f => f.idProducto === '10').stockSistema, -1);

    t.stock[2][0].stock = -3; // Siga cambió: actualizar relee
    const stockDe = id => (t.stock[2].concat(P('99', 7)).find(p => p.idProducto === id) || { stock: 0 }).stock;
    r = await t.pedir('suc2', 'POST', '/api/control-fisico/actualizar', { items: ids.map(id => ({ idProducto: id, contada: id === '10' ? 0 : stockDe(id) })) });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const f10 = r.body.filas.find(f => f.idProducto === '10');
    assert.deepStrictEqual([f10.stockSistema, f10.diferencia, f10.estado, f10.actualizadoPor], [-3, 3, 'pendiente', 'suc2']);

    r = await t.pedir('suc2', 'POST', '/api/control-fisico/cerrar', {});
    assert.deepStrictEqual([r.status, r.body.faltantes], [409, ['10']]);
    for (const p of PREG) await t.pedir('suc2', 'POST', '/api/control-fisico/checklist', { idProducto: '10', preguntaId: p.id, marcado: true });
    r = await t.pedir('suc2', 'POST', '/api/control-fisico/cerrar', {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual([r.body.estado, r.body.filas.find(f => f.idProducto === '10').estado], ['en_aprobacion', 'revisada']);
    assert.strictEqual((await t.pedir('central', 'POST', '/api/control-fisico/reabrir', { sucursal: 2, fecha: HOY })).status, 403);
    r = await t.pedir('admin', 'POST', '/api/control-fisico/reabrir', { sucursal: 2, fecha: HOY });
    assert.deepStrictEqual([r.body.estado, r.body.reabierto], ['abierto', true]);

    r = await t.pedir('central', 'GET', `/api/control-fisico/panel?fecha=${HOY}`);
    assert.deepStrictEqual([r.body.lista.estado, r.body.lista.total], ['enviada', ids.length]);
    assert.match(r.body.lista.enviadaEn, /^\d{4}-\d{2}-\d{2}T/);
    const eventos = fs.readFileSync(path.join(t.dir, 'eventos.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.deepStrictEqual(eventos.filter(e => e.tipo === 'lista_enviada').map(e => e.sucursales), [[2, 3]]);
  } finally { t.cerrar(); }
});

test('rutas: no se envía fuera de hora, otro día ni en día sin control; fecha pasada sin lista = sin_control', async () => {
  const t = armar();
  try {
    t.reloj.ahora = new Date(2026, 11, 8, 13, 5);
    let r = await t.enviar();
    assert.deepStrictEqual([r.status, r.body.error], [409, 'Pasadas las 13:00 ya no se puede enviar.']);
    r = await t.pedir('central', 'GET', `/api/control-fisico/lista?fecha=${HOY}`);
    assert.deepStrictEqual([r.body.estado, r.body.puedeEnviar], ['borrador', false]);

    t.reloj.ahora = new Date(2026, 11, 8, 9, 0);
    r = await t.enviar('2026-12-09');
    assert.deepStrictEqual([r.status, r.body.error], [409, 'Solo se puede enviar la lista de hoy.']);
    r = await t.pedir('central', 'GET', '/api/control-fisico/lista?fecha=2026-12-07');
    assert.deepStrictEqual([r.body.estado, r.body.productos], ['sin_control', []]);
    assert.ok(!fs.existsSync(path.join(t.dir, 'listas', '2026-12-07.json')));

    await t.pedir('central', 'POST', '/api/control-fisico/config', { diasSemana: [1] }); // solo lunes; hoy es martes
    r = await t.pedir('central', 'GET', '/api/control-fisico/lista?fecha=2026-12-15');
    assert.deepStrictEqual([r.body.estado, r.body.esDiaControl], ['sin_control', false], 'no genera en día sin control');
    r = await t.pedir('central', 'POST', '/api/control-fisico/lista/enviar', { fecha: HOY });
    assert.deepStrictEqual([r.status, r.body.error], [409, 'Hoy no es día de control.']);
  } finally { t.cerrar(); }
});

test('rutas: lista sin enviar no genera error operativo; las sucursales esperan hasta las 13', async () => {
  const t = armar();
  try {
    await t.pedir('central', 'GET', `/api/control-fisico/lista?fecha=${HOY}`);
    let r = await t.pedir('central', 'GET', `/api/control-fisico/panel?fecha=${HOY}`);
    assert.deepStrictEqual(r.body.sucursales.map(s => [s.id, s.estado]), [[2, 'esperando_lista'], [3, 'esperando_lista']]);
    assert.deepStrictEqual([r.body.lista.estado, r.body.lista.enviadaEn], ['borrador', null]);

    t.reloj.ahora = new Date(2026, 11, 8, 13, 5);
    await t.router.chequearCierres();
    r = await t.pedir('suc2', 'GET', '/api/control-fisico/hoy');
    assert.deepStrictEqual([r.body.estado, r.body.filas.length, r.body.cerradoPor], ['sin_lista', 0, null]);
    assert.strictEqual(t.leer(HOY).sucursales, undefined, 'no se crean días de sucursal');
    t.reloj.ahora = new Date(2026, 11, 9, 9, 0);
    await t.router.chequearCierres();
    assert.ok(!fs.readFileSync(path.join(t.dir, 'eventos.jsonl'), 'utf8').includes('cierre_auto'));
  } finally { t.cerrar(); }
});

test('rutas: lista enviada sin cerrar queda error operativo a las 13 con filas sin_control', async () => {
  const t = armar();
  try {
    assert.strictEqual((await t.enviar()).status, 200);
    t.reloj.ahora = new Date(2026, 11, 8, 13, 5);
    assert.strictEqual((await t.pedir('suc3', 'POST', '/api/control-fisico/actualizar', { items: [{ idProducto: '10', contada: 1 }] })).status, 409);
    await t.router.chequearCierres();
    const d = t.leer(HOY).sucursales;
    assert.deepStrictEqual([d[2].estado, d[3].estado, d[2].cerradoPor], ['error_operativo', 'error_operativo', 'sistema']);
    const r = await t.pedir('suc3', 'GET', '/api/control-fisico/hoy');
    assert.ok(r.body.filas.length && r.body.filas.every(f => f.estado === 'sin_control'));
    assert.strictEqual(r.body.enHorario, false);
  } finally { t.cerrar(); }
});

test('rutas: sinControl de una sucursal la deja afuera del envío', async () => {
  const t = armar();
  try {
    await t.pedir('central', 'POST', '/api/control-fisico/config', { sinControl: [{ fecha: HOY, sucursal: 3 }], preguntas: [{ id: 'pnuevo', texto: '¿Recontado?' }] });
    assert.strictEqual((await t.enviar()).status, 200);
    assert.deepStrictEqual(Object.keys(t.leer(HOY).sucursales), ['2']);
    const r = await t.pedir('suc3', 'GET', '/api/control-fisico/hoy');
    assert.deepStrictEqual([r.body.sinControl, r.body.estado, r.body.filas.length, r.body.proximoDiaControl], [true, 'sin_lista', 0, '2026-12-09']);
    assert.deepStrictEqual((await t.pedir('suc2', 'GET', '/api/control-fisico/hoy')).body.preguntas, [{ id: 'pnuevo', texto: '¿Recontado?' }]);
  } finally { t.cerrar(); }
});

test('rutas: POST concurrentes de actualizar y checklist no pisan cambios (cola del store)', async () => {
  const t = armar();
  try {
    t.stock[2] = Array.from({ length: 8 }, (_, i) => P(String(100 + i), i + 1));
    t.stock[3] = [];
    await t.enviar();
    const ids = (await t.pedir('suc2', 'GET', '/api/control-fisico/hoy')).body.filas.map(f => f.idProducto);
    assert.strictEqual(ids.length, 8);
    const rs = await Promise.all(ids.map(id => t.pedir('suc2', 'POST', '/api/control-fisico/actualizar', { items: [{ idProducto: id, contada: 0 }] })));
    assert.ok(rs.every(r => r.status === 200), JSON.stringify(rs.map(r => r.status)));
    const rc = await Promise.all(ids.flatMap(id => PREG.map(p => t.pedir('suc2', 'POST', '/api/control-fisico/checklist', { idProducto: id, preguntaId: p.id, marcado: true }))));
    assert.ok(rc.every(r => r.status === 200));
    const fin = await t.pedir('suc2', 'GET', '/api/control-fisico/hoy');
    assert.ok(fin.body.filas.every(f => f.contada === 0 && f.estado === 'revisada'));
    assert.strictEqual(t.leer(HOY).sucursales[2].filas.filter(f => f.contada === 0).length, 8);
  } finally { t.cerrar(); }
});

test('store: encolar serializa y un error no traba la cola; vistos default []', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-store-'));
  const store = crearStore(dir);
  const orden = [];
  const lenta = store.encolar(async () => { await new Promise(r => setTimeout(r, 20)); orden.push('a'); });
  const falla = store.encolar(async () => { orden.push('b'); throw new Error('x'); });
  const sigue = store.encolar(async () => { orden.push('c'); return 1; });
  await lenta; await assert.rejects(falla, /x/); assert.strictEqual(await sigue, 1);
  assert.deepStrictEqual(orden, ['a', 'b', 'c']);
  assert.deepStrictEqual(await store.leerLista('2026-01-01'), {});
  assert.deepStrictEqual(await store.fechasConLista(), []);
  assert.deepStrictEqual(await store.leerVistos(), []);
  fs.writeFileSync(path.join(dir, 'config.json'), '{roto');
  await assert.rejects(store.leerConfig(), /config\.json/);
});

test('rutas: al arrancar cierra días enviados que quedaron abiertos; respeta reabiertos y cerrados', async () => {
  const t = armar();
  try {
    const listas = path.join(t.dir, 'listas');
    fs.mkdirSync(listas, { recursive: true });
    const fila = { ...cf.filaNueva(P('11', 5), 'azar'), contada: 5 };
    const abierto = { estado: 'abierto', filas: [fila, cf.filaNueva(P('10', -2), 'negativo')] };
    const lista = { estado: 'enviada', productos: [] };
    fs.writeFileSync(path.join(listas, '2026-12-05.json'), JSON.stringify({ lista, sucursales: { 2: abierto, 3: { ...abierto, reabierto: true } } }));
    fs.writeFileSync(path.join(listas, '2026-12-06.json'), JSON.stringify({ lista, sucursales: { 2: { ...abierto, estado: 'cerrado', cerradoPor: 'suc2' } } }));
    await t.router.chequearCierres(); // 9:00: hoy no se toca
    const d5 = t.leer('2026-12-05').sucursales;
    assert.deepStrictEqual([d5[2].estado, d5[2].cerradoPor], ['error_operativo', 'sistema']);
    assert.strictEqual(d5[3].estado, 'abierto', 'el reabierto por admin no se cierra solo');
    assert.strictEqual(t.leer('2026-12-06').sucursales[2].cerradoPor, 'suc2');
    assert.ok(!fs.existsSync(path.join(listas, '2026-12-07.json')), 'sin archivo no se inventa error');
    const r = await t.pedir('central', 'GET', '/api/control-fisico/hoy?sucursal=2&fecha=2026-12-05');
    assert.deepStrictEqual(r.body.filas.map(f => f.estado), ['ok', 'sin_control']);
  } finally { t.cerrar(); }
});

test('rutas: config solo para central; GET devuelve defaults globales', async () => {
  const t = armar();
  try {
    assert.strictEqual((await t.pedir('suc2', 'POST', '/api/control-fisico/config', {})).status, 403);
    assert.strictEqual((await t.pedir('suc2', 'GET', '/api/control-fisico/config')).status, 403);
    assert.strictEqual((await t.pedir('suc2', 'GET', '/api/control-fisico/buscar-producto?q=pro')).status, 403);
    assert.strictEqual((await t.pedir(null, 'POST', '/api/control-fisico/config', {})).status, 401);
    const r = await t.pedir('central', 'GET', '/api/control-fisico/config');
    assert.deepStrictEqual(r.body, { cantidad: 8, diasSemana: [0, 1, 2, 3, 4, 5, 6], sinControl: [], preguntas: PREG });
    assert.strictEqual((await t.pedir('central', 'POST', '/api/control-fisico/config', { cantidad: 0 })).status, 400);
    assert.ok(!fs.existsSync(path.join(t.dir, 'config.json')), 'config inválida no se guarda');
    await t.pedir('central', 'POST', '/api/control-fisico/config', { cantidad: 2 });
    assert.strictEqual((await t.pedir('central', 'GET', `/api/control-fisico/lista?fecha=${HOY}`)).body.productos.length, 2);
  } finally { t.cerrar(); }
});

test('rutas: sucursal no escribe en otra sucursal', async () => {
  const t = armar();
  try {
    await t.enviar();
    for (const [ruta, body] of [['actualizar', { items: [{ idProducto: '10', contada: 1 }] }], ['checklist', { idProducto: '10', preguntaId: 'p1', marcado: true }], ['cerrar', {}]]) {
      assert.strictEqual((await t.pedir('suc2', 'POST', `/api/control-fisico/${ruta}`, { ...body, sucursal: 3 })).status, 403, ruta);
    }
    const r = await t.pedir('suc3', 'GET', '/api/control-fisico/hoy');
    assert.ok(r.body.filas.every(f => f.contada == null), 'la sucursal 3 quedó intacta');
  } finally { t.cerrar(); }
});

test('rutas: admin o usuario con ambos módulos sin ?sucursal usa su idSucursal', async () => {
  const t = armar();
  try {
    let r = await t.pedir('admin', 'GET', '/api/control-fisico/hoy');
    assert.strictEqual(r.body.sucursal.id, 2);
    r = await t.pedir('ambos', 'GET', '/api/control-fisico/hoy');
    assert.strictEqual(r.body.sucursal.id, 3);
    r = await t.pedir('ambos', 'GET', '/api/control-fisico/hoy?sucursal=2');
    assert.strictEqual(r.body.sucursal.id, 2, 'con ?sucursal manda la pedida');
  } finally { t.cerrar(); }
});

test('rutas: día pasado reabierto lo edita y cierra la central con fecha; sin envío no se reabre', async () => {
  const t = armar();
  try {
    await t.enviar();
    t.reloj.ahora = new Date(2026, 11, 9, 10, 0);
    let r = await t.pedir('central', 'GET', `/api/control-fisico/hoy?sucursal=2&fecha=${HOY}`);
    assert.deepStrictEqual([r.body.estado, r.body.reabierto], ['error_operativo', false]);
    r = await t.pedir('admin', 'POST', '/api/control-fisico/reabrir', { sucursal: 2, fecha: HOY });
    assert.deepStrictEqual([r.body.estado, r.body.reabierto, r.body.enHorario], ['abierto', true, true]);
    t.reloj.ahora = new Date(2026, 11, 9, 18, 0);
    await t.router.chequearCierres();
    r = await t.pedir('central', 'POST', '/api/control-fisico/actualizar', { sucursal: 2, fecha: HOY, items: [{ idProducto: '11', contada: 5 }] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.estado, 'abierto', 'el cierre automático no toca el reabierto');
    r = await t.pedir('central', 'POST', '/api/control-fisico/cerrar', { sucursal: 2, fecha: HOY });
    assert.deepStrictEqual([r.status, r.body.estado, r.body.reabierto], [200, 'en_aprobacion', false]);
    assert.strictEqual((await t.pedir('admin', 'POST', '/api/control-fisico/reabrir', { sucursal: 2, fecha: '2026-12-07' })).status, 409);
  } finally { t.cerrar(); }
});

// ── Check lista única: casos que faltaban ──────────────────────────────────────
test('rutas: regenerar conserva todos los asignados en orden y no gasta vistos', async () => {
  const t = armar();
  try {
    await t.pedir('central', 'GET', `/api/control-fisico/lista?fecha=${HOY}`);
    await t.pedir('central', 'POST', '/api/control-fisico/asignar', { fecha: HOY, idProducto: '99' });
    let r = await t.pedir('central', 'POST', '/api/control-fisico/asignar', { fecha: HOY, idProducto: '13' }); // bulto: a mano sí entra
    assert.deepStrictEqual(r.body.productos.slice(0, 2).map(p => [p.idProducto, p.origen]), [['99', 'asignado'], ['13', 'asignado']]);
    r = await t.pedir('central', 'POST', '/api/control-fisico/lista/regenerar', { fecha: HOY });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body.productos.slice(0, 2).map(p => [p.idProducto, p.origen]), [['99', 'asignado'], ['13', 'asignado']]);
    assert.strictEqual(new Set(r.body.productos.map(p => p.idProducto)).size, r.body.productos.length, 'sin repetidos');
    assert.ok(!fs.existsSync(path.join(t.dir, 'vistos.json')), 'regenerar no aplica vistos');
  } finally { t.cerrar(); }
});

test('rutas: lista vacía no se envía; asignar inexistente 404; editar sin lista 409', async () => {
  const t = armar();
  try {
    let r = await t.pedir('central', 'GET', `/api/control-fisico/lista?fecha=${HOY}`);
    for (const p of r.body.productos) await t.pedir('central', 'POST', '/api/control-fisico/quitar', { fecha: HOY, idProducto: p.idProducto });
    r = await t.pedir('central', 'GET', `/api/control-fisico/lista?fecha=${HOY}`);
    assert.deepStrictEqual([r.body.productos.length, r.body.puedeEnviar, r.body.motivoNoEnvio], [0, false, 'La lista está vacía.']);
    r = await t.pedir('central', 'POST', '/api/control-fisico/lista/enviar', { fecha: HOY });
    assert.deepStrictEqual([r.status, r.body.error], [409, 'La lista está vacía.']);
    assert.strictEqual(t.leer(HOY).sucursales, undefined);
    assert.strictEqual((await t.pedir('central', 'POST', '/api/control-fisico/asignar', { fecha: HOY, idProducto: 'NOEXISTE' })).status, 404);
    for (const ruta of ['asignar', 'quitar', 'lista/regenerar']) {
      assert.strictEqual((await t.pedir('central', 'POST', `/api/control-fisico/${ruta}`, { fecha: '2026-12-01', idProducto: '11' })).status, 409, ruta);
    }
  } finally { t.cerrar(); }
});

test('rutas: sucursal en esperando_lista no puede escribir nada ni pedir otra fecha', async () => {
  const t = armar();
  try {
    await t.pedir('central', 'GET', `/api/control-fisico/lista?fecha=${HOY}`);
    for (const [ruta, body] of [['actualizar', { items: [{ idProducto: '10', contada: 1 }] }], ['checklist', { idProducto: '10', preguntaId: 'p1', marcado: true }], ['mensaje', { idProducto: '10', texto: 'x' }], ['cerrar', {}]]) {
      const r = await t.pedir('suc2', 'POST', `/api/control-fisico/${ruta}`, body);
      assert.deepStrictEqual([r.status, r.body.error], [409, 'No hay lista de control para este día.'], ruta);
    }
    const r = await t.pedir('suc2', 'GET', '/api/control-fisico/hoy?fecha=2026-12-01');
    assert.deepStrictEqual([r.body.fecha, r.body.estado], [HOY, 'esperando_lista'], 'la sucursal opera siempre sobre hoy');
    assert.strictEqual(t.leer(HOY).sucursales, undefined);
  } finally { t.cerrar(); }
});

test('páginas: todo <script>/<link> local de las dos páginas se sirve', () => {
  const t = armar();
  try {
    const rutasRouter = new Set(t.router.stack.filter(l => l.route && l.route.methods.get).map(l => l.route.path));
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    for (const html of ['control_fisico.html', 'control_fisico_central.html']) {
      const src = fs.readFileSync(path.join(__dirname, '..', 'public', html), 'utf8');
      const locales = [...src.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css|png))"/g)].map(m => m[1]);
      assert.ok(locales.includes('/js/control_fisico_comun.js'));
      for (const u of locales) {
        assert.ok(rutasRouter.has(u) || server.includes(`app.get('${u}'`), `${html}: ${u} no se sirve`);
        assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', ...u.slice(1).split('/'))), `${u} no existe en public/`);
      }
    }
    assert.ok(rutasRouter.has('/js/control_fisico_lista.js'));
  } finally { t.cerrar(); }
});

test('rutas: /hoy?stock=1 suma stock de central + sucursales solo para la central', async () => {
  const t = armar();
  try {
    await t.pedir('central', 'GET', `/api/control-fisico/lista?fecha=${HOY}`);
    assert.strictEqual((await t.enviar()).status, 200);
    const c = await t.pedir('central', 'GET', '/api/control-fisico/hoy?sucursal=2&stock=1');
    assert.strictEqual(c.status, 200);
    assert.strictEqual(c.body.columnasStock[0].id, 1, 'central primero');
    assert.ok(c.body.filas.length && c.body.filas.every(f => f.stocks && typeof f.stocks === 'object'));
    const s = await t.pedir('suc2', 'GET', '/api/control-fisico/hoy?stock=1');
    assert.strictEqual(s.body.columnasStock, undefined, 'la sucursal no recibe stock ajeno');
  } finally { t.cerrar(); }
});

test('rutas: chat por producto entre sucursal y central, con lado y orden', async () => {
  const t = armar();
  try {
    await t.pedir('central', 'GET', `/api/control-fisico/lista?fecha=${HOY}`);
    assert.strictEqual((await t.enviar()).status, 200);
    const id = (await t.pedir('suc2', 'GET', '/api/control-fisico/hoy')).body.filas[0].idProducto;
    let r = await t.pedir('suc2', 'POST', '/api/control-fisico/mensaje', { idProducto: id, texto: 'No encuentro el remito' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    r = await t.pedir('central', 'POST', '/api/control-fisico/mensaje', { sucursal: 2, idProducto: id, texto: 'Revisá el 123' });
    const msgs = (await t.pedir('suc2', 'GET', '/api/control-fisico/hoy')).body.filas.find(f => f.idProducto === id).mensajes;
    assert.deepStrictEqual(msgs.map(m => [m.lado, m.usuario, m.texto]), [['sucursal', 'suc2', 'No encuentro el remito'], ['central', 'central', 'Revisá el 123']]);
    const vivo = await t.pedir('suc2', 'GET', '/api/control-fisico/mensajes');
    assert.strictEqual(vivo.body.mensajes[id].length, 2, 'refresco en vivo trae los chats');
    assert.strictEqual((await t.pedir('central', 'GET', '/api/control-fisico/mensajes?sucursal=2')).body.mensajes[id].length, 2);
    assert.strictEqual((await t.pedir('suc2', 'POST', '/api/control-fisico/mensaje', { idProducto: id, texto: '  ' })).status, 400, 'vacío no');
    assert.strictEqual((await t.pedir('suc2', 'POST', '/api/control-fisico/mensaje', { sucursal: 3, idProducto: id, texto: 'x' })).status, 403, 'otra sucursal no');
  } finally { t.cerrar(); }
});

// ── Aprobación de cierre e historial ───────────────────────────────────────────
// Deja la sucursal 2 lista para cerrar: todo contado igual al stock (sin diferencias).
async function contarTodo(t, user = 'suc2', extra = {}) {
  const filas = (await t.pedir('central', 'GET', '/api/control-fisico/hoy?sucursal=2' + (extra.fecha ? `&fecha=${extra.fecha}` : ''))).body.filas;
  const items = filas.map(f => ({ idProducto: f.idProducto, contada: Math.max(0, f.stockSistema) }));
  return t.pedir(user, 'POST', '/api/control-fisico/actualizar', { ...extra, items });
}

test('aprobación: cerrar → en_aprobacion → aprobar → cerrado y en el historial', async () => {
  const t = armar();
  try {
    t.stock[2] = [P('11', 5), P('12', 3, 'Queso', true)];
    await t.enviar();
    assert.strictEqual((await contarTodo(t)).status, 200);
    let r = await t.pedir('suc2', 'POST', '/api/control-fisico/cerrar', {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual([r.body.estado, r.body.enviadoAprobacionPor, r.body.cerradoPor, r.body.rechazo, r.body.rechazado], ['en_aprobacion', 'suc2', null, null, false]);
    assert.match(r.body.enviadoAprobacionEn, /^\d{4}-\d{2}-\d{2}T/);
    assert.strictEqual((await t.pedir('suc2', 'POST', '/api/control-fisico/actualizar', { items: [{ idProducto: '11', contada: 1 }] })).status, 409, 'en aprobación no se edita');
    r = await t.pedir('central', 'GET', `/api/control-fisico/panel?fecha=${HOY}`);
    assert.deepStrictEqual([r.body.pendientesAprobacion, r.body.sucursales.find(s => s.id === 2).estado, r.body.sucursales.find(s => s.id === 2).enviadoAprobacionPor], [1, 'en_aprobacion', 'suc2']);
    assert.strictEqual((await t.pedir('central', 'GET', '/api/control-fisico/historial')).body.dias.length, 0, 'en aprobación no va al historial');

    t.reloj.ahora = new Date(2026, 11, 8, 13, 5);
    await t.router.chequearCierres();
    assert.strictEqual(t.leer(HOY).sucursales[2].estado, 'en_aprobacion', 'el cierre automático no toca en_aprobacion');

    r = await t.pedir('central', 'POST', '/api/control-fisico/aprobar', { sucursal: 2, fecha: HOY });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual([r.body.estado, r.body.cerradoPor, r.body.rechazado], ['cerrado', 'central', false]);
    assert.strictEqual((await t.pedir('central', 'POST', '/api/control-fisico/aprobar', { sucursal: 2, fecha: HOY })).status, 409, 'ya aprobado');
    r = await t.pedir('central', 'GET', '/api/control-fisico/historial?sucursal=2');
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const [d] = r.body.dias;
    assert.deepStrictEqual([d.fecha, d.sucursal, d.estado, d.cerradoPor, d.total, d.ok, d.conDiferencia, d.revisadas], [HOY, { id: 2, nombre: 'Suc 2' }, 'cerrado', 'central', 4, 4, 0, 0]); // la lista suma productos de la suc 3
    r = await t.pedir('central', 'GET', '/api/control-fisico/historial');
    assert.deepStrictEqual(r.body.dias.map(x => [x.sucursal.id, x.estado]), [[2, 'cerrado'], [3, 'error_operativo']], 'sin sucursal trae todas');
    const eventos = fs.readFileSync(path.join(t.dir, 'eventos.jsonl'), 'utf8');
    assert.ok(eventos.includes('"tipo":"aprobar"'));
  } finally { t.cerrar(); }
});

test('aprobación: rechazar → abierto y editable pasadas las 13 → cerrar de nuevo → aprobar', async () => {
  const t = armar();
  try {
    t.stock[2] = [P('11', 5)];
    await t.enviar();
    await contarTodo(t);
    await t.pedir('suc2', 'POST', '/api/control-fisico/cerrar', {});
    assert.strictEqual((await t.pedir('central', 'POST', '/api/control-fisico/rechazar', { sucursal: 2, fecha: HOY })).status, 400, 'sin motivo');
    assert.strictEqual((await t.pedir('central', 'POST', '/api/control-fisico/rechazar', { sucursal: 2, fecha: HOY, motivo: '   ' })).status, 400);
    assert.strictEqual((await t.pedir('central', 'POST', '/api/control-fisico/rechazar', { sucursal: 2, fecha: HOY, motivo: 'x'.repeat(501) })).status, 400);
    let r = await t.pedir('central', 'POST', '/api/control-fisico/rechazar', { sucursal: 2, fecha: HOY, motivo: 'Recontá el 11' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual([r.body.estado, r.body.rechazado, r.body.rechazo.motivo, r.body.rechazo.usuario], ['abierto', true, 'Recontá el 11', 'central']);
    assert.strictEqual((await t.pedir('central', 'POST', '/api/control-fisico/rechazar', { sucursal: 2, fecha: HOY, motivo: 'otra' })).status, 409, 'rechazar exige en_aprobacion');

    t.reloj.ahora = new Date(2026, 11, 8, 15, 0);
    await t.router.chequearCierres();
    r = await t.pedir('suc2', 'GET', '/api/control-fisico/hoy');
    assert.deepStrictEqual([r.body.estado, r.body.rechazado, r.body.enHorario], ['abierto', true, true], 'el cierre automático no toca el rechazado');
    r = await t.pedir('suc2', 'POST', '/api/control-fisico/actualizar', { items: [{ idProducto: '11', contada: 5 }] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    r = await t.pedir('suc2', 'POST', '/api/control-fisico/cerrar', {});
    assert.deepStrictEqual([r.status, r.body.estado, r.body.rechazado, r.body.rechazo.motivo], [200, 'en_aprobacion', false, 'Recontá el 11']);
    r = await t.pedir('central', 'POST', '/api/control-fisico/aprobar', { sucursal: 2, fecha: HOY });
    assert.deepStrictEqual([r.body.estado, r.body.rechazado, r.body.rechazo], ['cerrado', false, null]);
  } finally { t.cerrar(); }
});

test('aprobación: aprobar fuera de en_aprobacion 409; la sucursal no aprueba, rechaza ni ve historial', async () => {
  const t = armar();
  try {
    await t.enviar();
    assert.strictEqual((await t.pedir('central', 'POST', '/api/control-fisico/aprobar', { sucursal: 2, fecha: HOY })).status, 409, 'abierto');
    assert.strictEqual((await t.pedir('central', 'POST', '/api/control-fisico/aprobar', { sucursal: 2, fecha: '2026-12-01' })).status, 409, 'sin día');
    assert.strictEqual((await t.pedir('suc2', 'POST', '/api/control-fisico/aprobar', {})).status, 403);
    assert.strictEqual((await t.pedir('suc2', 'POST', '/api/control-fisico/rechazar', { motivo: 'x' })).status, 403);
    assert.strictEqual((await t.pedir('suc2', 'GET', '/api/control-fisico/historial')).status, 403);
  } finally { t.cerrar(); }
});

test('historial: default 15 días, rango máximo 93, fechas inválidas 400, orden por fecha desc', async () => {
  const t = armar();
  try {
    const listas = path.join(t.dir, 'listas');
    fs.mkdirSync(listas, { recursive: true });
    const dia = (estado, extra = {}) => ({ estado, cerradoPor: 'x', cerradoEn: 'y', filas: [{ ...cf.filaNueva(P('11', 5), 'azar'), contada: 4 }], ...extra });
    const lista = { estado: 'enviada', productos: [] };
    fs.writeFileSync(path.join(listas, '2026-11-23.json'), JSON.stringify({ lista, sucursales: { 2: dia('cerrado') } })); // fuera del default
    fs.writeFileSync(path.join(listas, '2026-11-24.json'), JSON.stringify({ lista, sucursales: { 3: dia('cerrado'), 2: dia('error_operativo') } }));
    fs.writeFileSync(path.join(listas, '2026-12-07.json'), JSON.stringify({ lista, sucursales: { 2: dia('cerrado'), 3: dia('en_aprobacion') } }));
    let r = await t.pedir('central', 'GET', '/api/control-fisico/historial');
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body.dias.map(d => [d.fecha, d.sucursal.id, d.estado]), [['2026-12-07', 2, 'cerrado'], ['2026-11-24', 2, 'error_operativo'], ['2026-11-24', 3, 'cerrado']]);
    assert.deepStrictEqual([r.body.dias[0].conDiferencia, r.body.dias[0].ok], [1, 0]);
    r = await t.pedir('central', 'GET', '/api/control-fisico/historial?desde=2026-11-23&hasta=2026-11-23&sucursal=2');
    assert.deepStrictEqual(r.body.dias.map(d => d.fecha), ['2026-11-23']);
    assert.strictEqual((await t.pedir('central', 'GET', '/api/control-fisico/historial?desde=2026-09-07&hasta=2026-12-08')).status, 200, '93 días');
    assert.strictEqual((await t.pedir('central', 'GET', '/api/control-fisico/historial?desde=2026-09-06&hasta=2026-12-08')).status, 400, '94 días');
    assert.strictEqual((await t.pedir('central', 'GET', '/api/control-fisico/historial?desde=2026-12-08&hasta=2026-12-01')).status, 400);
    assert.strictEqual((await t.pedir('central', 'GET', '/api/control-fisico/historial?desde=2026-02-30')).status, 400);
    assert.strictEqual((await t.pedir('central', 'GET', '/api/control-fisico/historial?sucursal=1')).status, 400);
  } finally { t.cerrar(); }
});
