'use strict';
// ── Control físico sucursales (E1) ─────────────────────────────────────────────
// Spec docs/specs/control_fisico_sucursales.md. Dos módulos sobre los mismos datos: 'control-fisico-central'
// (elige sucursal y fecha) y 'control-fisico' (solo su idSucursal). /api/control-fisico no tiene prefijo en
// CATALOGO_MODULOS (lo comparten los dos), así que la sesión y el módulo se chequean acá.
// Siga solo se lee. Una lista única por fecha: central la arma (borrador), la revisa y la envía; al enviar se crea
// el día de cada sucursal con el stock de ese momento. Sin envío no hay control ni cierre por error.
// El cierre automático de las 13:00 lo aplica prepararDia (al acceder) y un setInterval unref (cubre a quien no entra).
const express = require('express');
const path = require('path');
const cf = require('../lib/control_fisico');

const MOD_CENTRAL = 'control-fisico-central';
const MOD_SUCURSAL = 'sucursales'; // el control de sucursal cuelga del módulo Sucursales
const CACHE_SUCURSALES_MS = 5 * 60 * 1000;
const CHEQUEO_CIERRE_MS = 60 * 1000;
const MAX_ITEMS = 50;
const MAX_OBSERVACION = 500;
const HISTORIAL_DIAS_DEFAULT = 15;
const HISTORIAL_DIAS_MAX = 93;

function httpError(status, mensaje, extra) { return Object.assign(new Error(mensaje), { status, extra }); }

function enteroPositivo(v, campo) {
  const t = String(v ?? '').trim();
  if (!/^\d+$/.test(t) || Number(t) <= 0) throw httpError(400, `${campo} tiene que ser un entero positivo.`);
  return Number(t);
}
const idProductoDe = v => {
  const t = String(v ?? '').trim();
  if (!t || t.length > 40) throw httpError(400, 'Falta el código de producto.');
  return t;
};
const hayValor = v => v !== undefined && v !== null && v !== '';

module.exports = function crearRutasControlFisico(deps) {
  const { store, siga, sucursalesSiga, idSucursalDe, puedeAcceder, ahora = () => new Date(), sinTimer = false } = deps;
  const router = express.Router();
  const pub = (...p) => path.join(__dirname, '..', 'public', ...p);

  // ── Páginas y estáticos (el proyecto no usa express.static) ───────────────────
  router.get('/control-fisico', (_q, res) => res.sendFile(pub('control_fisico.html')));
  // Sin el permiso fino del centro, la página central manda a la de sucursal (la API igual lo rechaza).
  router.get('/control-fisico-central', (req, res) => {
    const user = req.session && req.session.user;
    if (!puedeAcceder(user, MOD_CENTRAL)) return res.redirect('/control-fisico');
    res.sendFile(pub('control_fisico_central.html'));
  });
  router.get('/css/control_fisico.css', (_q, res) => res.sendFile(pub('css', 'control_fisico.css')));
  for (const js of ['control_fisico', 'control_fisico_central', 'control_fisico_config', 'control_fisico_comun', 'control_fisico_lista', 'control_fisico_historial']) {
    router.get(`/js/${js}.js`, (_q, res) => res.sendFile(pub('js', `${js}.js`)));
  }

  const api = fn => async (req, res) => {
    try { res.json(await fn(req)); } catch (err) {
      const status = err.status || 500;
      if (status >= 500) console.error('[control-fisico]', req.method, req.originalUrl, err);
      res.status(status).json({ error: status === 500 ? 'Error interno en control físico.' : err.message, ...(err.extra || {}) });
    }
  };

  // ── Sucursales controladas: reales y activas de Siga, sin la central ──────────
  // ponytail: la central queda afuera; si también tiene que contar, sacar el filtro !s.central.
  let cacheSuc = null;
  async function sucursales() {
    if (cacheSuc && Date.now() - cacheSuc.en < CACHE_SUCURSALES_MS) return cacheSuc.lista;
    const lista = (await leerSiga(() => sucursalesSiga())).filter(s => s.activa && !s.central).map(s => ({ id: s.id, nombre: s.nombre }));
    cacheSuc = { en: Date.now(), lista };
    return lista;
  }

  // Columnas de stock de la lista central: Casa Central primero y después las sucursales controladas.
  async function columnasStock() {
    const todas = (await leerSiga(() => sucursalesSiga())).filter(s => s.activa);
    const central = todas.filter(s => s.central).map(s => ({ id: s.id, nombre: s.nombre }));
    return [...central, ...(await sucursales())];
  }

  // Stock actual de Siga por producto en central + sucursales, solo para mostrar en la central.
  // Si Siga falla devuelve columnas vacías: la pantalla se ve igual, sin esas columnas.
  async function stockColumnas(ids) {
    if (!ids.length) return { columnas: [], stock: new Map() };
    try {
      const columnas = await columnasStock();
      const stock = new Map((await siga.stockTodas(columnas.map(c => c.id), ids)).map(p => [p.idProducto, p.stocks]));
      return { columnas, stock };
    } catch (err) {
      console.error('[control-fisico] stock por sucursal falló', err);
      return { columnas: [], stock: new Map() };
    }
  }

  async function conStock(vista) {
    const { columnas, stock } = await stockColumnas(vista.productos.map(p => p.idProducto));
    return { ...vista, columnasStock: columnas, productos: vista.productos.map(p => ({ ...p, stocks: stock.get(p.idProducto) || {} })) };
  }

  async function leerSiga(fn) {
    try { return await fn(); } catch (err) {
      if (err.status) throw err;
      console.error('[control-fisico] lectura de Siga falló', err);
      throw httpError(503, 'No se pudo leer Siga. Probá de nuevo en un rato.');
    }
  }

  // ── Contexto del pedido ────────────────────────────────────────────────────────
  function contexto(req) {
    const user = req.session && req.session.user;
    if (!user) throw httpError(401, 'No autenticado');
    const esCentral = puedeAcceder(user, MOD_CENTRAL);
    if (!esCentral && !puedeAcceder(user, MOD_SUCURSAL)) throw httpError(403, 'Sin permiso para control físico.');
    return { user, usuario: user.usuario, esCentral, esAdmin: !!user.esAdmin };
  }
  const exigirCentral = ctx => { if (!ctx.esCentral) throw httpError(403, 'Solo el centro de control puede hacer esto.'); };

  // Central: la sucursal pedida o, sin ella, la propia (admin o usuario con los dos módulos en /control-fisico).
  // Sucursal: siempre la propia; en escrituras, otra = 403.
  async function sucursalDe(ctx, pedida, esEscritura) {
    const lista = await sucursales();
    let id;
    if (ctx.esCentral) {
      id = hayValor(pedida) ? enteroPositivo(pedida, 'sucursal') : Number(idSucursalDe(ctx.user));
      if (!id) throw httpError(400, 'Indicá la sucursal.');
    } else {
      id = Number(idSucursalDe(ctx.user));
      if (esEscritura && hayValor(pedida) && Number(pedida) !== id) throw httpError(403, 'Solo podés operar sobre tu sucursal.');
    }
    const suc = lista.find(s => s.id === id);
    if (!suc) throw httpError(ctx.esCentral ? 400 : 403, `La sucursal ${id} no tiene control físico.`);
    return suc;
  }

  // Central puede elegir fecha; la sucursal opera siempre sobre hoy.
  function fechaDe(ctx, pedida) {
    if (!ctx.esCentral || !hayValor(pedida)) return cf.fechaLocal(ahora());
    if (!cf.fechaValida(pedida)) throw httpError(400, 'La fecha tiene que ser AAAA-MM-DD.');
    return pedida;
  }

  // ── Archivo del día: {lista, sucursales: {[idSuc]: dia}} ──────────────────────
  const diaDe = (archivo, idSuc) => (archivo.sucursales || {})[idSuc] || null;
  async function guardarDia(fecha, idSuc, dia) {
    const a = await store.leerLista(fecha);
    await store.guardarLista(fecha, { ...a, sucursales: { ...(a.sucursales || {}), [idSuc]: dia } });
  }

  async function releerStock(idSuc, filas) {
    const stock = new Map((await siga.stockProductos(idSuc, filas.map(f => f.idProducto))).map(p => [p.idProducto, p.stock]));
    return filas.map(f => ({ ...f, stockSistema: stock.has(f.idProducto) ? stock.get(f.idProducto) : 0 }));
  }

  async function cerrarAuto(idSuc, fecha, dia) {
    let filas = dia.filas || [];
    try { filas = await releerStock(idSuc, filas); }
    catch (err) { console.error('[control-fisico] cierre automático sin releer stock', { idSuc, fecha }, err); }
    await store.evento({ tipo: 'cierre_auto', idSucursal: idSuc, fecha, usuario: 'sistema' });
    return { ...dia, filas, estado: 'error_operativo', cerradoPor: 'sistema', cerradoEn: ahora().toISOString(), reabierto: false };
  }

  // Llamar siempre dentro de store.encolar. Solo cierra: un día enviado que sigue abierto pasadas las 13:00.
  async function prepararDia(idSuc, fecha) {
    const cfg = cf.normalizarConfig(await store.leerConfig());
    const archivo = await store.leerLista(fecha);
    let dia = diaDe(archivo, idSuc);
    if (dia && dia.estado === 'abierto' && !dia.reabierto && !dia.rechazado && cf.pasoCierre(fecha, ahora())) {
      dia = await cerrarAuto(idSuc, fecha, dia);
      await guardarDia(fecha, idSuc, dia);
    }
    return { cfg, dia, lista: archivo.lista || null };
  }

  function vista(suc, fecha, cfg, dia, lista) {
    const now = ahora();
    const enviada = !!lista && lista.estado === 'enviada';
    const antesDelCierre = fecha > cf.fechaLocal(now) || cf.enHorario(fecha, now);
    const estado = dia ? dia.estado : (!enviada && antesDelCierre && cf.tocaControl(cfg, suc.id, fecha) ? 'esperando_lista' : 'sin_lista');
    return {
      fecha, sucursal: { id: suc.id, nombre: suc.nombre },
      esDiaControl: cf.esDiaControl(cfg, fecha), sinControl: cf.esSinControl(cfg, suc.id, fecha),
      enHorario: !!(dia && (dia.reabierto || dia.rechazado)) || (!!dia && cf.enHorario(fecha, now)),
      estado, reabierto: !!(dia && dia.reabierto), cerradoPor: (dia && dia.cerradoPor) || null, cerradoEn: (dia && dia.cerradoEn) || null,
      enviadoAprobacionPor: (dia && dia.enviadoAprobacionPor) || null, enviadoAprobacionEn: (dia && dia.enviadoAprobacionEn) || null,
      rechazo: (dia && dia.rechazo) || null, rechazado: !!(dia && dia.rechazado),
      proximoDiaControl: cf.proximoDiaControl(cfg, suc.id, fecha), preguntas: cfg.preguntas,
      filas: ((dia && dia.filas) || []).map(f => cf.vistaFila(f, cfg.preguntas, estado)),
    };
  }

  // Un día reabierto por admin o rechazado por la central se edita a cualquier hora hasta que se vuelva a cerrar.
  function exigirEditable(dia, fecha) {
    if (!dia) throw httpError(409, 'No hay lista de control para este día.');
    if (dia.estado === 'en_aprobacion') throw httpError(409, 'El control del día está en aprobación de la central.');
    if (dia.estado !== 'abierto') throw httpError(409, 'El control del día está cerrado.');
    if (dia.reabierto || dia.rechazado) return;
    if (!cf.enHorario(fecha, ahora())) throw httpError(409, `Fuera de horario: la carga cierra a las ${cf.HORA_CIERRE}:00.`);
  }

  const buscarFila = (dia, idProducto) => {
    const f = dia.filas.find(x => x.idProducto === idProducto);
    if (!f) throw httpError(400, `El producto ${idProducto} no está en la orden del día.`);
    return f;
  };
  const conFila = (dia, idProducto, cambios) => ({ ...dia, filas: dia.filas.map(f => (f.idProducto === idProducto ? { ...f, ...cambios } : f)) });

  // Escritura sobre el día de una sucursal: resuelve sucursal y fecha, serializa y aplica op → { dia, error? }.
  // Si op devuelve un día nuevo se guarda aunque venga con error (p. ej. cierre rechazado con stock releído).
  const escribir = (op, { central = false } = {}) => api(async req => {
    const ctx = contexto(req);
    if (central) exigirCentral(ctx);
    const b = req.body || {};
    const suc = await sucursalDe(ctx, b.sucursal, true);
    const fecha = fechaDe(ctx, b.fecha);
    return store.encolar(async () => {
      const { cfg, dia, lista } = await prepararDia(suc.id, fecha);
      const r = await op({ ctx, cfg, dia, suc, fecha, b });
      if (r.dia !== dia) await guardarDia(fecha, suc.id, r.dia);
      if (r.error) throw r.error;
      return vista(suc, fecha, cfg, r.dia, lista);
    });
  });
  const evento = (ctx, suc, fecha, tipo, datos) => store.evento({ tipo, idSucursal: suc.id, fecha, usuario: ctx.usuario, ...datos });

  // ── API: sucursal (y central sobre la sucursal elegida) ───────────────────────
  router.get('/api/control-fisico/hoy', api(async req => {
    const ctx = contexto(req);
    const suc = await sucursalDe(ctx, req.query.sucursal, false);
    const fecha = fechaDe(ctx, req.query.fecha);
    const v = await store.encolar(async () => { const { cfg, dia, lista } = await prepararDia(suc.id, fecha); return vista(suc, fecha, cfg, dia, lista); });
    // ?stock=1 (solo central): suma el stock actual de central + sucursales por fila, para el detalle.
    if (!ctx.esCentral || req.query.stock !== '1') return v;
    const { columnas, stock } = await stockColumnas(v.filas.map(f => f.idProducto));
    return { ...v, columnasStock: columnas, filas: v.filas.map(f => ({ ...f, stocks: stock.get(f.idProducto) || {} })) };
  }));

  // Solo los chats del día, para el refresco en vivo (liviano: no lee Siga ni arma la vista).
  router.get('/api/control-fisico/mensajes', api(async req => {
    const ctx = contexto(req);
    const suc = await sucursalDe(ctx, req.query.sucursal, false);
    const fecha = fechaDe(ctx, req.query.fecha);
    const dia = diaDe(await store.leerLista(fecha), suc.id);
    return { mensajes: Object.fromEntries(((dia && dia.filas) || []).map(f => [f.idProducto, cf.mensajesDe(f)])) };
  }));

  router.post('/api/control-fisico/actualizar', escribir(async ({ ctx, dia, suc, fecha, b }) => {
    exigirEditable(dia, fecha);
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > MAX_ITEMS) throw httpError(400, `Mandá entre 1 y ${MAX_ITEMS} productos.`);
    const cambios = b.items.map(it => {
      const idProducto = idProductoDe(it && it.idProducto);
      return { idProducto, contada: cf.parsearContada(it.contada, buscarFila(dia, idProducto).pesable) };
    });
    const releidas = await leerSiga(() => releerStock(suc.id, cambios.map(c => buscarFila(dia, c.idProducto))));
    const en = ahora().toISOString();
    let nuevo = dia;
    for (const c of cambios) {
      const stock = releidas.find(f => f.idProducto === c.idProducto).stockSistema;
      nuevo = conFila(nuevo, c.idProducto, { contada: c.contada, stockSistema: stock, actualizadoEn: en, actualizadoPor: ctx.usuario });
      await evento(ctx, suc, fecha, 'conteo', { idProducto: c.idProducto, contada: c.contada, stockLeido: stock });
    }
    return { dia: nuevo };
  }));

  router.post('/api/control-fisico/checklist', escribir(async ({ ctx, cfg, dia, suc, fecha, b }) => {
    exigirEditable(dia, fecha);
    const idProducto = idProductoDe(b.idProducto);
    const fila = buscarFila(dia, idProducto);
    const preguntaId = String(b.preguntaId ?? '');
    if (!cfg.preguntas.some(p => p.id === preguntaId)) throw httpError(400, 'Pregunta de checklist inexistente.');
    if (typeof b.marcado !== 'boolean') throw httpError(400, 'marcado tiene que ser true o false.');
    const dif = cf.diferencia(fila);
    if (b.marcado && (dif == null || dif === 0)) throw httpError(409, 'El checklist solo aplica a productos con diferencia.');
    const marca = b.marcado ? { usuario: ctx.usuario, fecha: ahora().toISOString() } : null;
    await evento(ctx, suc, fecha, 'checklist', { idProducto, preguntaId, marcado: b.marcado });
    return { dia: conFila(dia, idProducto, { checklist: { ...fila.checklist, [preguntaId]: marca } }) };
  }));

  // Chat por producto entre la sucursal y Stock e Inventario. Se permite con el día cerrado: no cambia
  // conteos ni estados. La sucursal solo escribe en su día de hoy (fechaDe/sucursalDe lo fuerzan).
  router.post('/api/control-fisico/mensaje', escribir(async ({ ctx, dia, suc, fecha, b }) => {
    if (!dia) throw httpError(409, 'No hay lista de control para este día.');
    const idProducto = idProductoDe(b.idProducto);
    const f = buscarFila(dia, idProducto);
    const texto = String(b.texto ?? '').trim();
    if (!texto) throw httpError(400, 'Escribí un mensaje.');
    if (texto.length > MAX_OBSERVACION) throw httpError(400, `El mensaje admite hasta ${MAX_OBSERVACION} caracteres.`);
    // La página central siempre manda sucursal; la de sucursal nunca (un admin ahí escribe como sucursal).
    const lado = ctx.esCentral && b.sucursal != null ? 'central' : 'sucursal';
    await evento(ctx, suc, fecha, 'mensaje', { idProducto, texto, lado });
    const mensaje = { texto, usuario: ctx.usuario, lado, fecha: ahora().toISOString() };
    return { dia: conFila(dia, idProducto, { mensajes: [...(f.mensajes || []), mensaje] }) };
  }));

  router.post('/api/control-fisico/cerrar', escribir(async ({ ctx, cfg, dia, suc, fecha }) => {
    exigirEditable(dia, fecha);
    const filas = await leerSiga(() => releerStock(suc.id, dia.filas));
    const releido = { ...dia, filas };
    const faltantes = cf.faltantesCierre(filas, cfg.preguntas);
    if (faltantes.length) return { dia: releido, error: httpError(409, 'Hay diferencias sin checklist completo.', { faltantes }) };
    await evento(ctx, suc, fecha, 'cierre', { stock: filas.map(f => ({ idProducto: f.idProducto, stock: f.stockSistema, contada: f.contada })) });
    // El cierre de la sucursal pasa a aprobación de la central; el cierre final es POST /aprobar.
    return { dia: { ...releido, estado: 'en_aprobacion', enviadoAprobacionPor: ctx.usuario, enviadoAprobacionEn: ahora().toISOString(), reabierto: false, rechazado: false } };
  }));

  const exigirEnAprobacion = dia => {
    if (!dia) throw httpError(409, 'Esta sucursal no tuvo control ese día.');
    if (dia.estado !== 'en_aprobacion') throw httpError(409, 'El día no está en aprobación.');
  };

  router.post('/api/control-fisico/aprobar', escribir(async ({ ctx, dia, suc, fecha }) => {
    exigirEnAprobacion(dia);
    await evento(ctx, suc, fecha, 'aprobar', {});
    return { dia: { ...dia, estado: 'cerrado', cerradoPor: ctx.usuario, cerradoEn: ahora().toISOString(), rechazado: false, rechazo: null } };
  }, { central: true }));

  router.post('/api/control-fisico/rechazar', escribir(async ({ ctx, dia, suc, fecha, b }) => {
    exigirEnAprobacion(dia);
    const motivo = String(b.motivo ?? '').trim();
    if (!motivo || motivo.length > MAX_OBSERVACION) throw httpError(400, `Indicá el motivo del rechazo (hasta ${MAX_OBSERVACION} caracteres).`);
    await evento(ctx, suc, fecha, 'rechazar', { motivo });
    return { dia: { ...dia, estado: 'abierto', rechazado: true, rechazo: { motivo, usuario: ctx.usuario, fecha: ahora().toISOString() } } };
  }, { central: true }));

  router.post('/api/control-fisico/reabrir', escribir(async ({ ctx, dia, suc, fecha }) => {
    if (!ctx.esAdmin) throw httpError(403, 'Solo un administrador puede reabrir un día.');
    if (!dia) throw httpError(409, 'Esta sucursal no tuvo control ese día.');
    if (dia.estado === 'abierto') throw httpError(409, 'El día no está cerrado.'); // cerrado, error_operativo o en_aprobacion
    await evento(ctx, suc, fecha, 'reabrir', { estadoAnterior: dia.estado });
    return { dia: { ...dia, estado: 'abierto', reabierto: true, reabiertoPor: ctx.usuario, reabiertoEn: ahora().toISOString(), cerradoPor: null, cerradoEn: null } };
  }, { central: true }));

  // ── API: lista única (central) ─────────────────────────────────────────────────
  async function generarLista(cfg, asignados) {
    const ids = (await sucursales()).map(s => s.id);
    const productos = await leerSiga(() => siga.stockTodas(ids));
    const r = cf.armarLista({ asignados, productos, vistos: await store.leerVistos(), cantidad: cfg.cantidad });
    return { estado: 'borrador', productos: r.productos, vuelta: r.vuelta, creadaEn: ahora().toISOString(), enviadaPor: null, enviadaEn: null };
  }

  // Sin lista: se arma el borrador si la fecha es hoy o futura y es día de control.
  async function obtenerLista(fecha, cfg, archivo) {
    if (archivo.lista || fecha < cf.fechaLocal(ahora()) || !cf.hayControl(cfg, fecha)) return archivo;
    const lista = await generarLista(cfg, []);
    await store.evento({ tipo: 'lista_generada', fecha, usuario: 'sistema', productos: lista.productos.map(p => p.idProducto) });
    return { ...archivo, lista };
  }

  function vistaLista(fecha, cfg, lista) {
    const motivo = cf.motivoNoEnvio(cfg, fecha, lista, ahora());
    return {
      fecha, estado: lista ? lista.estado : 'sin_control',
      esDiaControl: cf.esDiaControl(cfg, fecha), sinControl: cf.sinControlGlobal(cfg, fecha), cantidad: cfg.cantidad,
      enviadaPor: (lista && lista.enviadaPor) || null, enviadaEn: (lista && lista.enviadaEn) || null,
      puedeEnviar: !motivo, motivoNoEnvio: motivo,
      productos: ((lista && lista.productos) || []).map(p => ({
        idProducto: p.idProducto, plu: p.plu, nombre: p.nombre, pesable: !!p.pesable, origen: p.origen,
        sucursalesNegativas: p.sucursalesNegativas || 0, negativoTotal: p.negativoTotal || 0,
      })),
    };
  }

  const exigirBorrador = lista => {
    if (!lista) throw httpError(409, 'No hay lista para ese día.');
    if (lista.estado !== 'borrador') throw httpError(409, 'La lista ya fue enviada: no se puede editar.');
  };

  // Escritura sobre la lista de una fecha: op(archivo con lista ya obtenida) → archivo nuevo (se guarda si cambió).
  const escribirLista = op => api(async req => {
    const ctx = contexto(req);
    exigirCentral(ctx);
    const b = req.body || {};
    const fecha = fechaDe(ctx, b.fecha);
    return store.encolar(async () => {
      const cfg = cf.normalizarConfig(await store.leerConfig());
      const leido = await store.leerLista(fecha);
      const archivo = await obtenerLista(fecha, cfg, leido);
      const nuevo = await op({ ctx, cfg, fecha, b, archivo, lista: archivo.lista || null });
      if (nuevo !== leido) await store.guardarLista(fecha, nuevo);
      return vistaLista(fecha, cfg, nuevo.lista);
    }).then(conStock);
  });
  const eventoLista = (ctx, fecha, tipo, datos) => store.evento({ tipo, fecha, usuario: ctx.usuario, ...datos });

  router.get('/api/control-fisico/lista', api(async req => {
    const ctx = contexto(req);
    exigirCentral(ctx);
    const fecha = fechaDe(ctx, req.query.fecha);
    return store.encolar(async () => {
      const cfg = cf.normalizarConfig(await store.leerConfig());
      const leido = await store.leerLista(fecha);
      const archivo = await obtenerLista(fecha, cfg, leido);
      if (archivo !== leido) await store.guardarLista(fecha, archivo);
      return vistaLista(fecha, cfg, archivo.lista || null);
    }).then(conStock);
  }));

  router.post('/api/control-fisico/lista/regenerar', escribirLista(async ({ ctx, cfg, fecha, archivo, lista }) => {
    exigirBorrador(lista);
    const nueva = await generarLista(cfg, lista.productos.filter(p => p.origen === 'asignado'));
    await eventoLista(ctx, fecha, 'lista_regenerada', { productos: nueva.productos.map(p => p.idProducto) });
    return { ...archivo, lista: { ...nueva, creadaEn: lista.creadaEn } };
  }));

  router.post('/api/control-fisico/asignar', escribirLista(async ({ ctx, fecha, b, archivo, lista }) => {
    exigirBorrador(lista);
    const idProducto = idProductoDe(b.idProducto);
    if (lista.productos.some(p => p.idProducto === idProducto)) throw httpError(409, 'El producto ya está en la lista.');
    const ids = (await sucursales()).map(s => s.id);
    const [p] = await leerSiga(() => siga.stockTodas(ids, [idProducto]));
    if (!p) throw httpError(404, 'Producto no encontrado o inactivo en Siga.');
    const productos = lista.productos;
    const ultimoAsignado = productos.map(x => x.origen).lastIndexOf('asignado');
    const nuevos = [...productos.slice(0, ultimoAsignado + 1), cf.itemLista(p, 'asignado'), ...productos.slice(ultimoAsignado + 1)];
    await eventoLista(ctx, fecha, 'asignar', { idProducto });
    return { ...archivo, lista: { ...lista, productos: nuevos } };
  }));

  router.post('/api/control-fisico/quitar', escribirLista(async ({ ctx, fecha, b, archivo, lista }) => {
    exigirBorrador(lista);
    const idProducto = idProductoDe(b.idProducto);
    if (!lista.productos.some(p => p.idProducto === idProducto)) throw httpError(409, 'El producto no está en la lista.');
    await eventoLista(ctx, fecha, 'quitar', { idProducto });
    return { ...archivo, lista: { ...lista, productos: lista.productos.filter(p => p.idProducto !== idProducto) } };
  }));

  // Enviar: crea el día de cada sucursal (salvo sinControl de esa sucursal) con su stock de Siga de ahora.
  // Todo se lee antes de escribir; si Siga falla no se guarda nada. Si falla guardar la lista tras los vistos,
  // solo se pierden de la vuelta los productos al azar de esta lista.
  router.post('/api/control-fisico/lista/enviar', escribirLista(async ({ ctx, cfg, fecha, archivo, lista }) => {
    const motivo = cf.motivoNoEnvio(cfg, fecha, lista, ahora());
    if (motivo) throw httpError(409, motivo);
    const sucs = (await sucursales()).filter(s => !cf.esSinControl(cfg, s.id, fecha));
    const ids = lista.productos.map(p => p.idProducto);
    const stock = new Map((await leerSiga(() => siga.stockTodas(sucs.map(s => s.id), ids))).map(p => [p.idProducto, p.stocks]));
    const en = ahora().toISOString();
    const dias = Object.fromEntries(sucs.map(s => [s.id, {
      estado: 'abierto', abiertoEn: en,
      filas: lista.productos.map(p => cf.filaNueva({ ...p, stock: (stock.get(p.idProducto) || {})[s.id] ?? 0 }, p.origen)),
    }]));
    const nuevo = { ...archivo, lista: { ...lista, estado: 'enviada', enviadaPor: ctx.usuario, enviadaEn: en }, sucursales: dias };
    await store.guardarVistos(cf.aplicarVuelta(await store.leerVistos(), lista.vuelta, ids));
    await eventoLista(ctx, fecha, 'lista_enviada', { productos: ids, sucursales: sucs.map(s => s.id) });
    return nuevo;
  }));

  router.get('/api/control-fisico/panel', api(async req => {
    const ctx = contexto(req);
    exigirCentral(ctx);
    const fecha = fechaDe(ctx, req.query.fecha);
    const filas = [];
    let lista = null;
    for (const suc of await sucursales()) {
      const r = await store.encolar(() => prepararDia(suc.id, fecha));
      lista = r.lista;
      const v = vista(suc, fecha, r.cfg, r.dia, r.lista);
      filas.push({ id: suc.id, nombre: suc.nombre, esDiaControl: v.esDiaControl, sinControl: v.sinControl, estado: v.estado,
        ...cf.resumenFilas((r.dia && r.dia.filas) || [], r.cfg.preguntas, v.estado), cerradoEn: v.cerradoEn,
        enviadoAprobacionPor: v.enviadoAprobacionPor, enviadoAprobacionEn: v.enviadoAprobacionEn });
    }
    if (!filas.length) lista = (await store.leerLista(fecha)).lista || null;
    return {
      fecha, lista: { estado: lista ? lista.estado : 'sin_control', enviadaEn: (lista && lista.enviadaEn) || null, total: lista ? lista.productos.length : 0 },
      sucursales: filas, pendientesAprobacion: filas.filter(f => f.estado === 'en_aprobacion').length,
    };
  }));

  // Días cerrados (aprobados) o en error operativo, leídos de listas/AAAA-MM-DD.json del rango.
  router.get('/api/control-fisico/historial', api(async req => {
    const ctx = contexto(req);
    exigirCentral(ctx);
    const hoy = cf.fechaLocal(ahora());
    const hasta = hayValor(req.query.hasta) ? req.query.hasta : hoy;
    const desde = hayValor(req.query.desde) ? req.query.desde : cf.sumarDias(hasta, -(HISTORIAL_DIAS_DEFAULT - 1));
    if (!cf.fechaValida(desde) || !cf.fechaValida(hasta)) throw httpError(400, 'desde y hasta tienen que ser AAAA-MM-DD.');
    if (desde > hasta) throw httpError(400, 'desde no puede ser posterior a hasta.');
    if (cf.sumarDias(desde, HISTORIAL_DIAS_MAX - 1) < hasta) throw httpError(400, `El rango admite hasta ${HISTORIAL_DIAS_MAX} días.`);
    const lista = await sucursales();
    const filtro = hayValor(req.query.sucursal) ? (await sucursalDe(ctx, req.query.sucursal, false)).id : null;
    const cfg = cf.normalizarConfig(await store.leerConfig());
    const dias = [];
    for (const fecha of (await store.fechasConLista()).filter(f => f >= desde && f <= hasta)) {
      for (const [id, dia] of Object.entries((await store.leerLista(fecha)).sucursales || {})) {
        if (dia.estado !== 'cerrado' && dia.estado !== 'error_operativo') continue;
        if (filtro && Number(id) !== filtro) continue;
        const s = lista.find(x => x.id === Number(id));
        const r = cf.resumenFilas(dia.filas || [], cfg.preguntas, dia.estado);
        dias.push({
          fecha, sucursal: { id: Number(id), nombre: s ? s.nombre : `Sucursal ${id}` }, estado: dia.estado,
          cerradoPor: dia.cerradoPor || null, cerradoEn: dia.cerradoEn || null,
          total: r.total, ok: r.ok, conDiferencia: r.pendientes + r.revisadas, revisadas: r.revisadas,
        });
      }
    }
    dias.sort((a, b) => b.fecha.localeCompare(a.fecha) || a.sucursal.nombre.localeCompare(b.sucursal.nombre, 'es'));
    return { dias };
  }));

  router.get('/api/control-fisico/buscar-producto', api(async req => {
    exigirCentral(contexto(req));
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return [];
    if (q.length > 60) throw httpError(400, 'La búsqueda admite hasta 60 caracteres.');
    return leerSiga(() => siga.buscar(q));
  }));

  router.get('/api/control-fisico/config', api(async req => {
    exigirCentral(contexto(req));
    return cf.normalizarConfig(await store.leerConfig());
  }));

  router.post('/api/control-fisico/config', api(async req => {
    const ctx = contexto(req);
    exigirCentral(ctx);
    const cfg = cf.validarConfig(req.body);
    await store.encolar(() => store.guardarConfig(cfg));
    await store.evento({ tipo: 'config', usuario: ctx.usuario, config: cfg });
    return cfg;
  }));

  // ── Cierre automático (13:00) ──────────────────────────────────────────────────
  // Solo días enviados que quedaron abiertos. Al arrancar revisa todas las fechas pasadas con archivo
  // (server apagado a las 13:00); después, hoy una vez pasadas las 13:00.
  // ponytail: el barrido de arranque lee todos los archivos de listas/; acotar por fecha si crecen mucho.
  let cerradoAutoHoy = null, pasadosRevisados = false;
  async function chequearCierres() {
    const now = ahora(), hoy = cf.fechaLocal(now);
    const pendientes = pasadosRevisados ? [] : (await store.fechasConLista()).filter(f => f < hoy);
    if (cf.pasoCierre(hoy, now) && cerradoAutoHoy !== hoy) pendientes.push(hoy);
    for (const fecha of pendientes) {
      const dias = (await store.leerLista(fecha)).sucursales || {};
      for (const [id, dia] of Object.entries(dias)) {
        if (dia.estado === 'abierto' && !dia.reabierto && !dia.rechazado) await store.encolar(() => prepararDia(Number(id), fecha));
      }
    }
    pasadosRevisados = true;
    if (pendientes.includes(hoy)) cerradoAutoHoy = hoy;
  }
  const chequearConLog = () => chequearCierres().catch(err => console.error('[control-fisico] cierre automático falló', err));
  if (!sinTimer) {
    setTimeout(chequearConLog, 30 * 1000).unref();
    setInterval(chequearConLog, CHEQUEO_CIERRE_MS).unref();
  }

  router.chequearCierres = chequearCierres; // para tests
  return router;
};
