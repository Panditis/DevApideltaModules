'use strict';
// Control de repartos E2: funciones puras de lib/reparto.js y permisos básicos de routes/rutas_reparto.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const rep = require('../lib/reparto');

const enc = (lineas, extra = {}) => ({ id: 1, suc: 'riv', estado: 'abierto', lineas, ...extra });
const linea = (plu, enviado, extra = {}) => ({ plu, nombre: '', enviado, recibido: enviado, escaneado: 0, revisado: false, origen: null, ...extra });

test('desdeEncargo (E3): con encargos = hasta del último (ignora REC-SUC posterior); sin encargos = REC-SUC', () => {
  const encargos = [{ suc: 'riv', hasta: '2026-12-09 09:41:12' }, { suc: 'urq', hasta: '2026-12-20 00:00:00' }];
  assert.strictEqual(rep.desdeEncargo(encargos, 'riv', '2026-12-08 10:00:00'), '2026-12-09 09:41:12');
  assert.strictEqual(rep.desdeEncargo(encargos, 'riv', '2026-12-10T08:00:00'), '2026-12-09 09:41:12');
  assert.strictEqual(rep.desdeEncargo([], 'riv', '2026-12-10T08:00:00'), '2026-12-10 08:00:00');
  assert.strictEqual(rep.desdeEncargo([], 'riv', undefined), null);
});

test('armarEncargo: snapshot con recibido = enviado, ignora cant <= 0 pero hasta cubre también los plu con neto <= 0', () => {
  const d = rep.armarEncargo({ 200: { ultima: '2026-12-09 09:00:00', cant: 3 }, 100: { ultima: '2026-12-09 10:00:00', cant: 8 },
    300: { ultima: '2026-12-10 10:00:00', cant: 0 } }, new Map([[100, 'Arroz']]));
  assert.strictEqual(d.hasta, '2026-12-10 10:00:00');   // el 300 (neto 0) no genera línea pero sí corre el corte
  assert.deepStrictEqual(d.lineas.map(l => [l.plu, l.enviado, l.recibido, l.revisado]), [[100, 8, 8, false], [200, 3, 3, false]]);
  assert.strictEqual(rep.armarEncargo({ 1: { ultima: '2026-12-10 10:00:00', cant: -2 } }), null);   // solo netos <= 0 → nada
  assert.strictEqual(d.lineas[0].nombre, 'Arroz');
  assert.strictEqual(rep.armarEncargo({}), null);
});

test('abrir: un solo abierto por sucursal (409); sin líneas → 400; no muta el store', () => {
  const disp = { lineas: [linea(100, 8)], hasta: '2026-12-09 10:00:00' };
  const s0 = { seq: 0, encargos: [] };
  const { store, encargo } = rep.abrir(s0, { suc: 'riv', idSucursal: 5, desde: '2026-12-08 10:00:00', disponible: disp, usuario: 'ana' });
  assert.deepStrictEqual(s0, { seq: 0, encargos: [] });
  assert.strictEqual(encargo.id, 1); assert.strictEqual(store.seq, 1); assert.strictEqual(encargo.estado, 'abierto');
  assert.throws(() => rep.abrir(store, { suc: 'riv', desde: 'x', disponible: disp }), e => e.status === 409);
  assert.throws(() => rep.abrir(s0, { suc: 'riv', desde: 'x', disponible: null }), e => e.status === 400);
});

test('tildar confirma; corregir fija recibido; plu ajeno 404; encargo cerrado 409', () => {
  const e = enc([linea(100, 8), linea(200, 3)]);
  const t = rep.tildar(e, 100);
  assert.deepStrictEqual([t.linea.recibido, t.linea.revisado, t.linea.origen], [8, true, 'tilde']);
  const c = rep.corregir(t.encargo, 200, 2);
  assert.deepStrictEqual(rep.resumen(c.encargo), { total: 2, revisadas: 2, difs: 1 });
  assert.strictEqual(e.lineas[0].revisado, false);   // no muta
  assert.throws(() => rep.tildar(e, 999), x => x.status === 404);
  assert.throws(() => rep.tildar({ ...e, estado: 'cerrado' }, 100), x => x.status === 409);
});

test('escanear: acumula, autotilda al completar, avisa sobra y noVenia', () => {
  let e = enc([linea(100, 2)]);
  let r = rep.escanear(e, { plu: 100, cant: 1 });
  assert.deepStrictEqual([r.linea.recibido, r.linea.revisado, r.aviso], [1, false, null]);
  r = rep.escanear(r.encargo, { plu: 100, cant: 1 });
  assert.deepStrictEqual([r.linea.recibido, r.linea.revisado, r.aviso], [2, true, 'completo']);
  r = rep.escanear(r.encargo, { plu: 100, cant: 1 });
  assert.strictEqual(r.aviso, 'sobra');
  r = rep.escanear(r.encargo, { plu: 555, nombre: 'Yerba', cant: 0.25 });
  assert.deepStrictEqual([r.linea.enviado, r.linea.recibido, r.aviso, r.encargo.lineas.length], [0, 0.25, 'noVenia', 2]);
});

test('cerrar: bloqueado con pendientes (400 {pendientes}); guarda usuario/hora; cerrado 409', () => {
  const e = enc([linea(100, 2, { revisado: true }), linea(200, 1)]);
  assert.throws(() => rep.cerrar(e), x => x.status === 400 && x.extra.pendientes === 1);
  const ok = rep.cerrar(rep.tildar(e, 200).encargo, { usuario: 'ana', ts: '2026-12-09T11:00:00' });
  assert.deepStrictEqual([ok.estado, ok.cerradoPor, ok.cerradoAt], ['cerrado', 'ana', '2026-12-09T11:00:00']);
  assert.throws(() => rep.cerrar(ok), x => x.status === 409);
});

// ── Permisos (router con dobles; sin Siga ni servidor) ─────────────────────────
function montar({ idSucursal = 5, esAdmin = false, central = false, cot = {}, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reparto-')),
  resolver = async () => null, desdes = [] } = {}) {
  const router = require('../routes/rutas_reparto')({
    DATA_DIR: dir, DISTRIB_CONFIG_PATH: 'DIST',
    leerJSON: () => ({ sucursales: { riv: { idSucursal: 5, idCliente: 979 }, urq: { idSucursal: 2, idCliente: 618 }, sucu11: { idSucursal: 11, idCliente: null } } }),
    idSucursalDe: () => idSucursal,
    tienePermiso: (u, ref) => !!u && ref === 'reparto-central' && (u.esAdmin || central),
    siga: {
      ultimoRecSuc: async () => ({ riv: '2026-12-08 10:00:00', urq: '2026-12-08 10:00:00' }),
      cotizadoDesde: async d => { desdes.push(d); return Object.fromEntries(Object.keys(d).map(k => [k, typeof cot === 'function' ? cot(d[k]) : cot])); },
      productosPorPlu: async plus => new Map(plus.map(p => [p, 'P' + p])),
      resolverCodigo: resolver,
    },
  });
  const llamar = async (metodo, ruta, { body = {}, query = {} } = {}) => {
    const capa = router.stack.find(l => l.route && l.route.methods[metodo] && l.match(ruta));
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; },
      send(b) { this.body = b; return this; }, redirect(u) { this.redir = u; return this; } };
    await capa.route.stack[0].handle({ method: metodo.toUpperCase(), originalUrl: ruta, body, query,
      session: { user: { id: 1, usuario: 'ana', esAdmin } } }, res, () => {});
    return res;
  };
  return { llamar, dir, limpiar: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const COT = { 100: { primera: '2026-12-08 12:00:00', ultima: '2026-12-08 12:00:00', cant: 4 } };

test('sucursal: suc ajeno → 403; usuario sin sucursal de reparto → 403; admin elige', async (t) => {
  const m = montar({ cot: COT }); t.after(m.limpiar);
  assert.strictEqual((await m.llamar('get', '/api/reparto/encargo', { query: { suc: 'urq' } })).code, 403);
  const r = await m.llamar('get', '/api/reparto/encargo');
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.body.suc, 'riv');
  assert.strictEqual(r.body.disponible.lineas.length, 1);
  assert.strictEqual(r.body.sucursales, undefined);
  const c = montar({ idSucursal: 1 }); t.after(c.limpiar);
  assert.strictEqual((await c.llamar('get', '/api/reparto/encargo')).code, 403);
  const a = montar({ idSucursal: 1, esAdmin: true, cot: COT }); t.after(a.limpiar);
  const ra = await a.llamar('get', '/api/reparto/encargo', { query: { suc: 'urq' } });
  assert.strictEqual(ra.body.suc, 'urq');
  assert.ok(Array.isArray(ra.body.sucursales));
});

test('abrir + abrir → 409; cerrar con pendientes → 400; sin idCliente → 400', async (t) => {
  const m = montar({ cot: COT }); t.after(m.limpiar);
  const ab = await m.llamar('post', '/api/reparto/encargo/abrir', { body: {} });
  assert.strictEqual(ab.code, 200);
  assert.strictEqual((await m.llamar('post', '/api/reparto/encargo/abrir', { body: {} })).code, 409);
  const ce = await m.llamar('post', '/api/reparto/encargo/cerrar', { body: { id: ab.body.encargo.id } });
  assert.deepStrictEqual([ce.code, ce.body.pendientes], [400, 1]);
  await m.llamar('post', '/api/reparto/encargo/linea', { body: { id: 1, plu: 100, accion: 'tildar' } });
  assert.strictEqual((await m.llamar('post', '/api/reparto/encargo/cerrar', { body: { id: 1 } })).body.encargo.estado, 'cerrado');
  const a = montar({ idSucursal: 1, esAdmin: true, cot: COT }); t.after(a.limpiar);
  assert.strictEqual((await a.llamar('post', '/api/reparto/encargo/abrir', { body: { suc: 'sucu11' } })).code, 400);
});

test('control de envíos sin reparto-central → 403; /reparto: sucursal → recepción, central → envíos', async (t) => {
  const m = montar(); t.after(m.limpiar);
  assert.strictEqual((await m.llamar('get', '/reparto/envios')).code, 403);
  assert.strictEqual((await m.llamar('get', '/reparto')).redir, '/reparto/recepcion');
  const c = montar({ central: true }); t.after(c.limpiar);
  assert.strictEqual((await c.llamar('get', '/reparto')).redir, '/reparto/envios');
});

// ── Rutas: escaneo, encargo ajeno, hayNuevas, segundo encargo ─────────────────
const PROD = { plu: 100, nombre: 'P100', cant: 4, balanza: true };

test('escanear por ruta: desconocido → 404 {desconocido}; completo; cerrado → 409; código inválido → 400', async (t) => {
  let prod = null;
  const m = montar({ cot: COT, resolver: async () => prod }); t.after(m.limpiar);
  const id = (await m.llamar('post', '/api/reparto/encargo/abrir', { body: {} })).body.encargo.id;
  const d = await m.llamar('post', '/api/reparto/encargo/escanear', { body: { id, codigo: '7790001' } });
  assert.deepStrictEqual([d.code, d.body.desconocido], [404, true]);
  assert.strictEqual((await m.llamar('post', '/api/reparto/encargo/escanear', { body: { id, codigo: 'a b' } })).code, 400);
  prod = PROD;
  const ok = await m.llamar('post', '/api/reparto/encargo/escanear', { body: { id, codigo: '7790001' } });
  assert.deepStrictEqual([ok.code, ok.body.aviso, ok.body.linea.revisado, ok.body.resumen.revisadas], [200, 'completo', true, 1]);
  // Barras o PLU: primero pide cantidad (no registra), después registra con la cantidad tipeada.
  prod = { plu: 555, nombre: 'Yerba', cant: 1, balanza: false };
  const pide = await m.llamar('post', '/api/reparto/encargo/escanear', { body: { id, codigo: '7790002' } });
  assert.deepStrictEqual([pide.body.pedirCantidad, pide.body.plu, pide.body.sugerida, pide.body.linea], [true, 555, 1, undefined]);
  assert.strictEqual((await m.llamar('post', '/api/reparto/encargo/escanear', { body: { id, codigo: '7790002', cant: 0 } })).code, 400);
  const nv = await m.llamar('post', '/api/reparto/encargo/escanear', { body: { id, codigo: '7790002', cant: 3 } });
  assert.deepStrictEqual([nv.body.aviso, nv.body.linea.enviado, nv.body.linea.recibido, nv.body.resumen.total], ['noVenia', 0, 3, 2]);
  assert.strictEqual((await m.llamar('post', '/api/reparto/encargo/cerrar', { body: { id } })).code, 200);
  assert.strictEqual((await m.llamar('post', '/api/reparto/encargo/escanear', { body: { id, codigo: '7790001' } })).code, 409);
  assert.strictEqual((await m.llamar('post', '/api/reparto/encargo/linea', { body: { id, plu: 100, accion: 'tildar' } })).code, 409);
});

test('encargo de otra sucursal: linea/escanear/cerrar → 403; id inexistente → 404', async (t) => {
  const riv = montar({ cot: COT, resolver: async () => PROD }); t.after(riv.limpiar);
  const id = (await riv.llamar('post', '/api/reparto/encargo/abrir', { body: {} })).body.encargo.id;
  const urq = montar({ idSucursal: 2, dir: riv.dir, resolver: async () => PROD });
  assert.strictEqual((await urq.llamar('post', '/api/reparto/encargo/linea', { body: { id, plu: 100, accion: 'tildar' } })).code, 403);
  assert.strictEqual((await urq.llamar('post', '/api/reparto/encargo/escanear', { body: { id, codigo: '7790001' } })).code, 403);
  assert.strictEqual((await urq.llamar('post', '/api/reparto/encargo/cerrar', { body: { id } })).code, 403);
  assert.strictEqual((await urq.llamar('post', '/api/reparto/encargo/linea', { body: { id: 99, plu: 100, accion: 'tildar' } })).code, 404);
});

test('GET encargo con abierto: hayNuevas según cotizado posterior a hasta; disponible null', async (t) => {
  let nuevas = {};
  const m = montar({ cot: desde => (desde === COT[100].ultima ? nuevas : COT) }); t.after(m.limpiar);
  await m.llamar('post', '/api/reparto/encargo/abrir', { body: {} });
  let g = await m.llamar('get', '/api/reparto/encargo');
  assert.deepStrictEqual([g.body.hayNuevas, g.body.disponible, g.body.encargo.estado], [false, null, 'abierto']);
  nuevas = { 200: { primera: '2026-12-09 08:00:00', ultima: '2026-12-09 08:00:00', cant: 2 } };
  g = await m.llamar('get', '/api/reparto/encargo');
  assert.strictEqual(g.body.hayNuevas, true);
});

test('segundo encargo arranca desde hasta del primero (no repite líneas)', async (t) => {
  const desdes = [];
  const segunda = { 200: { primera: '2026-12-09 08:00:00', ultima: '2026-12-09 08:30:00', cant: 2 } };
  const m = montar({ desdes, cot: desde => (desde === '2026-12-08 10:00:00' ? COT : segunda) }); t.after(m.limpiar);
  const e1 = (await m.llamar('post', '/api/reparto/encargo/abrir', { body: {} })).body.encargo;
  await m.llamar('post', '/api/reparto/encargo/linea', { body: { id: e1.id, plu: 100, accion: 'tildar' } });
  await m.llamar('post', '/api/reparto/encargo/cerrar', { body: { id: e1.id } });
  desdes.length = 0;
  const e2 = (await m.llamar('post', '/api/reparto/encargo/abrir', { body: {} })).body.encargo;
  assert.deepStrictEqual(desdes, [{ riv: '2026-12-08 12:00:00' }]);
  assert.deepStrictEqual([e2.id, e2.desde, e2.hasta, e2.lineas.map(l => l.plu)], [2, '2026-12-08 12:00:00', '2026-12-09 08:30:00', [200]]);
});

test('admin sin sucursal propia ni suc: GET encargo debería devolver la lista de sucursales', async (t) => {
  const a = montar({ idSucursal: 1, esAdmin: true, cot: COT }); t.after(a.limpiar);
  const r = await a.llamar('get', '/api/reparto/encargo');
  assert.strictEqual(r.code, 200);
  assert.ok(Array.isArray(r.body.sucursales));
});

// ── E3: corte único, limpieza de la flag, devolver / exportar / procesar, CSV ──
const prep = require('../lib/preparados');
const { generarRecSuc, csvDiferencias } = require('../lib/reparto_recsuc');

test('corteProcesado: sin encargos = REC-SUC; con procesado = hasta del último procesado; ninguno procesado = desde del primero', () => {
  const E = [
    { id: 1, suc: 'riv', estado: 'procesado', desde: '2026-12-01 00:00:00', hasta: '2026-12-05 10:00:00' },
    { id: 4, suc: 'riv', estado: 'procesado', desde: '2026-12-05 10:00:00', hasta: '2026-12-06 10:00:00' },
    { id: 5, suc: 'riv', estado: 'cerrado', desde: '2026-12-06 10:00:00', hasta: '2026-12-07 10:00:00' },
    { id: 7, suc: 'urq', estado: 'cerrado', desde: '2026-12-03 08:00:00', hasta: '2026-12-04 08:00:00' },
    { id: 3, suc: 'urq', estado: 'abierto', desde: '2026-12-02T08:00:00', hasta: '2026-12-03 08:00:00' },
  ];
  const rec = { riv: '2026-12-08 00:00:00', urq: '2026-12-09 00:00:00', ram: '2026-12-01 00:00:00' };
  assert.deepStrictEqual(rep.corteProcesado(E, rec),
    { riv: '2026-12-06 10:00:00', urq: '2026-12-02 08:00:00', ram: '2026-12-01 00:00:00' });
  assert.deepStrictEqual(rec.riv, '2026-12-08 00:00:00');   // no muta
  assert.deepStrictEqual(rep.corteProcesado([], rec), rec);
  assert.deepStrictEqual(rep.corteProcesado(E), { riv: '2026-12-06 10:00:00', urq: '2026-12-02 08:00:00' });
});

test('flag Preparado: sigue vigente con encargo cerrado y se limpia al procesar con hasta == cotizadoAt', () => {
  const ev = [{ suc: 'riv', plu: 7, cant: 1, cotizadoAt: '2026-12-05T10:00:00' }];
  const enc1 = { id: 1, suc: 'riv', estado: 'cerrado', desde: '2026-12-04 09:00:00', hasta: '2026-12-05 10:00:00' };
  const rec = { riv: '2026-12-06 00:00:00' };   // REC-SUC posterior: con encargos se ignora
  assert.ok(prep.totales(ev, rep.corteProcesado([enc1], rec)).riv, 'cerrado no limpia');
  const corte = rep.corteProcesado([{ ...enc1, estado: 'procesado' }], rec);
  assert.strictEqual(prep.totales(ev, corte).riv, undefined, 'hasta == cotizadoAt limpia (>=)');
  assert.ok(prep.totales(ev, { riv: '2026-12-05 09:59:59' }).riv, 'corte anterior no limpia');
  assert.strictEqual(prep.totales(ev, { riv: '2026-12-06 00:00:00' }).riv, undefined, 'sin encargos el REC-SUC limpia');
});

const L3 = [linea(1, 2, { nombre: 'Yerba; "x"', recibido: 1.5 }), linea(2, 1, { nombre: 'B' }), linea(3, 1, { nombre: 'C', recibido: 0 }),
  linea(4, 0, { nombre: 'Nuevo', recibido: 0.25 })];
const cerradoE3 = { id: 2, suc: 'riv', estado: 'cerrado', cerradoPor: 'ana', cerradoAt: '2026-12-07T18:00:00', lineas: L3 };

test('devolver: motivo 3-300 (400), solo cerrado (409), otro abierto (409); historial y anula export', () => {
  assert.throws(() => rep.devolver([], cerradoE3, { motivo: '  ab ' }), e => e.status === 400);
  assert.throws(() => rep.devolver([], cerradoE3, { motivo: 'x'.repeat(301) }), e => e.status === 400);
  assert.throws(() => rep.devolver([], cerradoE3, {}), e => e.status === 400);
  assert.throws(() => rep.devolver([], { ...cerradoE3, estado: 'procesado' }, { motivo: 'abc' }), e => e.status === 409);
  assert.throws(() => rep.devolver([{ id: 9, suc: 'riv', estado: 'abierto' }], cerradoE3, { motivo: 'abc' }), e => e.status === 409);
  const d = rep.devolver([], { ...cerradoE3, exportadoAt: 'X', exportadoPor: 'luis' }, { motivo: ' Falta yerba ', usuario: 'luis', ts: 'T1' });
  assert.deepStrictEqual([d.estado, d.cerradoPor, d.cerradoAt, d.exportadoAt, d.exportadoPor], ['abierto', null, null, null, null]);
  assert.deepStrictEqual(d.devoluciones, [{ por: 'luis', at: 'T1', motivo: 'Falta yerba', cerradoPor: 'ana', cerradoAt: '2026-12-07T18:00:00' }]);
  assert.deepStrictEqual(d.lineas, L3);   // conserva renglones (sin ajustes de Central)
  assert.strictEqual(cerradoE3.estado, 'cerrado');   // no muta
  const d2 = rep.devolver([], { ...d, estado: 'cerrado', cerradoPor: 'ana', cerradoAt: 'T2' }, { motivo: 'otra vez' });
  assert.deepStrictEqual(d2.devoluciones.map(x => x.motivo), ['Falta yerba', 'otra vez']);
});

test('procesar: 409 sin exportar, no cerrado, doble, anterior pendiente; marcarExportado solo cerrado/procesado', () => {
  assert.throws(() => rep.procesar([], cerradoE3), e => e.status === 409 && /REC-SUC/.test(e.message));
  assert.throws(() => rep.procesar([], { ...cerradoE3, estado: 'abierto', exportadoAt: 'x' }), e => e.status === 409);
  assert.throws(() => rep.marcarExportado({ ...cerradoE3, estado: 'abierto' }), e => e.status === 409);
  const x = rep.marcarExportado(cerradoE3, { usuario: 'luis', ts: 'T3' });
  assert.deepStrictEqual([x.exportadoPor, x.exportadoAt], ['luis', 'T3']);
  assert.throws(() => rep.procesar([{ id: 1, suc: 'riv', estado: 'cerrado' }], x), e => e.status === 409 && /encargo 1/.test(e.message));
  assert.throws(() => rep.procesar([{ id: 1, suc: 'riv', estado: 'abierto' }], x), e => e.status === 409);
  // anterior procesado, posterior abierto u otra sucursal: no bloquean
  const ok = rep.procesar([{ id: 1, suc: 'riv', estado: 'procesado' }, { id: 3, suc: 'riv', estado: 'abierto' }, { id: 1, suc: 'urq', estado: 'cerrado' }], x,
    { usuario: 'luis', ts: 'T4' });
  assert.deepStrictEqual([ok.estado, ok.procesadoPor, ok.procesadoAt], ['procesado', 'luis', 'T4']);
  assert.throws(() => rep.procesar([], ok), e => e.status === 409 && /ya está procesado/.test(e.message));
  assert.strictEqual(rep.marcarExportado(ok, { ts: 'T5' }).exportadoAt, 'T5');   // procesado se puede re-exportar
});

test('diferencias / conDif / antiguedadHs', () => {
  assert.deepStrictEqual(rep.diferencias(cerradoE3).map(l => [l.plu, l.dif]), [[1, -0.5], [3, -1], [4, 0.25]]);
  assert.strictEqual(rep.conDif(linea(9, 0.3, { recibido: 0.1 })).dif, -0.2);   // redondeo a 3 decimales
  assert.strictEqual(rep.antiguedadHs(cerradoE3, new Date('2026-12-08T06:30:00').getTime()), 12);
  assert.strictEqual(rep.antiguedadHs({ ...cerradoE3, cerradoAt: '2026-12-07 18:00:00' }, new Date('2026-12-07T18:59:00').getTime()), 0);
  assert.strictEqual(rep.antiguedadHs({ ...cerradoE3, estado: 'abierto' }), null);
  assert.strictEqual(rep.antiguedadHs({ ...cerradoE3, cerradoAt: null }), null);
});

test('REC-SUC = "Importar Stock.csv" de Siga: IdSucursal;PLU;Nombre;Cant;1;PLU, Latin-1, sin encabezado; diferencias escapa ; y "', () => {
  const g = generarRecSuc({ ...cerradoE3, idSucursal: 5, lineas: [...L3, linea(5, 1, { nombre: 'Dulce Doña ’x’', recibido: 1 })] });
  assert.deepStrictEqual([g.nombre, g.mime], ['Importar Stock.csv', 'text/csv;charset=windows-1252']);
  assert.strictEqual(g.contenido, '5;1;Yerba  "x";1.5;1;1\r\n5;2;B;1;1;2\r\n5;4;Nuevo;0.25;1;4\r\n5;5;Dulce Doña ?x?;1;1;5\r\n');
  const bytes = Buffer.from(g.base64, 'base64');
  assert.strictEqual(bytes.toString('latin1'), g.contenido);
  assert.ok(bytes.includes(0xF1));   // ñ en Latin-1, un solo byte
  assert.strictEqual(csvDiferencias(cerradoE3),
    '﻿PLU;Producto;Enviado;Recibido;Final;Diferencia\r\n1;"Yerba; ""x""";2;1.5;1.5;-0.5\r\n3;C;1;0;0;-1\r\n4;Nuevo;0;0.25;0.25;0.25\r\n');
  const vacio = { ...cerradoE3, lineas: [linea(1, 2, { recibido: 0 })] };
  assert.strictEqual(generarRecSuc(vacio).contenido, '');
  assert.strictEqual(csvDiferencias({ ...cerradoE3, lineas: [linea(1, 2)] }), '﻿PLU;Producto;Enviado;Recibido;Final;Diferencia\r\n');
  assert.ok(csvDiferencias({ ...cerradoE3, lineas: [linea(1, 2, { nombre: 'a\nb', recibido: 1 })] }).includes('"a\nb"'));
});

// ── E3: DEV-COTIZACION emparejadas con faltantes (emparejarAjustes) ─────────────
const lr = (plu, enviado, recibido) => linea(plu, enviado, { recibido, revisado: true });
const ENC_AJ = [
  { id: 1, suc: 'riv', estado: 'procesado', cerradoAt: '2026-12-01T10:00:00', lineas: [lr(7, 5, 3), lr(8, 2, 4)] },  // faltante 2 de 7; sobrante de 8
  { id: 2, suc: 'riv', estado: 'cerrado', cerradoAt: '2026-12-03T10:00:00', lineas: [lr(7, 4, 2)] },                 // faltante 2 de 7
  { id: 3, suc: 'riv', estado: 'abierto', cerradoAt: null, lineas: [lr(7, 9, 7)] },                                   // abierto
  { id: 4, suc: 'urq', estado: 'cerrado', cerradoAt: '2026-12-01T10:00:00', lineas: [lr(7, 5, 3)] },
];
const dev = (comprobante, plu, cant, fecha, suc = 'riv') => ({ suc, plu, cant, comprobante, fecha });

test('emparejarAjustes: la DEV más vieja va al encargo cerrado más viejo; la siguiente al próximo; sin faltante libre no empareja', () => {
  const r = rep.emparejarAjustes(ENC_AJ, [
    dev('X-1-B', 7, -2, '2026-12-04 09:00:00.100'),   // llega primero en la lista pero es la segunda en fecha
    dev('X-1-A', 7, -2, '2026-12-02 09:00:00.000'),
    dev('X-1-C', 7, -2, '2026-12-05 09:00:00'),       // ya no quedan faltantes de 7 en riv
  ]);
  assert.deepStrictEqual(r.encargos[0].ajustes, [{ plu: 7, cant: 2, comprobante: 'X-1-A', fecha: '2026-12-02 09:00:00.000' }]);
  assert.deepStrictEqual(r.encargos[1].ajustes, [{ plu: 7, cant: 2, comprobante: 'X-1-B', fecha: '2026-12-04 09:00:00.100' }]);
  assert.deepStrictEqual([...r.usados].sort(), ['X-1-A|7', 'X-1-B|7']);
});

test('emparejarAjustes: sobrante, cantidad distinta, DEV anterior al cerradoAt y encargo abierto no emparejan', () => {
  const r = rep.emparejarAjustes(ENC_AJ, [
    dev('S', 8, 2, '2026-12-02 09:00:00'),             // positiva (sobrante)
    dev('S2', 8, -2, '2026-12-02 09:00:00'),           // 8 tiene sobrante, no faltante
    dev('Q', 7, -3, '2026-12-02 09:00:00'),            // faltante es 2, no 3
    dev('V', 7, -2, '2026-11-30 09:00:00', 'urq'),     // anterior al cerradoAt de urq
    dev('O', 7, -2, '2026-11-30 09:00:00'),            // anterior a todos los cerrados de riv; el abierto no cuenta
  ]);
  assert.strictEqual(r.encargos, ENC_AJ);   // sin cambios: mismo array
  assert.strictEqual(r.usados.size, 0);
  assert.ok(r.encargos.every(e => e.ajustes === undefined));
});

test('emparejarAjustes: no muta; estable al repetir (misma referencia, sin duplicar); un ajuste por plu y encargo', () => {
  const copia = JSON.parse(JSON.stringify(ENC_AJ));
  const r = rep.emparejarAjustes(ENC_AJ, [dev('X-1-A', 7, -2, '2026-12-02 09:00:00')]);
  assert.deepStrictEqual(ENC_AJ, copia);
  assert.notStrictEqual(r.encargos, ENC_AJ);
  const r2 = rep.emparejarAjustes(r.encargos, [dev('X-1-A', 7, -2, '2026-12-02 09:00:00')]);
  assert.strictEqual(r2.encargos, r.encargos);
  assert.ok(r2.usados.has('X-1-A|7'));
  assert.strictEqual(r2.encargos[0].ajustes.length, 1);
  // otra DEV del mismo plu posterior solo puede ir al encargo 2 (el 1 ya tiene ajuste de 7)
  const r3 = rep.emparejarAjustes(r.encargos, [dev('X-1-D', 7, -2, '2026-12-02 12:00:00')]);
  assert.strictEqual(r3.encargos, r.encargos);   // 2 cerró el 03: la DEV del 02 no le sirve
  assert.strictEqual(rep.emparejarAjustes(ENC_AJ, []).encargos, ENC_AJ);
});

test('ajustar (Central): fija final del renglón, solo cerrado, anula export; final = recibido borra; REC-SUC y diferencias usan final', () => {
  const e = { ...cerradoE3, idSucursal: 5, exportadoAt: '2026-12-08T10:00:00', exportadoPor: 'luis' };
  assert.throws(() => rep.ajustar({ ...e, estado: 'abierto' }, 1, 2), x => x.status === 409);
  assert.throws(() => rep.ajustar(e, 99, 2), x => x.status === 404);
  const { encargo, linea } = rep.ajustar(e, 1, 2, { usuario: 'luis', ts: '2026-12-09T10:00:00' });
  assert.deepStrictEqual([linea.final, linea.recibido, linea.ajustadoPor, encargo.exportadoAt], [2, 1.5, 'luis', null]);
  assert.strictEqual(e.lineas[0].final, undefined);   // no muta
  assert.deepStrictEqual(rep.conDif(linea), { ...linea, dif: 0, difSuc: -0.5 });
  assert.deepStrictEqual(rep.diferencias(encargo).map(l => [l.plu, l.dif, l.difSuc]), [[1, 0, -0.5], [3, -1, -1], [4, 0.25, 0.25]]);
  assert.strictEqual(rep.resumen(encargo).difs, 2);
  assert.ok(generarRecSuc(encargo).contenido.startsWith('5;1;Yerba  "x";2;1;1\r\n'));
  assert.ok(csvDiferencias(encargo).includes('1;"Yerba; ""x""";2;1.5;2;0\r\n'));
  assert.strictEqual(rep.ajustar(encargo, 1, 1.5).linea.final, undefined);   // vuelve a lo recibido
  const dev = rep.devolver([], encargo, { motivo: 'recontar' });   // devolver descarta los ajustes
  assert.strictEqual(dev.lineas[0].final, undefined);
});
