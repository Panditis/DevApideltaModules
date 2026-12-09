'use strict';
const express = require('express');
const path = require('path');
const rep = require('../lib/reparto');
const prep = require('../lib/preparados');
const { generarRecSuc, csvDiferencias } = require('../lib/reparto_recsuc');

// ── Control de repartos E2 (spec docs/superpowers/specs/2026-12-08-control-repartos-design.md) ──
// Recepción por encargo (sucursal) y Control de carga (central, permiso 'reparto-central').
// Siga solo lectura; cerrar un encargo NO escribe en Siga. El módulo 'reparto' lo exige el guard
// por prefijo de lib/auth.js; acá se resuelve la sucursal del usuario y el permiso fino.
const PERMISO_CENTRAL = 'reparto-central';
const CODIGO_RE = /^[0-9A-Za-z._-]{1,40}$/;
const CANT_MAX = 100000;
const ESTADOS = ['abierto', 'cerrado', 'procesado'];
const DIAS_DEF = 30, DIAS_MAX = 365;

function httpError(status, msg, extra) { return Object.assign(new Error(msg), { status, extra }); }
function enteroPositivo(v, campo) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw httpError(400, `${campo} inválido`);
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

  // Solo sucursales que se reparten: T (días de cobertura) = 0 es como distribución marca las desactivadas
  // (Logia, Villa Constitución). Fuera de la lista quedan inválidas para carga, recepción y envíos.
  const sucursales = () => Object.fromEntries(Object.entries(leerJSON(DISTRIB_CONFIG_PATH, {}).sucursales || {})
    .filter(([, c]) => c.T == null || Number(c.T) > 0));
  const esSuc = suc => typeof suc === 'string' && Object.prototype.hasOwnProperty.call(sucursales(), suc);
  const usuarioDe = req => (req.session && req.session.user) || null;
  const esCentral = req => tienePermiso(usuarioDe(req), PERMISO_CENTRAL);

  // { user, esAdmin, propia }: propia = key de distribucion_config.json con el idSucursal del usuario.
  function contexto(req) {
    const user = usuarioDe(req);
    if (!user) throw httpError(401, 'Sesión requerida.');
    const id = Number(idSucursalDe(user));
    const propia = Object.entries(sucursales()).find(([, c]) => Number(c.idSucursal) === id);
    return { user, esAdmin: !!user.esAdmin, propia: propia ? propia[0] : null };
  }
  // Sucursal objetivo: admin elige con `suc` (o la propia); el resto solo la propia (ajena → 403).
  function sucObjetivo(ctx, pedida) {
    const hay = pedida !== undefined && pedida !== null && pedida !== '';
    if (hay && !esSuc(pedida)) throw httpError(400, 'sucursal inválida');
    if (ctx.esAdmin) {
      if (hay) return pedida;
      if (ctx.propia) return ctx.propia;
      throw httpError(400, 'Indicá la sucursal (suc).');
    }
    if (!ctx.propia) throw httpError(403, 'Tu usuario no tiene una sucursal de reparto asignada.');
    if (hay && pedida !== ctx.propia) throw httpError(403, 'Solo podés operar sobre tu sucursal.');
    return ctx.propia;
  }
  // Encargo por id del store, con chequeo de sucursal.
  function encargoDe(store, ctx, id) {
    const e = store.encargos.find(x => x.id === id);
    if (!e) throw httpError(404, `Encargo ${id} inexistente.`);
    if (!ctx.esAdmin && e.suc !== ctx.propia) throw httpError(403, 'Ese encargo es de otra sucursal.');
    return e;
  }
  function exigirCentral(req) {
    const ctx = contexto(req);
    if (!esCentral(req)) throw httpError(403, 'No tenés permiso para el control de carga.');
    return ctx;
  }
  // Central ve todas las sucursales: solo 404.
  function encargoCentral(store, id) {
    const e = store.encargos.find(x => x.id === id);
    if (!e) throw httpError(404, `Encargo ${id} inexistente.`);
    return e;
  }
  // Corte único (E3), igual que siga.cortePorSuc de distribución: el REC-SUC solo cuenta sin encargos.
  const cortePorSuc = async () => rep.corteProcesado(rep.leer(RECEPCIONES_PATH).encargos, await siga.ultimoRecSuc());

  // ── Páginas ─────────────────────────────────────────────────────────────────
  const enviar = archivo => (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', archivo),
    err => { if (err && !res.headersSent) res.status(404).send('No encontrado'); });
  // Central/admin → Control de envíos; sucursal → Recepción.
  // Links viejos / href del catálogo: el hub ya enlaza cada pantalla directo.
  router.get('/reparto', (req, res) => res.redirect(esCentral(req) ? '/reparto/envios' : '/reparto/recepcion'));
  router.get('/reparto/recepcion', enviar('reparto_recepcion.html'));
  router.get('/reparto/envios', (req, res, next) => (esCentral(req) ? next()
    : res.status(403).send('Sin permiso para el control de envíos.')), enviar('reparto_envios.html'));

  // ── Recepción ───────────────────────────────────────────────────────────────
  router.get('/api/reparto/encargo', api(async req => {
    const ctx = contexto(req);
    // Admin sin sucursal propia (central) y sin `suc`: arranca en la primera con cliente, para que
    // la UI reciba `sucursales` y muestre el selector. abrir/linea/cerrar siguen exigiendo `suc`.
    const porDefecto = ctx.esAdmin && !req.query.suc && !ctx.propia
      ? (Object.entries(sucursales()).find(([, c]) => c.idCliente) || [])[0]
      : undefined;
    const suc = sucObjetivo(ctx, porDefecto || req.query.suc);
    const store = rep.leer(RECEPCIONES_PATH);
    const encargo = rep.abiertoDe(store.encargos, suc);
    const rec = encargo ? {} : await siga.ultimoRecSuc();
    let disponible = null, hayNuevas = false;
    if (encargo) {
      const cot = (await siga.cotizadoDesde({ [suc]: encargo.hasta }))[suc] || {};
      hayNuevas = Object.values(cot).some(c => c.cant > 0);
    } else {
      const desde = rep.desdeEncargo(store.encargos, suc, rec[suc]);
      if (desde) {
        const cot = (await siga.cotizadoDesde({ [suc]: desde }))[suc] || {};
        const d = rep.armarEncargo(cot, await siga.productosPorPlu(Object.keys(cot).map(Number)));
        if (d) disponible = { lineas: d.lineas, desde, hasta: d.hasta };
      }
    }
    return {
      suc, encargo, resumen: encargo ? rep.resumen(encargo) : null, disponible, hayNuevas,
      ...(ctx.esAdmin ? { sucursales: Object.entries(sucursales()).map(([k, c]) => ({ suc: k, idSucursal: c.idSucursal, puedeAbrir: !!c.idCliente })) } : {}),
    };
  }));

  router.post('/api/reparto/encargo/abrir', api(async (req, b) => {
    const ctx = contexto(req);
    const suc = sucObjetivo(ctx, b.suc);
    const cfg = sucursales()[suc];
    if (!cfg.idCliente) throw httpError(400, `La sucursal ${suc} no tiene idCliente en distribucion_config.json.`);
    const store0 = rep.leer(RECEPCIONES_PATH);
    if (rep.abiertoDe(store0.encargos, suc)) throw httpError(409, 'Ya hay un encargo abierto para esta sucursal: cerralo primero.');
    const desde = rep.desdeEncargo(store0.encargos, suc, (await siga.ultimoRecSuc())[suc]);
    if (!desde) throw httpError(400, 'La sucursal no tiene REC-SUC ni encargos previos: no hay desde dónde contar.');
    const cot = (await siga.cotizadoDesde({ [suc]: desde }))[suc] || {};
    const disponible = rep.armarEncargo(cot, await siga.productosPorPlu(Object.keys(cot).map(Number)));
    const r = rep.abrir(rep.leer(RECEPCIONES_PATH), { suc, idSucursal: cfg.idSucursal, desde, disponible, usuario: ctx.user.usuario || null });   // desde acá sin await
    rep.escribir(RECEPCIONES_PATH, r.store);
    return { encargo: r.encargo };
  }));

  router.post('/api/reparto/encargo/linea', api(async (req, b) => {
    const ctx = contexto(req);
    const id = enteroPositivo(b.id, 'id');
    const plu = enteroPositivo(b.plu, 'plu');
    if (b.accion !== 'tildar' && b.accion !== 'corregir') throw httpError(400, "accion debe ser 'tildar' o 'corregir'");
    let recibido;
    if (b.accion === 'corregir') {
      recibido = Number(b.recibido);
      if (b.recibido === '' || b.recibido == null || !Number.isFinite(recibido) || recibido < 0 || recibido > CANT_MAX)
        throw httpError(400, 'recibido debe ser un número >= 0');
    }
    const store = rep.leer(RECEPCIONES_PATH);
    const e = encargoDe(store, ctx, id);
    const r = b.accion === 'tildar' ? rep.tildar(e, plu) : rep.corregir(e, plu, recibido);
    rep.escribir(RECEPCIONES_PATH, rep.conEncargo(store, r.encargo));
    return { linea: r.linea, resumen: rep.resumen(r.encargo) };
  }));

  router.post('/api/reparto/encargo/escanear', api(async (req, b) => {
    const ctx = contexto(req);
    const id = enteroPositivo(b.id, 'id');
    const codigo = String(b.codigo == null ? '' : b.codigo).trim();
    if (!CODIGO_RE.test(codigo)) throw httpError(400, 'código inválido');
    const e0 = encargoDe(rep.leer(RECEPCIONES_PATH), ctx, id);
    if (e0.estado !== 'abierto') throw httpError(409, `El encargo ${id} no está abierto.`);
    // Cantidad tipeada (2.º paso de PLU/barras); sin ella solo la etiqueta de balanza se registra directo.
    let cant = null;
    if (b.cant != null) {
      cant = Number(b.cant);
      if (b.cant === '' || !Number.isFinite(cant) || cant <= 0 || cant > CANT_MAX) throw httpError(400, 'cant debe ser un número > 0');
    }
    const prod = await siga.resolverCodigo(codigo);
    if (!prod) throw httpError(404, `Código ${codigo} desconocido.`, { desconocido: true });
    if (cant == null && !prod.balanza) return { pedirCantidad: true, plu: prod.plu, nombre: prod.nombre, sugerida: prod.cant };
    const store = rep.leer(RECEPCIONES_PATH);   // desde acá sin await
    const r = rep.escanear(encargoDe(store, ctx, id), { plu: prod.plu, nombre: prod.nombre, cant: cant ?? prod.cant });
    rep.escribir(RECEPCIONES_PATH, rep.conEncargo(store, r.encargo));
    return { linea: r.linea, aviso: r.aviso, resumen: rep.resumen(r.encargo) };
  }));

  router.post('/api/reparto/encargo/cerrar', api(async (req, b) => {
    const ctx = contexto(req);
    const id = enteroPositivo(b.id, 'id');
    const store = rep.leer(RECEPCIONES_PATH);
    const encargo = rep.cerrar(encargoDe(store, ctx, id), { usuario: ctx.user.usuario || null });
    rep.escribir(RECEPCIONES_PATH, rep.conEncargo(store, encargo));
    return { encargo, resumen: rep.resumen(encargo) };
  }));

  async function nombresSucursales() {
    if (!sucursalesSiga) return {};
    try { return Object.fromEntries((await sucursalesSiga()).map(s => [Number(s.id), String(s.nombre || '').trim()])); }
    catch (err) { console.error('[reparto] nombres de sucursal', err); return {}; }
  }

  // ── Control de envíos (E3, central) ─────────────────────────────────────────
  // Siga solo lectura: el REC-SUC se descarga y se importa a mano; "procesar" solo lo registra.
  const nombreSuc = (nomSuc, e) => nomSuc[Number(e.idSucursal)] || e.suc;
  const RANGO = { cerrado: 0, abierto: 1, procesado: 2 };

  router.get('/api/reparto/envios', api(async req => {
    exigirCentral(req);
    const { estado, suc } = req.query;
    if (estado && !ESTADOS.includes(estado)) throw httpError(400, 'estado inválido');
    if (suc && !esSuc(suc)) throw httpError(400, 'sucursal inválida');
    const dias = req.query.dias ? Number(req.query.dias) : DIAS_DEF;
    if (!Number.isInteger(dias) || dias < 1 || dias > DIAS_MAX) throw httpError(400, `dias debe ser un entero entre 1 y ${DIAS_MAX}`);
    const limite = prep.ahoraLocal(Date.now() - dias * 86400000);
    const ahora = Date.now();
    const base = rep.leer(RECEPCIONES_PATH).encargos
      .filter(e => (!suc || e.suc === suc) && (e.estado !== 'procesado' || prep.claveFecha(e.procesadoAt) >= prep.claveFecha(limite)));
    const conteos = Object.fromEntries(ESTADOS.map(s => [s, base.filter(e => e.estado === s).length]));
    const nomSuc = await nombresSucursales();
    const encargos = base.filter(e => !estado || e.estado === estado)
      .sort((a, b) => (RANGO[a.estado] - RANGO[b.estado])
        || (a.estado === 'cerrado' ? String(a.cerradoAt).localeCompare(String(b.cerradoAt)) : b.id - a.id))
      .map(e => ({ id: e.id, suc: e.suc, nombre: nombreSuc(nomSuc, e), estado: e.estado, desde: e.desde, hasta: e.hasta,
        creadoPor: e.creadoPor, cerradoPor: e.cerradoPor, cerradoAt: e.cerradoAt, antiguedadHs: rep.antiguedadHs(e, ahora),
        resumen: rep.resumen(e), devoluciones: e.devoluciones || [], exportadoAt: e.exportadoAt || null, procesadoAt: e.procesadoAt || null }));
    return { encargos, conteos, pendientes: await pendientesRecepcion(suc) };
  }));

  // Facturado sin recepcionar: por sucursal con cliente, lo cotizado desde el último corte (hasta del
  // último encargo, o REC-SUC si no tuvo) que todavía no entró en ningún encargo. Con encargo abierto
  // son cotizaciones posteriores a ese encargo (entran en el próximo).
  async function pendientesRecepcion(soloSuc) {
    const cfg = sucursales();
    const keys = Object.keys(cfg).filter(k => cfg[k].idCliente && (!soloSuc || k === soloSuc));
    if (!keys.length) return [];
    const encargosAll = rep.leer(RECEPCIONES_PATH).encargos;
    const rec = await siga.ultimoRecSuc();
    const desde = {};
    for (const k of keys) { const d = rep.desdeEncargo(encargosAll, k, rec[k]); if (d) desde[k] = d; }
    const cot = await siga.cotizadoDesde(desde);
    const plus = [...new Set(Object.values(cot).flatMap(c => Object.keys(c).map(Number)))];
    const [nombres, nomSuc] = await Promise.all([siga.productosPorPlu(plus), nombresSucursales()]);
    return Object.keys(desde).map(k => {
      const d = rep.armarEncargo(cot[k], nombres);
      if (!d) return null;
      const vivas = Object.values(cot[k]).filter(c => c.cant > 0);
      const primera = vivas.map(c => c.primera).filter(Boolean).sort((a, b) => prep.claveFecha(a).localeCompare(prep.claveFecha(b)))[0] || null;
      return { suc: k, nombre: nomSuc[Number(cfg[k].idSucursal)] || k, desde: desde[k], primera, ultima: d.hasta,
        encargoAbierto: !!rep.abiertoDe(encargosAll, k), lineas: d.lineas.map(l => ({ plu: l.plu, nombre: l.nombre, cant: l.enviado })) };
    }).filter(Boolean);
  }

  router.get('/api/reparto/envios/:id', api(async req => {
    exigirCentral(req);
    const e = encargoCentral(rep.leer(RECEPCIONES_PATH), enteroPositivo(req.params.id, 'id'));
    return { encargo: { ...e, lineas: e.lineas.map(rep.conDif) }, nombre: nombreSuc(await nombresSucursales(), e),
      resumen: rep.resumen(e), devoluciones: e.devoluciones || [], ajustes: e.ajustes || [] };
  }));

  router.get('/api/reparto/envios/:id/diferencias.csv', async (req, res) => {
    try {
      exigirCentral(req);
      const e = encargoCentral(rep.leer(RECEPCIONES_PATH), enteroPositivo(req.params.id, 'id'));
      res.attachment(`diferencias_${e.suc}_${e.id}.csv`).type('text/csv; charset=utf-8').send(csvDiferencias(e));
    } catch (err) { fallo(req, res, err); }
  });

  // Leer-modificar-escribir sync (sin await en el medio), como el resto del módulo.
  const cambiar = (req, b, fn) => {
    const ctx = exigirCentral(req);
    const id = enteroPositivo(b.id, 'id');
    const store = rep.leer(RECEPCIONES_PATH);
    const encargo = fn(store, encargoCentral(store, id), ctx.user.usuario || null);
    rep.escribir(RECEPCIONES_PATH, rep.conEncargo(store, encargo));
    return encargo;
  };
  router.post('/api/reparto/envios/devolver', api(async (req, b) => ({
    encargo: cambiar(req, b, (store, e, usuario) => rep.devolver(store.encargos, e, { motivo: b.motivo, usuario })),
  })));
  // Central fija la cantidad final de un renglón (la que va al REC-SUC).
  router.post('/api/reparto/envios/ajustar', api(async (req, b) => {
    const plu = enteroPositivo(b.plu, 'plu');
    const final = Number(b.final);
    if (b.final === '' || b.final == null || !Number.isFinite(final) || final < 0 || final > CANT_MAX)
      throw httpError(400, 'final debe ser un número >= 0');
    let linea;
    const encargo = cambiar(req, b, (_s, e, usuario) => { const r = rep.ajustar(e, plu, final, { usuario }); linea = r.linea; return r.encargo; });
    return { linea: rep.conDif(linea), resumen: rep.resumen(encargo), encargo };
  }));
  router.post('/api/reparto/envios/exportar-recsuc', api(async (req, b) => {
    const encargo = cambiar(req, b, (_s, e, usuario) => rep.marcarExportado(e, { usuario }));
    return { archivo: generarRecSuc(encargo), encargo };
  }));
  router.post('/api/reparto/envios/procesar', api(async (req, b) => ({
    encargo: cambiar(req, b, (store, e, usuario) => rep.procesar(store.encargos, e, { usuario })),
  })));

  return router;
};
