'use strict';
const express = require('express');
const path = require('path');
const rep = require('../lib/reparto');
const viajes = require('../lib/viajes');
const { generarRecSuc, csvDiferencias } = require('../lib/reparto_recsuc');

// ── Control de repartos por facturación (2026-12-09) ──────────────────────────
// Sucursal (/sucursales/recepcion): lista las COTIZACION de Central a su sucursal entre su último
// REC-SUC y hoy (lo que falta recepcionar),
// elige una, la controla (escaneo o tilde) y la cierra. Central (/reparto/envios, permiso
// 'reparto-central'): ve solo los controles cerrados, por sucursal; ajusta la cantidad final y baja
// un REC-SUC por sucursal → quedan "pendientes de cargar en Siga" → a mano pasan a cerrados.
// Siga solo lectura.
const PERMISO_CENTRAL = 'reparto-central';
const CODIGO_RE = /^[0-9A-Za-z._-]{1,40}$/;
const COMPROBANTE_RE = /^[A-Za-z0-9]{0,3}-\d{4}-\d{8}$/;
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

  // Pendientes de recepcionar = COTIZACION entre el último REC-SUC de la sucursal y hoy.
  async function facturasDe(suc) {
    const desde = (await siga.ultimoRecSuc())[suc] || null;
    return { desde, facturas: desde ? ((await siga.facturasDesde({ [suc]: desde }))[suc] || []) : [] };
  }
  // Lee Siga y suma a la lista completa abierta de la sucursal las facturaciones nuevas y los controles
  // por facturación abiertos (esos salen del store: su GET por id pasa a 404) (escribe solo
  // si cambió). Después del await todo es sync: leer-modificar-escribir sin carreras.
  async function alDia(suc) {
    const { desde, facturas } = await facturasDe(suc);
    const store = rep.leer(RECEPCIONES_PATH);
    const lista = store.controles.find(c => c.suc === suc && c.tipo === 'lista' && c.estado === 'abierto');
    const nueva = lista && rep.sumarALista(lista, facturas, store.controles, desde);
    if (!lista || nueva === lista) return { desde, facturas, store };
    const s = rep.conLista(store, nueva);   // saca los controles por facturación que absorbió
    rep.escribir(RECEPCIONES_PATH, s);
    return { desde, facturas, store: s };
  }
  // Control por id; si es una lista abierta, antes se le suman las facturaciones nuevas.
  async function controlAlDia(id, ctx) {
    const c = controlDe(rep.leer(RECEPCIONES_PATH), id, ctx);
    if (c.tipo !== 'lista' || c.estado !== 'abierto') return c;
    return controlDe((await alDia(c.suc)).store, id, ctx);
  }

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
    const { desde, facturas, store } = await alDia(suc);
    return { suc, desde, facturaciones: rep.facturacionesPendientes(facturas, store.controles, suc, desde),
      ...(ctx.esAdmin ? { sucursales: await listaSucursales() } : {}) };
  }));

  router.get('/api/reparto/control/:id', api(async req => {
    const c = await controlAlDia(enteroPositivo(req.params.id, 'id'), contexto(req));
    return { control: c, resumen: rep.resumen(c) };
  }));

  // Lista completa: un solo control con todas las facturaciones sin controlar de la sucursal.
  router.post('/api/reparto/control/abrir-lista', api(async (req, b) => {
    const ctx = contexto(req);
    const suc = sucObjetivo(ctx, b.suc);
    if (!suc) throw httpError(400, 'No hay sucursales de reparto configuradas.');
    const { desde, facturas } = await facturasDe(suc);
    const r = rep.abrirLista(rep.leer(RECEPCIONES_PATH), { suc, idSucursal: sucursales()[suc].idSucursal, facturas, desde, usuario: quien(ctx) });   // sin await
    rep.escribir(RECEPCIONES_PATH, r.store);
    return { control: r.control, resumen: rep.resumen(r.control) };
  }));

  router.post('/api/reparto/control/abrir', api(async (req, b) => {
    const ctx = contexto(req);
    const suc = sucObjetivo(ctx, b.suc);
    if (!suc) throw httpError(400, 'No hay sucursales de reparto configuradas.');
    const comprobante = String(b.comprobante || '');
    if (!COMPROBANTE_RE.test(comprobante)) throw httpError(400, 'comprobante inválido');
    const factura = (await facturasDe(suc)).facturas.find(f => f.comprobante === comprobante);
    if (!factura) throw httpError(404, `La facturación ${comprobante} no está pendiente para ${suc}.`);
    const store = rep.leer(RECEPCIONES_PATH);   // sin await desde acá
    // Con lista abierta no se abre suelto: se sumaría a la lista y el control suelto daría 404 a mitad de trabajo.
    if (store.controles.some(c => c.suc === suc && c.tipo === 'lista' && c.estado === 'abierto'))
      throw httpError(409, 'Hay una lista completa abierta: esta facturación se suma a ella.');
    const r = rep.abrir(store, { suc, idSucursal: sucursales()[suc].idSucursal, factura, usuario: quien(ctx) });   // sin await
    rep.escribir(RECEPCIONES_PATH, r.store);
    return { control: r.control, resumen: rep.resumen(r.control) };
  }));

  router.post('/api/reparto/control/linea', api(async (req, b) => {
    const ctx = contexto(req);
    const id = enteroPositivo(b.id, 'id');
    const plu = enteroPositivo(b.plu, 'plu');
    if (!['tildar', 'corregir', 'faltante'].includes(b.accion)) throw httpError(400, "accion debe ser 'tildar', 'corregir' o 'faltante'");
    const recibido = b.accion === 'corregir' ? numero(b.recibido, 'recibido') : null;
    const store = rep.leer(RECEPCIONES_PATH);
    const c = controlDe(store, id, ctx);
    const cant = b.accion === 'faltante' && b.cant != null ? numero(b.cant, 'cant') : null;
    const r = b.accion === 'corregir' ? rep.corregir(c, plu, recibido)
      : b.accion === 'faltante' ? rep.faltante(c, plu, cant) : rep.tildar(c, plu);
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
    const id = enteroPositivo(b.id, 'id');
    await controlAlDia(id, ctx);   // lista: lo facturado después entra antes de cerrar (y queda sin revisar)
    const store = rep.leer(RECEPCIONES_PATH);
    const control = rep.cerrar(controlDe(store, id, ctx), { usuario: quien(ctx) });
    rep.escribir(RECEPCIONES_PATH, rep.conControl(store, control));
    return { control, resumen: rep.resumen(control) };
  }));

  // Lista completa → un control por comprobante, con lo cargado repartido por antigüedad.
  router.post('/api/reparto/control/separar', api(async (req, b) => {
    const ctx = contexto(req);
    const id = enteroPositivo(b.id, 'id');
    const store = rep.leer(RECEPCIONES_PATH);   // sin await
    controlDe(store, id, ctx);
    const r = rep.separarLista(store, id, { usuario: quien(ctx) });
    rep.escribir(RECEPCIONES_PATH, r.store);
    return { controles: r.controles.map(rep.resumenControl) };
  }));

  // ── Central: control de envíos ──────────────────────────────────────────────
  // Solo controles cerrados, por sucursal: listos para el REC-SUC y pendientes de cargar en Siga.
  const conDetalle = c => ({ ...c, lineas: c.lineas.map(rep.conDif), resumen: rep.resumen(c) });
  router.get('/api/reparto/envios', api(async req => {
    exigirCentral(req);
    const controles = rep.leer(RECEPCIONES_PATH).controles;
    const lista = (await listaSucursales()).map(s => {
      const listos = rep.paraRecSuc(controles, s.suc);
      const pendientes = rep.pendientesSiga(controles, s.suc);
      return { ...s, listos: listos.map(conDetalle), productos: rep.totalPorProducto(listos), pendientes: pendientes.map(conDetalle) };
    }).filter(s => s.listos.length || s.pendientes.length);
    return { sucursales: lista };
  }));

  // Historial de lo recepcionado (cerrados y cargados en Siga), por sucursal o todas; q busca un
  // producto por PLU o nombre en todo el historial.
  router.get('/api/reparto/envios/historial', api(async req => {
    exigirCentral(req);
    const suc = req.query.suc || null;
    if (suc && !esSuc(suc)) throw httpError(400, 'sucursal inválida');
    const q = String(req.query.q || '').slice(0, 60);
    return { ...rep.historial(rep.leer(RECEPCIONES_PATH).controles, { suc, q }), sucursales: await listaSucursales() };
  }));

  router.get('/api/reparto/envios/suc/:suc/diferencias.csv', (req, res) => {
    try {
      const suc = req.params.suc;
      exigirCentral(req);
      if (!esSuc(suc)) throw httpError(400, 'sucursal inválida');
      const c = rep.leer(RECEPCIONES_PATH).controles;
      res.attachment(`diferencias_${suc}.csv`).type('text/csv; charset=utf-8')
        .send(csvDiferencias([...rep.paraRecSuc(c, suc), ...rep.pendientesSiga(c, suc)]));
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

  // REC-SUC de la sucursal: sus cerrados listos sumados por producto. Pasan a pendientes de cargar en Siga.
  router.post('/api/reparto/envios/exportar-recsuc', api(async (req, b) => {
    const ctx = exigirCentral(req);
    if (!esSuc(b.suc)) throw httpError(400, 'sucursal inválida');
    const store = rep.leer(RECEPCIONES_PATH);
    const cerr = rep.paraRecSuc(store.controles, b.suc);
    if (!cerr.length) throw httpError(409, 'No hay controles cerrados nuevos para el REC-SUC en esta sucursal.');
    const archivo = generarRecSuc(sucursales()[b.suc].idSucursal, rep.totalPorProducto(cerr));
    rep.escribir(RECEPCIONES_PATH, { ...store, controles: rep.marcarExportados(store.controles, cerr.map(c => c.id), { usuario: quien(ctx) }) });
    return { archivo, controles: cerr.length };
  }));

  // Ya cargado en Siga: los pendientes de la sucursal pasan a cerrados (salen de la lista).
  router.post('/api/reparto/envios/procesar', api(async (req, b) => {
    const ctx = exigirCentral(req);
    if (!esSuc(b.suc)) throw httpError(400, 'sucursal inválida');
    const store = rep.leer(RECEPCIONES_PATH);
    const r = rep.procesar(store.controles, b.suc, { usuario: quien(ctx) });
    rep.escribir(RECEPCIONES_PATH, { ...store, controles: r.controles });
    return { procesados: r.ids.length };
  }));

  // ── Viajes: ruta y horarios de cada viaje (Central, permiso reparto-central) ──
  const VIAJES_PATH = path.join(DATA_DIR, 'viajes.json');
  const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
  // En vivo: cada alta/cambio/baja avisa la fecha tocada; las pantallas abiertas en ese día la vuelven a pedir.
  const viajesSubs = new Set();
  const avisarViajes = fecha => { for (const r of viajesSubs) r.write(`data: ${JSON.stringify({ fecha })}\n\n`); };

  router.get('/reparto/viajes', (req, res, next) => (esCentral(req) ? next()
    : res.status(403).send('Sin permiso para los viajes de reparto.')), enviar('reparto_viajes.html'));

  router.get('/api/reparto/viajes', api(async req => {
    exigirCentral(req);
    const fecha = String(req.query.fecha || '');
    if (!FECHA_RE.test(fecha)) throw httpError(400, 'fecha inválida (AAAA-MM-DD)');
    const store = viajes.leer(VIAJES_PATH);
    return { fecha, viajes: viajes.delDia(store, fecha), sucursales: await listaSucursales(), ...viajes.sugerencias(store) };
  }));

  router.get('/api/reparto/viajes/stream', (req, res) => {
    if (!esCentral(req)) return res.status(403).end();
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.flushHeaders();
    viajesSubs.add(res);
    // Sin tráfico, un proxy o el navegador cortan la conexión a los pocos minutos.
    const latido = setInterval(() => res.write(': latido\n\n'), 25000);
    req.on('close', () => { clearInterval(latido); viajesSubs.delete(res); });
  });

  router.post('/api/reparto/viajes/guardar', api(async (req, b) => {
    const ctx = exigirCentral(req);
    const id = b.id == null ? null : enteroPositivo(b.id, 'id');
    const nombres = Object.fromEntries((await listaSucursales()).map(s => [s.suc, s.nombre]));
    const datos = viajes.normalizar(b, { esSuc, nombreSuc: k => nombres[k] || k });
    const r = viajes.guardar(viajes.leer(VIAJES_PATH), datos, { id, usuario: quien(ctx) });
    viajes.escribir(VIAJES_PATH, r.store);
    avisarViajes(r.viaje.fecha);
    return { viaje: r.viaje };
  }));

  router.post('/api/reparto/viajes/borrar', api(async (req, b) => {
    exigirCentral(req);
    const id = enteroPositivo(b.id, 'id');
    const store = viajes.leer(VIAJES_PATH);
    viajes.escribir(VIAJES_PATH, viajes.borrar(store, id));
    avisarViajes(store.viajes.find(v => v.id === id).fecha);
    return {};
  }));

  return router;
};
