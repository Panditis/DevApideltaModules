'use strict';
// Lista completa de recepción (control tipo 'lista'): bordes de lib/reparto.js y rutas (admin, export, concurrencia).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const rep = require('../lib/reparto');
const { csvDiferencias } = require('../lib/reparto_recsuc');

const CFG = { sucursales: { riv: { idSucursal: 5, idCliente: 979, T: 10 }, urq: { idSucursal: 2, idCliente: 618, T: 9 } } };
const F1 = { comprobante: 'X-0001-00000010', fecha: '2026-12-09 08:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 2 }, { plu: 200, nombre: 'B', cant: 1 }] };
const F2 = { comprobante: 'X-0001-00000011', fecha: '2026-12-09 09:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 3 }] };
const CERO = { comprobante: 'X-0001-00000012', fecha: '2026-12-09 10:00:00.000', lineas: [{ plu: 300, nombre: 'Anulado', cant: 0 }] };
const vacio = () => ({ seq: 0, controles: [] });
const lista = (store, facturas) => rep.abrirLista(store, { suc: 'riv', idSucursal: 5, facturas, usuario: 'ana', ts: 'T0' });

function montar({ esAdmin = false, idSucursal = 5, central = false, facturas = { riv: [F1, F2] }, demora = 0, cfg = CFG } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reparto-lista-'));
  const router = require('../routes/rutas_reparto')({
    DATA_DIR: dir, DISTRIB_CONFIG_PATH: 'DIST', leerJSON: () => cfg, idSucursalDe: () => idSucursal,
    tienePermiso: (u, ref) => !!u && ref === 'reparto-central' && (u.esAdmin || central),
    sucursalesSiga: async () => [{ id: 5, nombre: 'Rivadavia' }, { id: 2, nombre: 'Urquiza' }],
    siga: {
      ultimoRecSuc: async () => ({ riv: '2026-12-08 10:00:00', urq: '2026-12-07 10:00:00' }),
      facturasDesde: async d => { await new Promise(r => setTimeout(r, demora)); return Object.fromEntries(Object.keys(d).filter(k => facturas[k]).map(k => [k, facturas[k]])); },
      resolverCodigo: async () => null,
    },
  });
  const llamar = async (metodo, url, { body = {}, query = {} } = {}) => {
    const capa = router.stack.find(l => l.route && l.route.methods[metodo] && l.match(url));
    assert.ok(capa, `sin ruta ${metodo} ${url}`);
    const res = { code: 200, h: {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; },
      send(b) { this.body = b; return this; }, attachment(n) { this.h.attachment = n; return this; }, type(t) { this.h.type = t; return this; } };
    await capa.route.stack[0].handle({ method: metodo.toUpperCase(), originalUrl: url, params: capa.params, body, query,
      session: { user: { id: 1, usuario: 'ana', esAdmin } } }, res, () => {});
    return res;
  };
  return { llamar, leer: () => rep.leer(path.join(dir, 'recepciones.json')), escribir: st => rep.escribir(path.join(dir, 'recepciones.json'), st), limpiar: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('lista: factura con todas las líneas en 0 entra a comprobantes sin renglones; sola → 400', () => {
  const { store, control } = lista(vacio(), [F1, CERO]);
  assert.deepStrictEqual(control.comprobantes.map(c => c.comprobante), [F1.comprobante, CERO.comprobante]);
  assert.deepStrictEqual(control.lineas.map(l => l.plu), [100, 200]);
  assert.throws(() => lista(vacio(), [CERO]), e => e.status === 400);
  // sumada después: queda registrada (no se reintenta) y no toca renglones
  const n = rep.sumarALista(control, [F1, CERO, F2], store.controles);
  assert.deepStrictEqual(n.lineas.map(l => [l.plu, l.enviado]), [[100, 5], [200, 1]]);
  const s2 = rep.conControl(store, n);
  assert.strictEqual(rep.sumarALista(n, [F1, CERO, F2], s2.controles), n);
  assert.deepStrictEqual(rep.facturacionesPendientes([F1, CERO, F2], s2.controles, 'riv').map(f => f.comprobante), ['LISTA-1']);
});

test('lista: PLU repetido dentro de una misma factura se agrupa (abrir suelto también)', () => {
  const DUP = { comprobante: 'X-0001-00000013', fecha: 'F', lineas: [{ plu: 100, cant: 1 }, { plu: 100, cant: 2.5 }] };
  assert.deepStrictEqual(lista(vacio(), [DUP]).control.lineas.map(l => [l.plu, l.enviado, l.recibido]), [[100, 3.5, 3.5]]);
  assert.deepStrictEqual(rep.abrir(vacio(), { suc: 'riv', idSucursal: 5, factura: DUP }).control.lineas.map(l => [l.plu, l.enviado]), [[100, 3.5]]);
});

test('control suelto viejo con PLU duplicado en el store: tildar/cerrar siguen como antes', () => {
  const viejo = { id: 1, suc: 'riv', comprobante: 'C', fecha: 'F', estado: 'abierto', lineas: [
    { plu: 100, enviado: 1, recibido: 1, escaneado: 0, revisado: false, origen: null },
    { plu: 100, enviado: 2, recibido: 2, escaneado: 0, revisado: false, origen: null }] };
  assert.strictEqual(rep.sumarALista(viejo, [F1], [viejo]), viejo);   // no es lista: no se toca
  const t = rep.tildar(viejo, 100).control;
  assert.deepStrictEqual(t.lineas.map(l => l.revisado), [true, false]);   // comportamiento previo (solo el primero)
});

test('lista: tilde sobre escaneo parcial + factura nueva del mismo PLU conserva lo escaneado', () => {
  let c = lista(vacio(), [F1]).control;
  c = rep.escanear(c, { plu: 100, cant: 1 }).control;   // 1 de 2
  c = rep.tildar(c, 100).control;                         // confirma 1 recibido
  assert.deepStrictEqual([c.lineas[0].recibido, c.lineas[0].origen], [1, 'tilde']);
  const n = rep.sumarALista(c, [F2], [c]);
  const l = n.lineas.find(x => x.plu === 100);
  assert.deepStrictEqual([l.enviado, l.revisado], [5, false]);
  assert.strictEqual(l.recibido, 1, 'lo confirmado por escaneo no debería volver a precargarse como facturado');
});

test('rutas lista: admin abre con suc explícito de otra sucursal; suc inválida 400', async (t) => {
  const m = montar({ esAdmin: true, idSucursal: 5, facturas: { riv: [F1], urq: [F2] } }); t.after(m.limpiar);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/abrir-lista', { body: { suc: 'nope' } })).code, 400);
  const r = await m.llamar('post', '/api/reparto/control/abrir-lista', { body: { suc: 'urq' } });
  assert.strictEqual(r.code, 200);
  assert.deepStrictEqual([r.body.ok, r.body.control.suc, r.body.control.idSucursal, r.body.control.comprobantes, r.body.resumen],
    [true, 'urq', 2, [{ comprobante: F2.comprobante, fecha: F2.fecha, lineas: [{ plu: 100, nombre: 'Yerba', cant: 3 }] }], { total: 1, revisadas: 0, difs: 0 }]);
  const riv = await m.llamar('get', '/api/reparto/control', { query: { suc: 'riv' } });
  assert.deepStrictEqual(riv.body.facturaciones.map(f => f.estado), ['sin_controlar']);   // no se mezcla
});

test('rutas lista: REC-SUC y CSV de diferencias con una lista cerrada', async (t) => {
  const m = montar({ central: true }); t.after(m.limpiar);
  const id = (await m.llamar('post', '/api/reparto/control/abrir-lista')).body.control.id;
  await m.llamar('post', '/api/reparto/control/linea', { body: { id, plu: 100, accion: 'corregir', recibido: 4 } });
  await m.llamar('post', '/api/reparto/control/linea', { body: { id, plu: 200, accion: 'tildar' } });
  const cerr = await m.llamar('post', '/api/reparto/control/cerrar', { body: { id } });
  assert.strictEqual(cerr.code, 200, JSON.stringify(cerr.body));
  const env = await m.llamar('get', '/api/reparto/envios');
  assert.deepStrictEqual(env.body.sucursales[0].productos, [{ plu: 100, nombre: 'Yerba', cant: 4 }, { plu: 200, nombre: 'B', cant: 1 }]);
  assert.strictEqual(env.body.sucursales[0].listos[0].tipo, 'lista');
  const csv = await m.llamar('get', '/api/reparto/envios/suc/riv/diferencias.csv');
  assert.ok(csv.body.includes('LISTA-1;100;Yerba;5;4;4;-1'), csv.body);
  const ex = await m.llamar('post', '/api/reparto/envios/exportar-recsuc', { body: { suc: 'riv' } });
  assert.deepStrictEqual([ex.code, ex.body.controles], [200, 1]);
  assert.strictEqual(ex.body.archivo.contenido, '5;100;Yerba;4;1;100\r\n5;200;B;1;1;200\r\n');
  assert.ok(csvDiferencias(m.leer().controles).includes('LISTA-1'));
});

test('rutas lista: GET concurrentes no duplican la factura nueva (await antes del leer)', async (t) => {
  const facturas = { riv: [F1] };
  const m = montar({ facturas, demora: 5 }); t.after(m.limpiar);
  const id = (await m.llamar('post', '/api/reparto/control/abrir-lista')).body.control.id;
  facturas.riv = [F1, F2];
  await Promise.all([m.llamar('get', '/api/reparto/control'), m.llamar('get', `/api/reparto/control/${id}`), m.llamar('get', '/api/reparto/control')]);
  const c = m.leer().controles[0];
  assert.deepStrictEqual(c.comprobantes.map(x => x.comprobante), [F1.comprobante, F2.comprobante]);
  assert.deepStrictEqual(c.lineas.map(l => [l.plu, l.enviado]), [[100, 5], [200, 1]]);
});

test('rutas lista: admin sin sucursales de reparto configuradas → abrir-lista y abrir 400 (no 500)', async (t) => {
  const m = montar({ esAdmin: true, cfg: { sucursales: {} } }); t.after(m.limpiar);
  const r = await m.llamar('post', '/api/reparto/control/abrir-lista');
  assert.deepStrictEqual([r.code, r.body.error], [400, 'No hay sucursales de reparto configuradas.']);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/abrir', { body: { comprobante: F1.comprobante } })).code, 400);
  assert.deepStrictEqual(m.leer().controles, []);
});

// ── Absorción de controles por facturación abiertos ──
const abrirSuelto = (store, factura) => rep.abrir(store, { suc: 'riv', idSucursal: 5, factura, usuario: 'ana', ts: 'T0' });
const linea = (c, plu) => c.lineas.find(l => l.plu === plu);
const vista = l => [l.enviado, l.escaneado, l.recibido, l.revisado, l.origen];

test('absorber: faltante + tilde conserva la diferencia; sobrante corregido se suma; noVenia enviado 0 se mantiene', () => {
  let s = abrirSuelto(vacio(), F1).store;
  let a = rep.faltante(s.controles[0], 100).control;                         // 0 de 2
  a = rep.escanear(a, { plu: 900, nombre: 'NoVenia', cant: 1 }).control;     // noVenia
  s = rep.conControl(s, a);
  const r = abrirSuelto(s, F2); s = r.store;
  s = rep.conControl(s, rep.tildar(r.control, 100).control);                 // 3 de 3
  const { store, control } = lista(s, [F1, F2]);
  assert.deepStrictEqual(store.controles.map(c => c.id), [3]);               // los sueltos salen del store
  assert.deepStrictEqual(control.comprobantes.map(c => c.comprobante), [F1.comprobante, F2.comprobante]);
  assert.deepStrictEqual(vista(linea(control, 100)), [5, 0, 3, true, 'corregir']);
  assert.deepStrictEqual(vista(linea(control, 900)), [0, 1, 1, true, 'escaneo']);
  assert.strictEqual(rep.resumen(control).difs, 2);                          // -2 (100), +1 (900); 200 sin dif
  const sob = rep.corregir(abrirSuelto(vacio(), F1).control, 100, 3).control;   // sobrante 3 de 2
  const st = { seq: 1, controles: [sob] };
  assert.deepStrictEqual(vista(linea(lista(st, [F1, F2]).control, 100)), [5, 0, 3, false, 'corregir']);
});

test('absorber: refrescos concurrentes no duplican ni pierden progreso; cerrar la lista no deja sueltos', async (t) => {
  const facturas = { riv: [F1] };
  const m = montar({ facturas, demora: 5 }); t.after(m.limpiar);
  const id = (await m.llamar('post', '/api/reparto/control/abrir-lista')).body.control.id;
  await m.llamar('post', '/api/reparto/control/linea', { body: { id, plu: 100, accion: 'tildar' } });
  await m.llamar('post', '/api/reparto/control/linea', { body: { id, plu: 200, accion: 'tildar' } });
  // suelto abierto junto a la lista (p.ej. abierto en otra pestaña antes): se fuerza en el archivo
  const s0 = m.leer();
  const suelto = abrirSuelto(s0, F2);
  facturas.riv = [F1, F2];
  m.escribir(suelto.store);
  await Promise.all([m.llamar('get', '/api/reparto/control'), m.llamar('get', `/api/reparto/control/${id}`), m.llamar('get', '/api/reparto/control')]);
  const st = m.leer();
  assert.deepStrictEqual(st.controles.map(c => c.id), [id]);
  const c = st.controles[0];
  assert.deepStrictEqual(c.comprobantes.map(x => x.comprobante), [F1.comprobante, F2.comprobante]);
  assert.deepStrictEqual(vista(linea(c, 100)), [5, 0, 5, false, null]);   // suelto sin tocar = factura nueva
  assert.strictEqual((await m.llamar('get', `/api/reparto/control/${suelto.control.id}`)).code, 404);
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/abrir', { body: { comprobante: F2.comprobante } })).code, 409);
  await m.llamar('post', '/api/reparto/control/linea', { body: { id, plu: 100, accion: 'tildar' } });
  assert.strictEqual((await m.llamar('post', '/api/reparto/control/cerrar', { body: { id } })).code, 200);
  assert.deepStrictEqual(m.leer().controles.map(x => [x.id, x.estado]), [[id, 'cerrado']]);
});

test('absorber: escaneo parcial + otra factura del mismo PLU da igual si la otra estaba abierta suelta o llegó nueva', () => {
  const escParcial = st => rep.conControl(st, rep.escanear(st.controles[0], { plu: 100, cant: 1 }).control);   // 1 de 2
  // camino 1: F2 llega como factura nueva a la lista
  const l1 = lista(escParcial(abrirSuelto(vacio(), F1).store), [F1]);
  const n1 = rep.sumarALista(l1.control, [F1, F2], l1.store.controles);
  // camino 2: F2 estaba abierta suelta sin tocar
  const l2 = lista(abrirSuelto(escParcial(abrirSuelto(vacio(), F1).store), F2).store, [F1, F2]).control;
  assert.deepStrictEqual(vista(linea(n1, 100)), [5, 1, 1, false, 'escaneo']);
  assert.deepStrictEqual(vista(linea(l2, 100)), vista(linea(n1, 100)), 'sin tocar + escaneo debería fusionar como escaneo (recibido = escaneado)');
  // consecuencia: Faltante (lo no controlado falta) da 1 en un camino y 4 en el otro
  assert.strictEqual(rep.faltante(l2, 100).linea.recibido, 1);
});

// ── separarLista ──
const sumaPorPlu = (controles, campo) => {
  const m = {};
  for (const c of controles) for (const l of c.lineas) m[l.plu] = Math.round(((m[l.plu] || 0) + (l[campo] || 0)) * 1000) / 1000;
  return m;
};
const P1 = { comprobante: 'X-0001-00000040', fecha: '2026-12-09 08:00:00.000', lineas: [{ plu: 500, nombre: 'Queso', cant: 0.333 }, { plu: 600, nombre: 'Jamón', cant: 1.25 }] };
const P2 = { comprobante: 'X-0001-00000041', fecha: '2026-12-09 09:00:00.000', lineas: [{ plu: 500, nombre: 'Queso', cant: 0.333 }, { plu: 600, nombre: 'Jamón', cant: 0.1 }] };
const P3 = { comprobante: 'X-0001-00000042', fecha: '2026-12-09 10:00:00.000', lineas: [{ plu: 500, nombre: 'Queso', cant: 0.334 }] };

test('separarLista: decimales de pesables (0.333) conservan las sumas por PLU y reparten FIFO con r3', () => {
  let { store, control } = lista(vacio(), [P3, P1, P2]);
  control = rep.escanear(control, { plu: 500, cant: 0.5 }).control;      // 0.5 de 1.0
  control = rep.corregir(control, 600, 1.3).control;                       // 1.3 de 1.35
  const antes = { env: sumaPorPlu([control], 'enviado'), esc: sumaPorPlu([control], 'escaneado'), rec: sumaPorPlu([control], 'recibido') };
  const r = rep.separarLista(rep.conControl(store, control), control.id);
  assert.deepStrictEqual(r.controles.map(c => c.comprobante), [P1.comprobante, P2.comprobante, P3.comprobante]);   // por antigüedad
  assert.deepStrictEqual({ env: sumaPorPlu(r.controles, 'enviado'), esc: sumaPorPlu(r.controles, 'escaneado'), rec: sumaPorPlu(r.controles, 'recibido') }, antes);
  assert.deepStrictEqual(r.controles.map(c => vista(linea(c, 500))), [[0.333, 0.333, 0.333, true, 'escaneo'], [0.333, 0.167, 0.167, false, 'escaneo'], [0.334, 0, 0, false, 'escaneo']]);
  assert.deepStrictEqual(r.controles.slice(0, 2).map(c => [linea(c, 600).recibido, linea(c, 600).revisado]), [[1.25, true], [0.05, true]]);
  for (const c of r.controles) for (const l of c.lineas) for (const k of ['enviado', 'escaneado', 'recibido'])
    assert.strictEqual(l[k], Math.round(l[k] * 1000) / 1000, `${c.comprobante} ${l.plu} ${k} sin r3`);
  assert.ok(!r.store.controles.some(c => c.id === control.id));
});

test('separarLista: absorber → separar → volver a abrir lista: ida y vuelta sin pérdida (incluye línea fusionada corregir)', () => {
  let s = abrirSuelto(vacio(), F1).store;
  s = rep.conControl(s, rep.faltante(rep.escanear(s.controles[0], { plu: 100, cant: 1 }).control, 100).control);   // 100: 1 de 2, faltante
  const b = abrirSuelto(s, F2); s = b.store;
  s = rep.conControl(s, rep.tildar(b.control, 100).control);                                                        // 100: 3 de 3 tilde
  const l1 = lista(s, [F1, F2]);
  assert.strictEqual(linea(l1.control, 100).origen, 'corregir');
  const sep = rep.separarLista(l1.store, l1.control.id);
  const l2 = lista(sep.store, [F1, F2]);
  const util = c => c.lineas.map(l => [l.plu, l.enviado, l.escaneado, l.recibido, l.revisado]);
  assert.deepStrictEqual(util(l2.control), util(l1.control));
  assert.strictEqual(rep.resumen(l2.control).difs, rep.resumen(l1.control).difs);
  assert.deepStrictEqual(l2.control.comprobantes.map(c => c.comprobante), [F1.comprobante, F2.comprobante]);
});

test('separarLista: sobrante y noVenia van al más nuevo; lista cerrada/no-lista/vieja → 409', () => {
  let { store, control } = lista(vacio(), [F1, F2]);
  control = rep.escanear(control, { plu: 100, cant: 6 }).control;            // 6 de 5
  control = rep.escanear(control, { plu: 900, nombre: 'X', cant: 1 }).control;
  const r = rep.separarLista(rep.conControl(store, control), control.id);
  assert.deepStrictEqual(r.controles.map(c => linea(c, 100).escaneado), [2, 4]);
  assert.ok(linea(r.controles[1], 900) && !linea(r.controles[0], 900));
  const s2 = rep.conControl(store, { ...control, estado: 'cerrado' });
  assert.throws(() => rep.separarLista(s2, control.id), e => e.status === 409);
  const vieja = rep.conControl(store, { ...control, comprobantes: control.comprobantes.map(({ lineas: _l, ...x }) => x) });
  assert.throws(() => rep.separarLista(vieja, control.id), e => e.status === 409);
  const suelto = abrirSuelto(vacio(), F1);
  assert.throws(() => rep.separarLista(suelto.store, suelto.control.id), e => e.status === 409);
  assert.throws(() => rep.separarLista(store, 99), e => e.status === 404);
});

test('separarLista: un comprobante sin productos (todo cant 0) no genera un control vacío', () => {
  const { store, control } = lista(vacio(), [F1, CERO]);
  const r = rep.separarLista(store, control.id);
  assert.ok(r.controles.every(c => c.lineas.length > 0), 'control abierto sin renglones: se podría cerrar vacío');
});

test('rutas: GET /control y abrir-lista usan el último REC-SUC (desde) para ocultar/no absorber sueltos viejos', async (t) => {
  const VIEJA = { comprobante: 'X-0001-00000001', fecha: '2026-12-07 09:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 9 }] };
  const BORDE = { comprobante: 'X-0001-00000002', fecha: '2026-12-08 10:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 7 }] };   // = desde
  const m = montar({ facturas: { riv: [F1] } }); t.after(m.limpiar);
  let s = abrirSuelto(vacio(), VIEJA).store;
  s = abrirSuelto(s, BORDE).store;
  s = { ...s, controles: [...s.controles, { ...rep.cerrar(rep.tildar(abrirSuelto(vacio(), { ...VIEJA, comprobante: 'X-0001-00000003' }).control, 100).control), id: 99 }] };
  m.escribir(s);
  const g = await m.llamar('get', '/api/reparto/control');
  assert.deepStrictEqual(g.body.facturaciones.map(f => [f.comprobante, f.estado]),
    [['X-0001-00000003', 'cerrado'], [F1.comprobante, 'sin_controlar']]);                     // abiertos viejos ocultos; cerrado viejo visible
  const r = await m.llamar('post', '/api/reparto/control/abrir-lista');
  assert.strictEqual(r.code, 200);
  assert.deepStrictEqual(r.body.control.comprobantes.map(c => c.comprobante), [F1.comprobante]);
  assert.deepStrictEqual(r.body.control.lineas.map(l => [l.plu, l.enviado]), [[100, 2], [200, 1]]);   // sin los 9 + 7 viejos
  const st = m.leer();
  assert.deepStrictEqual(st.controles.filter(c => !c.tipo && c.estado === 'abierto').map(c => c.comprobante), [VIEJA.comprobante, BORDE.comprobante]);
  // refresco con la lista abierta: sumarALista tampoco los absorbe
  await m.llamar('get', `/api/reparto/control/${r.body.control.id}`);
  assert.strictEqual(m.leer().controles.filter(c => !c.tipo && c.estado === 'abierto').length, 2);
  assert.deepStrictEqual((await m.llamar('get', '/api/reparto/control')).body.facturaciones.map(f => f.comprobante), ['X-0001-00000003', `LISTA-${r.body.control.id}`]);
});
