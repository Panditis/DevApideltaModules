'use strict';
const express = require('express');
const path = require('path');
const rep = require('../lib/reparto');
const { ahoraLocal } = require('../lib/preparados');
const { generarRecSuc, csvDiferencias } = require('../lib/reparto_recsuc');

// ── Control de repartos por facturación (2026-12-09) ──────────────────────────
// Sucursal (/sucursales/recepcion): lista las COTIZACION de Central a su sucursal no procesadas
// (desde hace 15 días o la fecha elegida),
// elige una, la controla (escaneo o tilde) y la cierra. Central (/reparto/envios, permiso
// 'reparto-central'): ve los controles cerrados por sucursal, ajusta la cantidad final y baja un
// REC-SUC por sucursal; al importarlo en Siga los marca procesados. Siga solo lectura.
const PERMISO_CENTRAL = 'reparto-central';
const CODIGO_RE = /^[0-9A-Za-z._-]{1,40}$/;
const COMPROBANTE_RE = /^[A-Za-z0-9]{0,3}-\d{4}-\d{8}$/;
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const DIAS_DEF = 15;   // el listado arranca 15 días atrás; el selector de fecha permite ir más atrás
const CANT_MAX = 100000;

function httpError(status, msg, extra) { return Object.assign(new Error(msg), { status, extra }); }
function enteroPositivo(v, campo) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw httpError(400, `${campo} inválido`);
  return n;
}
function numero(v, campo, { min = 0, mayorA = false } = {}) {
  const n = Number(v);
  if (v === '' || v == null || !Number.isFinite(n) || (mayorA ? n <= min : n < min) || n > CANT_MAX)
    throw httpError(400, `${campo} debe ser un número ${mayorA ? '>' : '>='} ${min}`);
  return n;
}

module.exports = function crearRutasReparto(deps) {
  const { leerJSON, DISTRIB_CONFIG_PATH, DATA_DIR, idSucursalDe, tienePermiso, siga, sucursalesSiga } = deps;
  const RECEPCIONES_PATH = path.join(DATA_DIR, 'recepciones.json');
  const router = express.Router();

  const fallo = (req, res, err) => {
    if ([400, 401, 403, 404, 409].includes(err.status)) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
    console.error('[reparto]', req.method, req.originalUrl, err);
    res.status(500).json({ error: 'Error interno en control de repartos.' });
  };
  const api = fn => async (req, res) => {
    try { res.json({ ok: true, ...(await fn(req, req.body || {})) }); } catch (err) { fallo(req, res, err); }
  };

  // Solo sucursales que se reparten (T = 0 = desactivada en distribución) y con cliente en Siga.
  const config = () => leerJSON(DISTRIB_CONFIG_PATH, {}) || {};
  const sucursales = () => Object.fromEntries(Object.entries(config().sucursales || {})
    .filter(([, c]) => (c.T == null || Number(c.T) > 0) && c.idCliente));
  const esSuc = suc => typeof suc === 'string' && Object.prototype.hasOwnProperty.call(sucursales(), suc);
  const usuarioDe = req => (req.session && req.session.user) || null;
  const esCentral = req => tienePermiso(usuarioDe(req), PERMISO_CENTRAL);
  const quien = ctx => ctx.user.usuario || null;

  // { user, esAdmin, propia }: propia = key de distribucion_config.json con el idSucursal del usuario.
  function contexto(req) {
    const user = usuarioDe(req);
    if (!user) throw httpError(401, 'Sesión requerida.');
    const id = Number(idSucursalDe(user));
    const propia = Object.entries(sucursales()).find(([, c]) => Number(c.idSucursal) === id);
    return { user, esAdmin: !!user.esAdmin, propia: propia ? propia[0] : null };
  }
  // Sucursal objetivo: admin elige con `suc` (o la propia, o la primera); el resto solo la propia.
  function sucObjetivo(ctx, pedida) {
    const hay = pedida !== undefined && pedida !== null && pedida !== '';
    if (hay && !esSuc(pedida)) throw httpError(400, 'sucursal inválida');
    if (ctx.esAdmin) return hay ? pedida : (ctx.propia || Object.keys(sucursales())[0] || null);
    if (!ctx.propia) throw httpError(403, 'Tu usuario no tiene una sucursal de reparto asignada.');
    if (hay && pedida !== ctx.propia) throw httpError(403, 'Solo podés operar sobre tu sucursal.');
    return ctx.propia;
  }
  function controlDe(store, id, ctx) {
    const c = store.controles.find(x => x.id === id);
    if (!c) throw httpError(404, `Control ${id} inexistente.`);
    if (ctx && !ctx.esAdmin && c.suc !== ctx.propia) throw httpError(403, 'Ese control es de otra sucursal.');
    return c;
  }
  function exigirCentral(req) {
    const ctx = contexto(req);
    if (!esCentral(req)) throw httpError(403, 'No tenés permiso para el control de envíos.');
    return ctx;
  }

  // Desde qué día se listan facturaciones (YYYY-MM-DD): el pedido, o hoy − 15 días.
  function desdeDe(v) {
    if (v === undefined || v === null || v === '') return ahoraLocal(Date.now() - DIAS_DEF * 86400000).slice(0, 10);
    if (!FECHA_RE.test(String(v))) throw httpError(400, 'desde debe ser una fecha AAAA-MM-DD');
    return String(v);
  }
  const facturasDe = (keys, desde) => siga.facturasDesde(Object.fromEntries(keys.map(k => [k, desde + ' 00:00:00'])));

  async function nombresSucursales() {
    if (!sucursalesSiga) return {};
    try { return Object.fromEntries((await sucursalesSiga()).map(s => [Number(s.id), String(s.nombre || '').trim()])); }
    catch (err) { console.error('[reparto] nombres de sucursal', err); return {}; }
  }
  const listaSucursales = async () => {
    const nom = await nombresSucursales();
    return Object.entries(sucursales()).map(([k, c]) => ({ suc: k, idSucursal: c.idSucursal, nombre: nom[Number(c.idSucursal)] || k }));
  };

  // ── Páginas ─────────────────────────────────────────────────────────────────
  const enviar = archivo => (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', archivo),
    err => { if (err && !res.headersSent) res.status(404).send('No encontrado'); });
  router.get('/reparto', (req, res) => res.redirect(esCentral(req) ? '/reparto/envios' : '/sucursales/recepcion'));
  router.get('/sucursales/recepcion', enviar('reparto_recepcion.html'));
  router.get('/reparto/recepcion', (_req, res) => res.redirect('/sucursales/recepcion'));   // links viejos
  router.get('/reparto/envios', (req, res, next) => (esCentral(req) ? next()
    : res.status(403).send('Sin permiso para el control de envíos.')), enviar('reparto_envios.html'));

  // ── Sucursal: control por facturación ───────────────────────────────────────
  router.get('/api/reparto/control', api(async req => {
    const ctx = contexto(req);
    const suc = sucObjetivo(ctx, req.query.suc);
    if (!suc) throw httpError(400, 'No hay sucursales de reparto configuradas.');
    const desde = desdeDe(req.query.desde);
    const facturas = (await facturasDe([suc], desde))[suc] || [];
    return { suc, desde, facturaciones: rep.facturacionesPendientes(facturas, rep.leer(RECEPCIONES_PATH).controles, suc),
      ...(ctx.esAdmin ? { sucursales: await listaSucursales() } : {}) };
  }));

  router.get('/api/reparto/control/:id', api(async req => {
    const c = controlDe(rep.leer(RECEPCIONES_PATH), enteroPositivo(req.params.id, 'id'), contexto(req));
    return { control: c, resumen: rep.resumen(c) };
  }));

  router.post('/api/reparto/control/abrir', api(async (req, b) => {
    const ctx = contexto(req);
    const suc = sucObjetivo(ctx, b.suc);
    const comprobante = String(b.comprobante || '');
    if (!COMPROBANTE_RE.test(comprobante)) throw httpError(400, 'comprobante inválido');
    const factura = ((await facturasDe([suc], desdeDe(b.desde)))[suc] || []).find(f => f.comprobante === comprobante);
    if (!factura) throw httpError(404, `La facturación ${comprobante} no está pendiente para ${suc}.`);
    const r = rep.abrir(rep.leer(RECEPCIONES_PATH), { suc, idSucursal: sucursales()[suc].idSucursal, factura, usuario: quien(ctx) });   // sin await
    rep.escribir(RECEPCIONES_PATH, r.store);
    return { control: r.control, resumen: rep.resumen(r.control) };
  }));

  router.post('/api/reparto/control/linea', api(async (req, b) => {
    const ctx = contexto(req);
    const id = enteroPositivo(b.id, 'id');
    const plu = enteroPositivo(b.plu, 'plu');
    if (b.accion !== 'tildar' && b.accion !== 'corregir') throw httpError(400, "accion debe ser 'tildar' o 'corregir'");
    const recibido = b.accion === 'corregir' ? numero(b.recibido, 'recibido') : null;
    const store = rep.leer(RECEPCIONES_PATH);
    const c = controlDe(store, id, ctx);
    const r = b.accion === 'tildar' ? rep.tildar(c, plu) : rep.corregir(c, plu, recibido);
    rep.escribir(RECEPCIONES_PATH, rep.conControl(store, r.control));
    return { linea: r.linea, resumen: rep.resumen(r.control) };
  }));

  // Etiqueta de balanza → se registra directo; PLU o barras sin `cant` → pedirCantidad (2.º paso).
  router.post('/api/reparto/control/escanear', api(async (req, b) => {
    const ctx = contexto(req);
    const id = enteroPositivo(b.id, 'id');
    const codigo = String(b.codigo == null ? '' : b.codigo).trim();
    if (!CODIGO_RE.test(codigo)) throw httpError(400, 'código inválido');
    const cant = b.cant != null ? numero(b.cant, 'cant', { mayorA: true }) : null;
    const c0 = controlDe(rep.leer(RECEPCIONES_PATH), id, ctx);
    if (c0.estado !== 'abierto') throw httpError(409, `El control ${id} no está abierto.`);
    const prod = await siga.resolverCodigo(codigo);
    if (!prod) throw httpError(404, `Código ${codigo} desconocido.`, { desconocido: true });
    if (cant == null && !prod.balanza) return { pedirCantidad: true, plu: prod.plu, nombre: prod.nombre, sugerida: prod.cant };
    const store = rep.leer(RECEPCIONES_PATH);   // desde acá sin await
    const r = rep.escanear(controlDe(store, id, ctx), { plu: prod.plu, nombre: prod.nombre, cant: cant ?? prod.cant });
    rep.escribir(RECEPCIONES_PATH, rep.conControl(store, r.control));
    return { linea: r.linea, aviso: r.aviso, resumen: rep.resumen(r.control) };
  }));

  router.post('/api/reparto/control/cerrar', api(async (req, b) => {
    const ctx = contexto(req);
    const store = rep.leer(RECEPCIONES_PATH);
    const control = rep.cerrar(controlDe(store, enteroPositivo(b.id, 'id'), ctx), { usuario: quien(ctx) });
    rep.escribir(RECEPCIONES_PATH, rep.conControl(store, control));
    return { control, resumen: rep.resumen(control) };
  }));

  // ── Central: control de envíos ──────────────────────────────────────────────
  // Por sucursal: controles cerrados (van al REC-SUC), abiertos y facturaciones sin controlar.
  router.get('/api/reparto/envios', api(async req => {
    exigirCentral(req);
    const desde = desdeDe(req.query.desde);
    const lista = await listaSucursales();
    const facturas = await facturasDe(lista.map(s => s.suc), desde);
    const controles = rep.leer(RECEPCIONES_PATH).controles;
    return { desde, sucursales: lista.map(s => {
      const pend = rep.facturacionesPendientes(facturas[s.suc] || [], controles, s.suc);
      const cerr = rep.paraRecSuc(controles, s.suc);
      return { ...s, cerrados: cerr.length, abiertos: pend.filter(f => f.estado === 'abierto').length,
        sinControlar: pend.filter(f => f.estado === 'sin_controlar').length,
        difs: cerr.reduce((n, c) => n + rep.resumen(c).difs, 0), exportado: cerr.length > 0 && cerr.every(c => c.exportadoAt) };
    }) };
  }));

  const sucCentral = (req, suc) => { const ctx = exigirCentral(req); if (!esSuc(suc)) throw httpError(400, 'sucursal inválida'); return ctx; };

  router.get('/api/reparto/envios/suc/:suc', api(async req => {
    const suc = req.params.suc;
    sucCentral(req, suc);
    const facturas = (await facturasDe([suc], desdeDe(req.query.desde)))[suc] || [];
    const controles = rep.leer(RECEPCIONES_PATH).controles;
    const cerr = rep.paraRecSuc(controles, suc);
    return { suc, nombre: ((await listaSucursales()).find(s => s.suc === suc) || {}).nombre || suc,
      controles: cerr.map(c => ({ ...c, lineas: c.lineas.map(rep.conDif), resumen: rep.resumen(c) })),
      productos: rep.totalPorProducto(cerr),
      pendientes: rep.facturacionesPendientes(facturas, controles, suc).filter(f => f.estado !== 'cerrado') };
  }));

  router.get('/api/reparto/envios/suc/:suc/diferencias.csv', (req, res) => {
    try {
      const suc = req.params.suc;
      sucCentral(req, suc);
      res.attachment(`diferencias_${suc}.csv`).type('text/csv; charset=utf-8')
        .send(csvDiferencias(rep.paraRecSuc(rep.leer(RECEPCIONES_PATH).controles, suc)));
    } catch (err) { fallo(req, res, err); }
  });

  // Central fija la cantidad final de un renglón de un control cerrado (la que va al REC-SUC).
  router.post('/api/reparto/envios/ajustar', api(async (req, b) => {
    const ctx = exigirCentral(req);
    const id = enteroPositivo(b.id, 'id');
    const plu = enteroPositivo(b.plu, 'plu');
    const final = numero(b.final, 'final');
    const store = rep.leer(RECEPCIONES_PATH);
    const r = rep.ajustar(controlDe(store, id), plu, final, { usuario: quien(ctx) });
    rep.escribir(RECEPCIONES_PATH, rep.conControl(store, r.control));
    return { linea: rep.conDif(r.linea), resumen: rep.resumen(r.control) };
  }));

  // REC-SUC de la sucursal: todos sus cerrados sumados por producto. Marca exportados esos controles.
  router.post('/api/reparto/envios/exportar-recsuc', api(async (req, b) => {
    const ctx = exigirCentral(req);
    if (!esSuc(b.suc)) throw httpError(400, 'sucursal inválida');
    const store = rep.leer(RECEPCIONES_PATH);
    const cerr = rep.paraRecSuc(store.controles, b.suc);
    if (!cerr.length) throw httpError(409, 'No hay controles cerrados en esta sucursal.');
    const archivo = generarRecSuc(sucursales()[b.suc].idSucursal, rep.totalPorProducto(cerr));
    rep.escribir(RECEPCIONES_PATH, { ...store, controles: rep.marcarExportados(store.controles, cerr.map(c => c.id), { usuario: quien(ctx) }) });
    return { archivo, controles: cerr.length };
  }));

  router.post('/api/reparto/envios/procesar', api(async (req, b) => {
    const ctx = exigirCentral(req);
    if (!esSuc(b.suc)) throw httpError(400, 'sucursal inválida');
    const store = rep.leer(RECEPCIONES_PATH);
    const r = rep.procesar(store.controles, b.suc, { usuario: quien(ctx) });
    rep.escribir(RECEPCIONES_PATH, { ...store, controles: r.controles });
    return { procesados: r.ids.length };
  }));

  return router;
};
