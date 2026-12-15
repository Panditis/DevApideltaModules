'use strict';
// Control de repartos por facturación: rutas /api/reparto/control* (sucursal) y /api/reparto/envios*
// (Central, permiso reparto-central), y lecturas de reparto_siga. Sin Siga ni servidor.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const rep = require('../lib/reparto');

const CFG = { sucursales: { riv: { idSucursal: 5, idCliente: 979, T: 10 }, urq: { idSucursal: 2, idCliente: 618, T: 9 },
  logia: { idSucursal: 8, idCliente: 1423, T: 0 }, sucu11: { idSucursal: 11, idCliente: null } } };
const F1 = { comprobante: 'X-0001-00000010', fecha: '2026-12-09 08:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 2 }, { plu: 200, nombre: 'B', cant: 1 }] };
const F2 = { comprobante: 'X-0001-00000011', fecha: '2026-12-09 09:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 3 }] };

function montar({ idSucursal = 5, esAdmin = false, central = false, facturas = { riv: [F1, F2] }, cfg = CFG, resolver = async () => null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reparto-rutas-'));
  const desdes = [];
  const router = require('../routes/rutas_reparto')({
    DATA_DIR: dir, DISTRIB_CONFIG_PATH: 'DIST', leerJSON: () => cfg, idSucursalDe: () => idSucursal,
    tienePermiso: (u, ref) => !!u && ref === 'reparto-central' && (u.esAdmin || central),
    sucursalesSiga: async () => [{ id: 5, nombre: 'Rivadavia' }, { id: 2, nombre: 'Urquiza' }],
    siga: {
      ultimoRecSuc: async () => ({ riv: '2026-12-08 10:00:00', urq: '2026-12-07 10:00:00' }),
      facturasDesde: async d => { desdes.push(d); return Object.fromEntries(Object.keys(d).filter(k => facturas[k]).map(k => [k, facturas[k]])); },
      resolverCodigo: resolver,
    },
  });
  const llamar = async (metodo, url, { body = {}, query = {} } = {}) => {
    const capa = router.stack.find(l => l.route && l.route.methods[metodo] && l.match(url));
    assert.ok(capa, `sin ruta ${metodo} ${url}`);
    const res = { code: 200, h: {}, siguio: false, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; },
      send(b) { this.body = b; return this; }, attachment(n) { this.h.attachment = n; return this; }, type(t) { this.h.type = t; return this; },
      redirect(u) { this.redir = u; return this; } };
    await capa.route.stack[0].handle({ method: metodo.toUpperCase(), originalUrl: url, params: capa.params, body, query,
      session: { user: { id: 1, usuario: 'ana', esAdmin } } }, res, () => { res.siguio = true; });
    return res;
  };
  return { router, llamar, desdes, leer: () => rep.leer(path.join(dir, 'recepciones.json')), limpiar: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('sucursal: lista sus facturaciones desde el último REC-SUC; ajena 403; sin sucursal 403; admin elige', async (t) => {
  const m = montar(); t.after(m.limpiar);
  const r = await m.llamar('get', '/api/reparto/control');
  assert.strictEqual(r.code, 200);
  assert.deepStrictEqual([r.body.suc, r.body.facturaciones.map(f => f.estado), r.body.sucursales], ['riv', ['sin_controlar', 'sin_controlar'], undefined]);
  assert.deepStrictEqual([r.body.desde, m.desdes], ['2026-12-08 10:00:00', [{ riv: '2026-12-08 10:00:00' }]]);
  assert.strictEqual((await m.llamar('get', '/api/reparto/control', { query: { suc: 'urq' } })).code, 403);
  assert.strictEqual((await m.llamar('get', '/api/reparto/control', { query: { suc: 'logia' } })).code, 400);   // T = 0
  const s = montar({ idSucursal: 1 }); t.after(s.limpiar);
  assert.strictEqual((await s.llamar('get', '/api/reparto/control')).code, 403);
  const a = montar({ idSucursal: 1, esAdmin: true }); t.after(a.limpiar);
  const ra = await a.llamar('get', '/api/reparto/control', { query: { suc: 'urq' } });
  assert.deepStrictEqual([ra.body.suc, ra.body.sucursales.map(x => x.suc)], ['urq', ['riv', 'urq']]);
});

test('sucursal sin REC-SUC en Siga: no hay desde dónde buscar → lista vacía, sin consultar cotizaciones', async (t) => {
  const m = montar({ idSucursal: 1, esAdmin: true, cfg: { sucursales: { ...CFG.sucursales, ram: { idSucursal: 9, idCliente: 1671, T: 9 } } } }); t.after(m.limpiar);
  const r = await m.llamar('get', '/api/reparto/control', { query: { suc: 'ram' } });
  assert.deepStrictEqual([r.code, r.body.desde, r.body.facturaciones, m.desdes], [200, null, [], []]);
});

test('sucursal: abrir → escanear (balanza directo, PLU pide cantidad) → tildar → cerrar', async (t) => {
  const resolver = async c => (c === '2000100005007' ? { plu: 100, nombre: 'Yerba', cant: 0.5, balanza: true }
    : c === '200' ? { plu: 200, nombre: 'B', cant: 1, balanza: false } : null);
  const m = montar({ resolver }); t.after(m.limpiar);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/abrir', { body: { comprobante: 'nada' } })).code, 400);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/abrir', { body: { comprobante: 'X-0001-00000099' } })).code, 404);
  const ab = await m.llamar('post', '/api/reparto/control/abrir', { body: { comprobante: F1.comprobante } });
  assert.strictEqual(ab.code, 200);
  const id = ab.body.control.id;
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/abrir', { body: { comprobante: F1.comprobante } })).code, 409);
  let r = await m.llamar('post', '/api/reparto/control/escanear', { body: { id, codigo: '2000100005007' } });
  assert.deepStrictEqual([r.body.linea.recibido, r.body.aviso], [0.5, null]);
  r = await m.llamar('post', '/api/reparto/control/escanear', { body: { id, codigo: '200' } });
  assert.deepStrictEqual([r.body.pedirCantidad, r.body.plu], [true, 200]);
  r = await m.llamar('post', '/api/reparto/control/escanear', { body: { id, codigo: '200', cant: 1 } });
  assert.strictEqual(r.body.aviso, 'completo');
  r = await m.llamar('post', '/api/reparto/control/escanear', { body: { id, codigo: '999' } });
  assert.deepStrictEqual([r.code, r.body.desconocido], [404, true]);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/cerrar', { body: { id } })).code, 400);
  r = await m.llamar('post', '/api/reparto/control/linea', { body: { id, plu: 100, accion: 'corregir', recibido: 1.5 } });
  assert.deepStrictEqual(r.body.resumen, { total: 2, revisadas: 2, difs: 1 });
  r = await m.llamar('post', '/api/reparto/control/cerrar', { body: { id } });
  assert.deepStrictEqual([r.code, r.body.control.estado, r.body.control.cerradoPor], [200, 'cerrado', 'ana']);
  const lista = await m.llamar('get', '/api/reparto/control');
  assert.deepStrictEqual(lista.body.facturaciones.map(f => f.estado), ['cerrado', 'sin_controlar']);
});

test('lista completa: abrir-lista, 409/400, suelto 409, factura nueva se suma, cerrar con lo nuevo sin revisar → 400', async (t) => {
  const facturas = { riv: [F1, F2] };
  const m = montar({ facturas }); t.after(m.limpiar);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/abrir-lista', { body: { suc: 'urq' } })).code, 403);
  const ab = await m.llamar('post', '/api/reparto/control/abrir-lista');
  assert.strictEqual(ab.code, 200);
  const c = ab.body.control;
  assert.deepStrictEqual([c.tipo, c.comprobante, c.fecha, c.comprobantes.length], ['lista', 'LISTA-1', F1.fecha, 2]);
  assert.deepStrictEqual(c.lineas.map(l => [l.plu, l.enviado]), [[100, 5], [200, 1]]);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/abrir-lista')).code, 409);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/abrir', { body: { comprobante: F1.comprobante } })).code, 409);
  let lista = await m.llamar('get', '/api/reparto/control');
  assert.deepStrictEqual(lista.body.facturaciones.map(f => [f.comprobante, f.tipo]), [['LISTA-1', 'lista']]);
  for (const plu of [100, 200]) await m.llamar('post', '/api/reparto/control/linea', { body: { id: c.id, plu, accion: 'tildar' } });

  facturas.riv = [F1, F2, { comprobante: 'X-0001-00000012', fecha: '2026-12-09 10:00:00.000', lineas: [{ plu: 300, nombre: 'C', cant: 4 }] }];
  const r = await m.llamar('post', '/api/reparto/control/cerrar', { body: { id: c.id } });
  assert.deepStrictEqual([r.code, r.body.pendientes], [400, 1]);
  const g = await m.llamar('get', `/api/reparto/control/${c.id}`);
  assert.deepStrictEqual([g.body.control.comprobantes.length, g.body.resumen], [3, { total: 3, revisadas: 2, difs: 0 }]);
  assert.strictEqual(m.leer().controles[0].comprobantes.length, 3);   // persistido
  lista = await m.llamar('get', '/api/reparto/control');
  assert.strictEqual(lista.body.facturaciones.length, 1);
  await m.llamar('post', '/api/reparto/control/linea', { body: { id: c.id, plu: 300, accion: 'tildar' } });
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/cerrar', { body: { id: c.id } })).code, 200);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/abrir-lista')).code, 400);   // nada sin controlar
});

test('lista completa: absorbe los abiertos por facturación (al abrir y al refrescar); el absorbido da 404', async (t) => {
  const F3 = { comprobante: 'X-0001-00000012', fecha: '2026-12-09 10:00:00.000', lineas: [{ plu: 300, nombre: 'C', cant: 4 }] };
  const facturas = { riv: [F1, F2] };
  const m = montar({ facturas }); t.after(m.limpiar);
  const ind = (await m.llamar('post', '/api/reparto/control/abrir', { body: { comprobante: F1.comprobante } })).body.control.id;
  await m.llamar('post', '/api/reparto/control/linea', { body: { id: ind, plu: 200, accion: 'tildar' } });
  const c = (await m.llamar('post', '/api/reparto/control/abrir-lista')).body.control;
  assert.deepStrictEqual(c.comprobantes.map(x => x.comprobante), [F1.comprobante, F2.comprobante]);
  assert.deepStrictEqual(c.lineas.map(l => [l.plu, l.enviado, l.revisado]), [[100, 5, false], [200, 1, true]]);
  assert.deepStrictEqual(m.leer().controles.map(x => x.id), [c.id]);
  assert.strictEqual((await m.llamar('get', `/api/reparto/control/${ind}`)).code, 404);
  facturas.riv = [F1, F2, F3];                                         // con lista abierta no se abre suelto: se suma a ella
  const ab = await m.llamar('post', '/api/reparto/control/abrir', { body: { comprobante: F3.comprobante } });
  assert.deepStrictEqual([ab.code, ab.body.error], [409, 'Hay una lista completa abierta: esta facturación se suma a ella.']);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/abrir', { body: { suc: 'riv', comprobante: F3.comprobante } })).code, 409);
  const lista = await m.llamar('get', '/api/reparto/control');
  assert.deepStrictEqual(lista.body.facturaciones.map(f => f.comprobante), [c.comprobante]);
  assert.deepStrictEqual(m.leer().controles.map(x => [x.id, x.comprobantes.length]), [[c.id, 3]]);
});

test('separar: lista → controles por comprobante; GET /control los lista y no los reabsorbe', async (t) => {
  const m = montar(); t.after(m.limpiar);
  const id = (await m.llamar('post', '/api/reparto/control/abrir-lista')).body.control.id;
  await m.llamar('post', '/api/reparto/control/linea', { body: { id, plu: 100, accion: 'faltante', cant: 1 } });   // recibido 4 de 5
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/separar', { body: { id: 'x' } })).code, 400);
  const r = await m.llamar('post', '/api/reparto/control/separar', { body: { id } });
  assert.strictEqual(r.code, 200);
  assert.deepStrictEqual(r.body.controles.map(c => [c.comprobante, c.estado, c.resumen.difs]), [[F1.comprobante, 'abierto', 0], [F2.comprobante, 'abierto', 1]]);
  const lista = await m.llamar('get', '/api/reparto/control');
  assert.deepStrictEqual(lista.body.facturaciones.map(f => [f.comprobante, f.estado, f.tipo]),
    [[F1.comprobante, 'abierto', undefined], [F2.comprobante, 'abierto', undefined]]);
  assert.deepStrictEqual(m.leer().controles.map(c => c.tipo), [undefined, undefined]);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/separar', { body: { id } })).code, 404);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/separar', { body: { id: id + 1 } })).code, 409);   // suelto: no es lista
});

test('Central: sin permiso 403; lista por sucursal; ajustar; REC-SUC sumado; procesar', async (t) => {
  const n = montar({ central: false }); t.after(n.limpiar);
  for (const [met, url, body] of [['get', '/api/reparto/envios'], ['get', '/api/reparto/envios/suc/riv/diferencias.csv'],
    ['post', '/api/reparto/envios/ajustar', { id: 1, plu: 1, final: 1 }], ['post', '/api/reparto/envios/exportar-recsuc', { suc: 'riv' }],
    ['post', '/api/reparto/envios/procesar', { suc: 'riv' }], ['get', '/reparto/envios']])
    assert.strictEqual((await n.llamar(met, url, { body })).code, 403, `${met} ${url}`);

  const m = montar({ central: true }); t.after(m.limpiar);
  for (const f of [F1, F2]) {
    const id = (await m.llamar('post', '/api/reparto/control/abrir', { body: { comprobante: f.comprobante } })).body.control.id;
    for (const l of f.lineas) await m.llamar('post', '/api/reparto/control/linea', { body: { id, plu: l.plu, accion: 'tildar' } });
    await m.llamar('post', '/api/reparto/control/cerrar', { body: { id } });
  }
  let lista = await m.llamar('get', '/api/reparto/envios');   // solo sucursales con controles cerrados
  assert.deepStrictEqual(lista.body.sucursales.map(s => [s.suc, s.nombre, s.listos.length, s.pendientes.length]), [['riv', 'Rivadavia', 2, 0]]);
  assert.deepStrictEqual(lista.body.sucursales[0].productos, [{ plu: 100, nombre: 'Yerba', cant: 5 }, { plu: 200, nombre: 'B', cant: 1 }]);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/procesar', { body: { suc: 'riv' } })).code, 409);   // sin REC-SUC
  let r = await m.llamar('post', '/api/reparto/envios/ajustar', { body: { id: 1, plu: 100, final: 1 } });
  assert.deepStrictEqual([r.code, r.body.linea.dif], [200, -1]);
  r = await m.llamar('post', '/api/reparto/envios/exportar-recsuc', { body: { suc: 'riv' } });
  assert.strictEqual(r.body.archivo.contenido, '5;100;Yerba;4;1;100\r\n5;200;B;1;1;200\r\n');
  lista = await m.llamar('get', '/api/reparto/envios');   // pendientes de cargar en Siga
  assert.deepStrictEqual([lista.body.sucursales[0].listos.length, lista.body.sucursales[0].pendientes.length], [0, 2]);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/ajustar', { body: { id: 1, plu: 100, final: 2 } })).code, 409);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/exportar-recsuc', { body: { suc: 'riv' } })).code, 409);   // nada nuevo
  const csv = await m.llamar('get', '/api/reparto/envios/suc/riv/diferencias.csv');
  assert.ok(csv.body.includes('X-0001-00000010;100;Yerba;2;2;1;-1'));
  r = await m.llamar('post', '/api/reparto/envios/procesar', { body: { suc: 'riv' } });
  assert.deepStrictEqual([r.code, r.body.procesados], [200, 2]);
  assert.deepStrictEqual((await m.llamar('get', '/api/reparto/control')).body.facturaciones, []);   // procesadas no se listan
  assert.deepStrictEqual((await m.llamar('get', '/api/reparto/envios')).body.sucursales, []);
});

test('páginas: /reparto redirige según permiso; /reparto/recepcion → /sucursales/recepcion', async (t) => {
  const c = montar({ central: true }); t.after(c.limpiar);
  assert.strictEqual((await c.llamar('get', '/reparto')).redir, '/reparto/envios');
  const s = montar(); t.after(s.limpiar);
  assert.strictEqual((await s.llamar('get', '/reparto')).redir, '/sucursales/recepcion');
  assert.strictEqual((await s.llamar('get', '/reparto/recepcion')).redir, '/sucursales/recepcion');
  const p = await c.llamar('get', '/reparto/envios');
  assert.deepStrictEqual([p.code, p.siguio], [200, true]);
});

test('reparto_siga.facturasDesde: COTIZACION no anuladas agrupadas por comprobante; fecha inválida no entra al SQL', async () => {
  const sqls = [];
  const query = async sql => {
    sqls.push(sql);
    return [
      { IdCliente: 979, Letra: 'X', CentroEmisor: 1, Comp: 10, IdProducto: '100', Nombre: 'Yerba', Fecha: '2026-12-09 08:00:00.000', Cant: '2' },
      { IdCliente: 979, Letra: 'X', CentroEmisor: 1, Comp: 10, IdProducto: '200', Nombre: 'B', Fecha: '2026-12-09 07:59:00.000', Cant: '1' },
      { IdCliente: 979, Letra: 'X', CentroEmisor: 1, Comp: 11, IdProducto: '100', Nombre: 'Yerba', Fecha: '2026-12-09 09:00:00.000', Cant: '3' },
      { IdCliente: 1, Letra: 'X', CentroEmisor: 1, Comp: 12, IdProducto: '1', Nombre: 'x', Fecha: '2026-12-09 09:00:00.000', Cant: '1' },
    ];
  };
  const s = require('../lib/reparto_siga')({ query, getPool: async () => null, leerJSON: () => CFG, DISTRIB_CONFIG_PATH: 'D', PRESENTACIONES_COMPRA_PATH: 'P' });
  const out = await s.facturasDesde({ riv: '2026-12-01 00:00:00', urq: "x' OR 1=1 --" });
  assert.deepStrictEqual(out, { riv: [
    { comprobante: 'X-0001-00000010', fecha: '2026-12-09 07:59:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 2 }, { plu: 200, nombre: 'B', cant: 1 }] },
    { comprobante: 'X-0001-00000011', fecha: '2026-12-09 09:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 3 }] },
  ] });
  const sql = sqls[0];
  assert.match(sql, /v\.IdTipoComprobante='COTIZACION'/);
  assert.match(sql, /!='ANULADO'/);
  assert.match(sql, /v\.IdCliente = 979 AND v\.Fecha > '2026-12-01 00:00:00'/);
  assert.doesNotMatch(sql, /OR 1=1/);
  assert.deepStrictEqual(await s.facturasDesde({}), {});
});

test('reparto_siga.cotizadoDesde: COTIZACION + DEV-COTIZACION netean por plu', async () => {
  const query = async () => [
    { IdCliente: 979, IdProducto: '9', Tipo: 'COTIZACION', Primera: '2026-12-03 10:00:00', Ultima: '2026-12-03 10:00:00', Cant: 6 },
    { IdCliente: 979, IdProducto: '9', Tipo: 'DEV-COTIZACION', Primera: '2026-12-03 11:00:00', Ultima: '2026-12-03 11:00:00', Cant: -1 },
  ];
  const s = require('../lib/reparto_siga')({ query, getPool: async () => null, leerJSON: () => CFG, DISTRIB_CONFIG_PATH: 'D', PRESENTACIONES_COMPRA_PATH: 'P' });
  assert.deepStrictEqual((await s.cotizadoDesde({ riv: '2026-12-02 08:00:00' })).riv,
    { 9: { primera: '2026-12-03 10:00:00', ultima: '2026-12-03 11:00:00', cant: 5 } });
});

test('historial: solo reparto-central; sucursal inválida 400; lista y búsqueda', async (t) => {
  const n = montar(); t.after(n.limpiar);
  assert.strictEqual((await n.llamar('get', '/api/reparto/envios/historial')).code, 403);
  const m = montar({ central: true }); t.after(m.limpiar);
  const id = (await m.llamar('post', '/api/reparto/control/abrir', { body: { comprobante: F1.comprobante } })).body.control.id;
  for (const l of F1.lineas) await m.llamar('post', '/api/reparto/control/linea', { body: { id, plu: l.plu, accion: 'tildar' } });
  await m.llamar('post', '/api/reparto/control/cerrar', { body: { id } });
  assert.strictEqual((await m.llamar('get', '/api/reparto/envios/historial', { query: { suc: 'nada' } })).code, 400);
  const h = await m.llamar('get', '/api/reparto/envios/historial', { query: { suc: 'riv' } });
  assert.deepStrictEqual([h.body.total, h.body.comprobantes[0].comprobante, h.body.sucursales.length], [1, F1.comprobante, 2]);
  const b = await m.llamar('get', '/api/reparto/envios/historial', { query: { q: 'yerba' } });
  assert.deepStrictEqual(b.body.lineas.map(l => [l.plu, l.suc, l.comprobante]), [[100, 'riv', F1.comprobante]]);
  assert.deepStrictEqual((await m.llamar('get', '/api/reparto/envios/historial', { query: { suc: 'urq' } })).body.comprobantes, []);
});

test('viajes en vivo: el stream avisa la fecha al guardar y al borrar; sin permiso 403', async (t) => {
  const m = montar({ central: true }); t.after(m.limpiar);
  const capa = m.router.stack.find(l => l.route && l.route.methods.get && l.match('/api/reparto/viajes/stream'));
  const escrito = [];
  let cerrar;
  const res = { code: 200, set() { return this; }, flushHeaders() {}, write(x) { escrito.push(x); }, status(c) { this.code = c; return this; }, end() {} };
  capa.route.stack[0].handle({ session: { user: { id: 1, usuario: 'ana' } }, on: (ev, fn) => { cerrar = fn; } }, res);
  t.after(() => cerrar());
  const g = await m.llamar('post', '/api/reparto/viajes/guardar', { body: { fecha: '2026-12-10', conductor: 'Juan', acompanantes: [], paradas: [] } });
  assert.strictEqual(g.code, 200);
  await m.llamar('post', '/api/reparto/viajes/borrar', { body: { id: g.body.viaje.id } });
  assert.deepStrictEqual(escrito, ['data: {"fecha":"2026-12-10"}\n\n', 'data: {"fecha":"2026-12-10"}\n\n']);
  const sin = montar(); t.after(sin.limpiar);
  const capa2 = sin.router.stack.find(l => l.route && l.route.methods.get && l.match('/api/reparto/viajes/stream'));
  const res2 = { ...res, code: 200 };
  capa2.route.stack[0].handle({ session: { user: { id: 1, usuario: 'ana' } }, on() {} }, res2);
  assert.strictEqual(res2.code, 403);
});
