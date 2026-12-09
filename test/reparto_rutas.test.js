'use strict';
// Control de repartos E3: rutas /api/reparto/envios* y /reparto/envios (permisos, 400/404/409, orden
// exportar → procesar, CSV), cortePorSuc en apertura y filtro COTIZACION de reparto_siga. Sin Siga ni servidor.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const rep = require('../lib/reparto');

const CFG = { sucursales: { riv: { idSucursal: 5, idCliente: 979 }, urq: { idSucursal: 2, idCliente: 618 } } };
const lin = (plu, enviado, recibido, nombre = 'P' + plu) => ({ plu, nombre, enviado, recibido, escaneado: 0, revisado: true, origen: 'tilde' });
const enc = (id, suc, estado, extra = {}) => ({ id, suc, idSucursal: suc === 'riv' ? 5 : 2, estado, desde: '2026-12-01 00:00:00',
  hasta: `2026-12-0${id} 10:00:00`, creadoPor: 'ana', cerradoPor: estado === 'abierto' ? null : 'ana',
  cerradoAt: estado === 'abierto' ? null : `2026-12-0${id}T18:00:00`, lineas: [lin(1, 2, 1.5, 'Yerba; "x"'), lin(2, 1, 1)], ...extra });

function montar({ central = true, encargos = [], recSuc = {}, desdes = [], idSucursal = 1, cot = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reparto-e3-'));
  const ruta = path.join(dir, 'recepciones.json');
  fs.writeFileSync(ruta, JSON.stringify({ seq: encargos.length, encargos }));
  const router = require('../routes/rutas_reparto')({
    DATA_DIR: dir, DISTRIB_CONFIG_PATH: 'DIST', leerJSON: () => CFG, idSucursalDe: () => idSucursal,
    tienePermiso: (u, ref) => !!u && ref === 'reparto-central' && central,
    sucursalesSiga: async () => [{ id: 5, nombre: 'Rivadavia' }, { id: 2, nombre: 'Urquiza' }],
    siga: {
      ultimoRecSuc: async () => recSuc,
      cotizadoDesde: async d => { desdes.push(d); return cot ? cot(d) : {}; },
      productosPorPlu: async plus => new Map(plus.map(p => [p, 'P' + p])),
    },
  });
  const llamar = async (metodo, url, { body = {}, query = {} } = {}) => {
    const capa = router.stack.find(l => l.route && l.route.methods[metodo] && l.match(url));
    assert.ok(capa, `sin ruta ${metodo} ${url}`);
    const res = { code: 200, h: {}, siguio: false, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; },
      send(b) { this.body = b; return this; }, attachment(n) { this.h.attachment = n; return this; }, type(t) { this.h.type = t; return this; } };
    await capa.route.stack[0].handle({ method: metodo.toUpperCase(), originalUrl: url, params: capa.params, body, query,
      session: { user: { id: 1, usuario: 'luis', esAdmin: false } } }, res, () => { res.siguio = true; });
    return res;
  };
  const leer = () => rep.leer(ruta);
  return { llamar, leer, limpiar: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('sin reparto-central: los 6 endpoints y la página → 403', async (t) => {
  const m = montar({ central: false, encargos: [enc(1, 'riv', 'cerrado')] }); t.after(m.limpiar);
  for (const [met, url, body] of [['get', '/api/reparto/envios'], ['get', '/api/reparto/envios/1'], ['get', '/api/reparto/envios/1/diferencias.csv'],
    ['post', '/api/reparto/envios/devolver', { id: 1, motivo: 'abc' }], ['post', '/api/reparto/envios/exportar-recsuc', { id: 1 }],
    ['post', '/api/reparto/envios/procesar', { id: 1 }], ['get', '/reparto/envios']]) {
    const r = await m.llamar(met, url, { body });
    assert.strictEqual(r.code, 403, `${met} ${url}`);
  }
  assert.strictEqual(m.leer().encargos[0].estado, 'cerrado');   // nada se escribió
  const c = montar(); t.after(c.limpiar);
  const p = await c.llamar('get', '/reparto/envios');
  assert.deepStrictEqual([p.code, p.siguio], [200, true]);
});

test('GET envios: contrato de la lista, conteos, orden cerrados más viejos primero, filtros y validación', async (t) => {
  const viejo = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 19);
  const m = montar({ encargos: [enc(1, 'riv', 'procesado', { procesadoAt: viejo }), enc(2, 'riv', 'cerrado', { cerradoAt: '2026-12-07T18:00:00' }),
    enc(3, 'urq', 'cerrado', { cerradoAt: '2026-12-06T18:00:00', devoluciones: [{ motivo: 'm' }] }), enc(4, 'urq', 'abierto'),
    enc(5, 'riv', 'procesado', { procesadoAt: new Date().toISOString().slice(0, 19) })] });
  t.after(m.limpiar);
  const r = await m.llamar('get', '/api/reparto/envios');
  assert.strictEqual(r.code, 200);
  assert.deepStrictEqual(r.body.conteos, { abierto: 1, cerrado: 2, procesado: 1 });   // procesado de hace 60 d fuera (dias=30)
  assert.deepStrictEqual(r.body.encargos.map(e => e.id), [3, 2, 4, 5]);
  const e3 = r.body.encargos[0];
  for (const k of ['id', 'suc', 'nombre', 'estado', 'desde', 'hasta', 'creadoPor', 'cerradoPor', 'cerradoAt', 'antiguedadHs', 'resumen', 'devoluciones', 'exportadoAt', 'procesadoAt'])
    assert.ok(k in e3, `falta ${k}`);
  assert.deepStrictEqual([e3.nombre, e3.devoluciones.length, e3.resumen], ['Urquiza', 1, { total: 2, revisadas: 2, difs: 1 }]);
  assert.ok(Number.isInteger(e3.antiguedadHs));
  assert.strictEqual(r.body.encargos.find(e => e.id === 4).antiguedadHs, null);
  assert.deepStrictEqual(r.body.encargos.find(e => e.id === 2).devoluciones, []);
  const f = await m.llamar('get', '/api/reparto/envios', { query: { estado: 'cerrado', suc: 'riv' } });
  assert.deepStrictEqual([f.body.encargos.map(e => e.id), f.body.conteos], [[2], { abierto: 0, cerrado: 1, procesado: 1 }]);
  const d = await m.llamar('get', '/api/reparto/envios', { query: { dias: '90', estado: 'procesado' } });
  assert.deepStrictEqual(d.body.encargos.map(e => e.id), [5, 1]);
  for (const query of [{ estado: 'raro' }, { suc: 'zzz' }, { dias: '0' }, { dias: '366' }, { dias: '1.5' }, { dias: 'x' }])
    assert.strictEqual((await m.llamar('get', '/api/reparto/envios', { query })).code, 400, JSON.stringify(query));
});

test('GET envios/:id: renglones con dif; 404 inexistente; 400 id inválido', async (t) => {
  const m = montar({ encargos: [enc(1, 'riv', 'cerrado')] }); t.after(m.limpiar);
  const r = await m.llamar('get', '/api/reparto/envios/1');
  assert.deepStrictEqual([r.code, r.body.nombre, r.body.encargo.lineas.map(l => l.dif), r.body.resumen.difs, r.body.devoluciones],
    [200, 'Rivadavia', [-0.5, 0], 1, []]);
  assert.strictEqual((await m.llamar('get', '/api/reparto/envios/99')).code, 404);
  assert.strictEqual((await m.llamar('get', '/api/reparto/envios/abc')).code, 400);
});

test('diferencias.csv: attachment, text/csv, solo diferencias; sin efectos; 404', async (t) => {
  const m = montar({ encargos: [enc(1, 'riv', 'cerrado')] }); t.after(m.limpiar);
  const antes = JSON.stringify(m.leer());
  const r = await m.llamar('get', '/api/reparto/envios/1/diferencias.csv');
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.h.attachment, 'diferencias_riv_1.csv');
  assert.match(r.h.type, /^text\/csv/);
  assert.strictEqual(r.body, '﻿PLU;Producto;Enviado;Recibido;Final;Diferencia\r\n1;"Yerba; ""x""";2;1.5;1.5;-0.5\r\n');
  assert.strictEqual(JSON.stringify(m.leer()), antes);
  assert.strictEqual((await m.llamar('get', '/api/reparto/envios/9/diferencias.csv')).code, 404);
});

test('devolver: 400 motivo, historial con quién, borra export; 409 si no cerrado o si hay abierto', async (t) => {
  const m = montar({ encargos: [enc(1, 'riv', 'cerrado', { exportadoAt: '2026-12-01T19:00:00', exportadoPor: 'luis' }), enc(2, 'urq', 'cerrado'), enc(3, 'urq', 'abierto')] });
  t.after(m.limpiar);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/devolver', { body: { id: 1, motivo: 'xx' } })).code, 400);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/devolver', { body: { id: 2, motivo: 'Falta yerba' } })).code, 409);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/devolver', { body: { id: 3, motivo: 'Falta yerba' } })).code, 409);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/devolver', { body: { id: 7, motivo: 'Falta yerba' } })).code, 404);
  const r = await m.llamar('post', '/api/reparto/envios/devolver', { body: { id: 1, motivo: 'Falta yerba' } });
  assert.strictEqual(r.code, 200);
  const g = m.leer().encargos[0];
  assert.deepStrictEqual([g.estado, g.cerradoAt, g.exportadoAt, g.exportadoPor], ['abierto', null, null, null]);
  assert.deepStrictEqual([g.devoluciones[0].por, g.devoluciones[0].motivo, g.devoluciones[0].cerradoPor], ['luis', 'Falta yerba', 'ana']);
  assert.deepStrictEqual(r.body.encargo, g);
});

test('exportar → procesar: sin exportar 409; anterior pendiente 409; en orden ok; doble 409; quién y cuándo', async (t) => {
  const m = montar({ encargos: [enc(1, 'riv', 'cerrado'), enc(2, 'riv', 'cerrado'), enc(3, 'riv', 'abierto')] }); t.after(m.limpiar);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/procesar', { body: { id: 2 } })).code, 409);   // sin exportar
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/exportar-recsuc', { body: { id: 3 } })).code, 409);   // abierto
  const ex = await m.llamar('post', '/api/reparto/envios/exportar-recsuc', { body: { id: 2 } });
  assert.deepStrictEqual([ex.code, ex.body.archivo.nombre, ex.body.archivo.mime, ex.body.encargo.exportadoPor], [200, 'Importar Stock.csv', 'text/csv;charset=windows-1252', 'luis']);
  assert.strictEqual(ex.body.archivo.contenido, '5;1;Yerba  "x";1.5;1;1\r\n5;2;P2;1;1;2\r\n');
  assert.ok(m.leer().encargos[1].exportadoAt);
  const pend = await m.llamar('post', '/api/reparto/envios/procesar', { body: { id: 2 } });
  assert.strictEqual(pend.code, 409); assert.match(pend.body.error, /encargo 1/);
  await m.llamar('post', '/api/reparto/envios/exportar-recsuc', { body: { id: 1 } });
  const p1 = await m.llamar('post', '/api/reparto/envios/procesar', { body: { id: 1 } });
  assert.deepStrictEqual([p1.code, p1.body.encargo.estado, p1.body.encargo.procesadoPor], [200, 'procesado', 'luis']);
  assert.ok(p1.body.encargo.procesadoAt);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/procesar', { body: { id: 2 } })).code, 200);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/procesar', { body: { id: 2 } })).code, 409);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/devolver', { body: { id: 2, motivo: 'tarde' } })).code, 409);
  assert.deepStrictEqual(m.leer().encargos.map(e => e.estado), ['procesado', 'procesado', 'abierto']);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/procesar', { body: { id: 0 } })).code, 400);
});

test('apertura: con encargos ignora un REC-SUC posterior', async (t) => {
  const desdes = [];
  // usuario de Rivadavia: GET encargo (disponible) y abrir cuentan desde hasta del último encargo, no del REC-SUC
  const s = montar({ central: false, idSucursal: 5, desdes, recSuc: { riv: '2026-12-20 00:00:00' },
    encargos: [enc(2, 'riv', 'cerrado', { hasta: '2026-12-07 10:00:00' })] });
  t.after(s.limpiar);
  desdes.length = 0;
  assert.strictEqual((await s.llamar('get', '/api/reparto/encargo')).code, 200);
  assert.strictEqual((await s.llamar('post', '/api/reparto/encargo/abrir', { body: {} })).code, 400);   // nada cotizado
  assert.deepStrictEqual(desdes, [{ riv: '2026-12-07 10:00:00' }, { riv: '2026-12-07 10:00:00' }]);
  // sin encargos: arranca del REC-SUC
  const n = montar({ central: false, idSucursal: 5, desdes, recSuc: { riv: '2026-12-20 00:00:00' } }); t.after(n.limpiar);
  desdes.length = 0;
  await n.llamar('get', '/api/reparto/encargo');
  assert.deepStrictEqual(desdes, [{ riv: '2026-12-20 00:00:00' }]);
});

test('reparto_siga: cotizadoDesde filtra COTIZACION y no anulados; cortePorSuc usa recepciones.json', async (t) => {
  const sqls = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reparto-siga-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const RECEPCIONES_PATH = path.join(dir, 'recepciones.json');
  const query = async sql => {
    sqls.push(sql);
    if (/REC-SUC/.test(sql)) return [{ IdSucursal: 5, Ult: '2026-12-20 00:00:00' }, { IdSucursal: 2, Ult: '2026-12-18 00:00:00' }];
    return [{ IdCliente: 979, IdProducto: '100', Primera: '2026-12-08 11:00:00', Ultima: '2026-12-08 12:00:00', Cant: '4' }];
  };
  const crear = extra => require('../lib/reparto_siga')({ query, getPool: async () => null, leerJSON: () => CFG,
    DISTRIB_CONFIG_PATH: 'DIST', PRESENTACIONES_COMPRA_PATH: 'PRES', ...extra });
  const s = crear({ RECEPCIONES_PATH });
  const cot = await s.cotizadoDesde({ riv: '2026-12-08T10:00:00', urq: "x' OR 1=1 --" });
  assert.deepStrictEqual(cot, { riv: { 100: { primera: '2026-12-08 11:00:00', ultima: '2026-12-08 12:00:00', cant: 4 } } });
  const sql = sqls.at(-1);
  // solo cotizaciones (y sus devoluciones si el back las netea): nunca TICKET-CAJA u otros comprobantes
  assert.match(sql, /v\.IdTipoComprobante\s*(=\s*'COTIZACION'|IN\s*\('COTIZACION'(,\s*'DEV-COTIZACION')?\))/);
  assert.match(sql, /!='ANULADO'/);
  assert.match(sql, /v\.IdCliente = 979 AND v\.Fecha > '2026-12-08 10:00:00'/);
  assert.doesNotMatch(sql, /OR 1=1/);   // fecha inválida no entra al SQL
  assert.deepStrictEqual(await s.cortePorSuc(), { riv: '2026-12-20 00:00:00', urq: '2026-12-18 00:00:00' });   // sin archivo = REC-SUC
  fs.writeFileSync(RECEPCIONES_PATH, JSON.stringify({ seq: 1, encargos: [enc(1, 'riv', 'procesado', { hasta: '2026-12-05 10:00:00' })] }));
  assert.deepStrictEqual(await s.cortePorSuc(), { riv: '2026-12-05 10:00:00', urq: '2026-12-18 00:00:00' });
  assert.deepStrictEqual(await crear({}).cortePorSuc(), { riv: '2026-12-20 00:00:00', urq: '2026-12-18 00:00:00' });   // sin RECEPCIONES_PATH
});

// ── E3: neteo COTIZACION + DEV-COTIZACION y NC emparejadas (Siga simulado + recepciones.json temporal) ──
// Filas con Letra/CentroEmisor/NumeroComprobante y Comp: no se asume el formato exacto de `comprobante`.
const fila = (plu, tipo, num, fecha, cant) => ({ IdCliente: 979, IdProducto: String(plu), Tipo: tipo, Letra: 'X', CentroEmisor: 1,
  NumeroComprobante: num, Comp: num, Primera: fecha, Ultima: fecha, Cant: cant });
const FILAS_DEV = [
  fila(7, 'DEV-COTIZACION', 20900, '2026-12-03 09:00:00.000', -2),     // NC del faltante del encargo 1 → excluida
  fila(9, 'COTIZACION', 40800, '2026-12-03 10:00:00.000', 6),
  fila(9, 'DEV-COTIZACION', 20901, '2026-12-03 11:00:00.000', -1),     // corrección → netea
  fila(10, 'COTIZACION', 40800, '2026-12-03 10:00:00.000', 4),
  fila(10, 'DEV-COTIZACION', 20902, '2026-12-03 12:00:00.500', -4),    // anulación → neto 0
];

function sigaDev({ conRecepciones = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reparto-dev-'));
  const RECEPCIONES_PATH = path.join(dir, 'recepciones.json');
  fs.writeFileSync(RECEPCIONES_PATH, JSON.stringify({ seq: 1, encargos: [enc(1, 'riv', 'cerrado', {
    hasta: '2026-12-02 08:00:00', cerradoAt: '2026-12-02T18:00:00', lineas: [lin(7, 5, 3)] })] }));
  const sqls = [];
  const s = require('../lib/reparto_siga')({ query: async sql => { sqls.push(sql); return /REC-SUC/.test(sql) ? [] : FILAS_DEV; },
    getPool: async () => null, leerJSON: () => CFG, DISTRIB_CONFIG_PATH: 'DIST', PRESENTACIONES_COMPRA_PATH: 'PRES',
    ...(conRecepciones ? { RECEPCIONES_PATH } : {}) });
  return { s, sqls, dir, RECEPCIONES_PATH, ajustes: () => rep.leer(RECEPCIONES_PATH).encargos[0].ajustes,
    limpiar: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('cotizadoDesde: NC emparejada excluida; corrección netea; anulación neto 0 con primera/ultima de todas las filas', async (t) => {
  const m = sigaDev(); t.after(m.limpiar);
  const cot = (await m.s.cotizadoDesde({ riv: '2026-12-02 08:00:00' })).riv;
  assert.strictEqual(cot[7], undefined);
  assert.deepStrictEqual(cot[9], { primera: '2026-12-03 10:00:00.000', ultima: '2026-12-03 11:00:00.000', cant: 5 });
  assert.deepStrictEqual(cot[10], { primera: '2026-12-03 10:00:00.000', ultima: '2026-12-03 12:00:00.500', cant: 0 });
  const sql = m.sqls.at(-1);
  assert.match(sql, /IdTipoComprobante IN \('COTIZACION','DEV-COTIZACION'\)/);
  assert.doesNotMatch(sql, /TICKET-CAJA/);
  // consumidor: neto 0 no da línea, pero el hasta incluye la DEV que anuló (no vuelve a restar en la próxima ventana)
  const d = rep.armarEncargo(cot);
  assert.deepStrictEqual([d.lineas.map(l => [l.plu, l.enviado]), d.hasta], [[[9, 5]], '2026-12-03 12:00:00.500']);
});

test('cotizadoDesde: persiste encargo.ajustes una sola vez (segunda llamada no duplica ni vuelve a netear)', async (t) => {
  const m = sigaDev(); t.after(m.limpiar);
  await m.s.cotizadoDesde({ riv: '2026-12-02 08:00:00' });
  const a1 = m.ajustes();
  assert.strictEqual(a1.length, 1);
  assert.deepStrictEqual([a1[0].plu, a1[0].cant, a1[0].fecha], [7, 2, '2026-12-03 09:00:00.000']);
  assert.match(String(a1[0].comprobante), /20900/);
  const cot2 = (await m.s.cotizadoDesde({ riv: '2026-12-02 08:00:00' })).riv;
  assert.deepStrictEqual(m.ajustes(), a1);
  assert.strictEqual(cot2[7], undefined);   // ya guardada: sigue excluida
});

test('cotizadoDesde sin RECEPCIONES_PATH: todo netea (la NC resta) y no escribe nada', async (t) => {
  const m = sigaDev({ conRecepciones: false }); t.after(m.limpiar);
  const cot = (await m.s.cotizadoDesde({ riv: '2026-12-02 08:00:00' })).riv;
  assert.strictEqual(cot[7].cant, -2);
  assert.strictEqual(m.ajustes(), undefined);
});

test('GET envios/:id expone ajustes (vacío si no hay)', async (t) => {
  const aj = [{ plu: 1, cant: 0.5, comprobante: 'X-1-20900', fecha: '2026-12-03 09:00:00.000' }];
  const m = montar({ encargos: [enc(1, 'riv', 'procesado', { ajustes: aj }), enc(2, 'riv', 'cerrado')] }); t.after(m.limpiar);
  assert.deepStrictEqual((await m.llamar('get', '/api/reparto/envios/1')).body.ajustes, aj);
  const r2 = (await m.llamar('get', '/api/reparto/envios/2')).body;
  assert.ok(r2.ajustes === undefined || (Array.isArray(r2.ajustes) && r2.ajustes.length === 0));
});

test('cotizadoDesde con recepciones.json corrupto: no tira, la NC netea y el archivo no se reescribe', async (t) => {
  const m = sigaDev(); t.after(m.limpiar);
  fs.writeFileSync(m.RECEPCIONES_PATH, '{corrupto');
  const errores = t.mock.method(console, 'error', () => {});
  const cot = (await m.s.cotizadoDesde({ riv: '2026-12-02 08:00:00' })).riv;
  assert.strictEqual(cot[7].cant, -2);
  assert.strictEqual(fs.readFileSync(m.RECEPCIONES_PATH, 'utf8'), '{corrupto');
  assert.ok(errores.mock.callCount() >= 1);
});

test('POST envios/ajustar: central, solo cerrado, valida final; el REC-SUC sale con la cantidad final', async (t) => {
  const m = montar({ encargos: [enc(2, 'riv', 'cerrado'), enc(3, 'urq', 'abierto')] }); t.after(m.limpiar);
  const s = montar({ central: false, encargos: [enc(2, 'riv', 'cerrado')] }); t.after(s.limpiar);
  assert.strictEqual((await s.llamar('post', '/api/reparto/envios/ajustar', { body: { id: 2, plu: 1, final: 2 } })).code, 403);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/ajustar', { body: { id: 2, plu: 1, final: -1 } })).code, 400);
  assert.strictEqual((await m.llamar('post', '/api/reparto/envios/ajustar', { body: { id: 3, plu: 1, final: 2 } })).code, 409);
  const r = await m.llamar('post', '/api/reparto/envios/ajustar', { body: { id: 2, plu: 1, final: 2 } });
  assert.deepStrictEqual([r.code, r.body.linea.final, r.body.linea.dif, r.body.linea.ajustadoPor], [200, 2, 0, 'luis']);
  assert.strictEqual(m.leer().encargos[0].lineas[0].final, 2);
  const ex = await m.llamar('post', '/api/reparto/envios/exportar-recsuc', { body: { id: 2 } });
  assert.strictEqual(ex.body.archivo.contenido, '5;1;Yerba  "x";2;1;1\r\n5;2;P2;1;1;2\r\n');
});

test('GET envios: pendientes = facturado sin recepcionar desde el último corte (encargo o REC-SUC), con productos y fechas', async (t) => {
  const desdes = [];
  const cot = d => ({
    ...(d.riv ? { riv: { 7: { primera: '2026-12-09 08:00:00.000', ultima: '2026-12-09 09:00:00.000', cant: 3 },
      8: { primera: '2026-12-09 07:30:00.000', ultima: '2026-12-09 07:30:00.000', cant: -1 } } } : {}),
    ...(d.urq ? { urq: {} } : {}),
  });
  const m = montar({ desdes, cot, recSuc: { riv: '2026-12-01 00:00:00', urq: '2026-12-01 00:00:00' },
    encargos: [enc(2, 'riv', 'procesado', { hasta: '2026-12-08 10:00:00' })] });
  t.after(m.limpiar);
  const r = await m.llamar('get', '/api/reparto/envios');
  assert.deepStrictEqual(desdes[0], { riv: '2026-12-08 10:00:00', urq: '2026-12-01 00:00:00' });   // riv: hasta del encargo; urq: REC-SUC
  assert.deepStrictEqual(r.body.pendientes, [{ suc: 'riv', nombre: 'Rivadavia', desde: '2026-12-08 10:00:00',
    primera: '2026-12-09 08:00:00.000', ultima: '2026-12-09 09:00:00.000', encargoAbierto: false,
    lineas: [{ plu: 7, nombre: 'P7', cant: 3 }] }]);   // neto <= 0 fuera; urq sin cotizaciones no aparece
  const f = await m.llamar('get', '/api/reparto/envios', { query: { suc: 'urq' } });
  assert.deepStrictEqual(f.body.pendientes, []);
});
