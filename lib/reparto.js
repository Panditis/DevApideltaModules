'use strict';
// Control de repartos por facturación (2026-12-09). Cada COTIZACION de Central a una sucursal se
// controla por separado: la sucursal abre un control de esa facturación, escanea o tilda cada
// producto y lo cierra. Central ve los cerrados, ajusta diferencias y baja un REC-SUC por sucursal
// con los cerrados listos; esos quedan "pendientes de cargar en Siga" (exportadoAt) hasta que Central
// los marca cerrados (estado 'procesado') a mano.
// Store data/recepciones.json = { seq, controles: [...] }. Funciones puras: devuelven objetos nuevos y
// nunca mutan la entrada. Los errores de negocio llevan .status (400/404/409) para la ruta.
const fs = require('fs');
const { ahoraLocal, claveFecha, escribir } = require('./preparados');
// Control por facturación abierto de antes del último REC-SUC (`desde`): quedó colgado (p.ej. de
// pruebas) y ya entró en ese REC-SUC → se oculta y la lista no lo absorbe. Sin desde no se oculta nada.
const anteriorAlCorte = (c, desde) => !!desde && !c.tipo && c.estado === 'abierto' && claveFecha(c.fecha) <= claveFecha(desde);

const r3 = x => Math.round(x * 1000) / 1000;
const httpError = (status, msg, extra) => Object.assign(new Error(msg), { status, extra });
// Cantidad que va al REC-SUC: la fijada por Central al ajustar, si no la recibida por la sucursal.
const cantFinal = l => (l.final != null ? l.final : l.recibido);

// ── Facturaciones ─────────────────────────────────────────────────────────────
// facturas = [{ comprobante, fecha, lineas: [{ plu, nombre, cant }] }] de Siga (facturasDesde) para una
// sucursal; controles = los del store. Devuelve las facturaciones no procesadas, cada una con su
// estado: 'sin_controlar' | 'abierto' | 'cerrado'. Un control abierto/cerrado se lista aunque su
// factura ya no venga de Siga (quedó antes del corte). Orden: fecha ascendente.
// Las facturas que ya están dentro de una lista no se listan sueltas: la lista aparece como una entrada.
function facturacionesPendientes(facturas, controles, suc, desde = null) {
  const deSuc = controles.filter(c => c.suc === suc && !anteriorAlCorte(c, desde));
  const porComp = new Map(deSuc.map(c => [c.comprobante, c]));
  const enLista = new Set(deSuc.flatMap(c => (c.comprobantes || []).map(x => x.comprobante)));
  const out = [];
  for (const f of facturas) {
    if (enLista.has(f.comprobante)) continue;
    const c = porComp.get(f.comprobante);
    if (c && c.estado === 'procesado') continue;
    out.push(c ? resumenControl(c) : { comprobante: f.comprobante, fecha: f.fecha, productos: f.lineas.length, estado: 'sin_controlar', controlId: null });
  }
  const vistos = new Set(facturas.map(f => f.comprobante));
  for (const c of deSuc) if (c.estado !== 'procesado' && !vistos.has(c.comprobante)) out.push(resumenControl(c));
  return out.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || String(a.comprobante).localeCompare(String(b.comprobante)));
}
function resumenControl(c) {
  return { comprobante: c.comprobante, fecha: c.fecha, productos: c.lineas.length, estado: c.estado, controlId: c.id, resumen: resumen(c),
    cerradoPor: c.cerradoPor || null, cerradoAt: c.cerradoAt || null,
    ...(c.tipo ? { tipo: c.tipo } : {}), ...(c.comprobantes ? { comprobantes: c.comprobantes } : {}) };
}

// Comprobantes de la sucursal que ya están en algún control (propio o dentro de una lista).
const tomados = (controles, suc) => new Set(controles.filter(c => c.suc === suc)
  .flatMap(c => [c.comprobante, ...(c.comprobantes || []).map(x => x.comprobante)]));

// Suma a `lineas` los renglones de las facturas (cant > 0), por PLU; orden PLU. Renglón nuevo:
// recibido = enviado (precargado). Renglón que recibe más enviado: tilde/sin tocar → se precarga de
// nuevo y vuelve a pendiente; escaneo → revisado si lo escaneado alcanza; corregir/faltante → pendiente.
function sumarLineas(lineas, facturas) {
  const m = new Map(lineas.map(l => [l.plu, l]));
  for (const f of facturas) for (const x of f.lineas || []) {
    const cant = r3(Number(x.cant) || 0);
    if (cant <= 0) continue;
    const plu = Number(x.plu);
    const l = m.get(plu);
    m.set(plu, l ? masEnviado(l, cant) : { plu, nombre: x.nombre || '', enviado: cant, recibido: cant, escaneado: 0, revisado: false, origen: null });
  }
  return [...m.values()].sort((a, b) => a.plu - b.plu);
}
function masEnviado(l, cant) {
  const enviado = r3(l.enviado + cant);
  // Tilde sobre escaneo parcial: lo escaneado manda (no se vuelve a precargar como facturado).
  const escaneo = l.origen === 'escaneo' || (l.origen === 'tilde' && l.escaneado > 0);
  return escaneo ? { ...l, enviado, revisado: l.escaneado >= enviado }
    : !l.origen || l.origen === 'tilde' ? { ...l, enviado, recibido: enviado, revisado: false, origen: null }
    : { ...l, enviado, revisado: false };
}
// Renglón sin tocar (precargado, sin revisar): al fusionar cuenta como factura nueva.
const sinTocar = l => !l.origen && !l.revisado && !l.escaneado;
// Entrada de `comprobantes` de una lista: con lo enviado por comprobante (para poder separarla).
const refComp = f => ({ comprobante: f.comprobante, fecha: f.fecha,
  lineas: sumarLineas([], [f]).map(l => ({ plu: l.plu, nombre: l.nombre, cant: l.enviado })) });
// Un control por facturación con forma de factura (cant = enviado) para refComp.
const comoFactura = c => ({ ...c, lineas: c.lineas.map(l => ({ plu: l.plu, nombre: l.nombre, cant: l.enviado })) });

// Abre el control de una facturación. 409 si ya existe (suelto o dentro de una lista); 400 si la factura no tiene productos.
function abrir(store, { suc, idSucursal, factura, usuario = null, ts = ahoraLocal() }) {
  if (tomados(store.controles, suc).has(factura.comprobante))
    throw httpError(409, `La facturación ${factura.comprobante} ya tiene un control.`);
  const lineas = sumarLineas([], [factura]);
  if (!lineas.length) throw httpError(400, 'La facturación no tiene productos para controlar.');
  const id = (Number(store.seq) || 0) + 1;
  const control = { id, suc, idSucursal, comprobante: factura.comprobante, fecha: factura.fecha, estado: 'abierto',
    creadoPor: usuario, creadoAt: ts, cerradoPor: null, cerradoAt: null, lineas };
  return { store: { ...store, seq: id, controles: [...store.controles, control] }, control };
}

// Controles por facturación (sin tipo) abiertos de la sucursal: la lista los absorbe con su progreso.
const individualesAbiertos = (controles, suc, desde) => controles.filter(c => c.suc === suc && !c.tipo && c.estado === 'abierto' && !anteriorAlCorte(c, desde));
// Fusiona renglones de controles por PLU: enviado, escaneado y recibido se suman; revisado si ambos
// lo estaban; mismo origen se conserva, distinto → 'corregir' (recibido queda fijo: tildar/faltante no lo pisan).
// Un renglón sin tocar se suma como factura nueva (masEnviado), igual que si hubiera llegado de Siga.
function fusionarLineas(...listas) {
  const m = new Map();
  for (const l of listas.flat()) {
    const a = m.get(l.plu);
    m.set(l.plu, !a ? l
      : sinTocar(l) ? masEnviado(a, l.enviado)
      : sinTocar(a) ? { ...masEnviado(l, a.enviado), nombre: l.nombre || a.nombre || '' }
      : { ...a, nombre: a.nombre || l.nombre || '', enviado: r3(a.enviado + l.enviado),
      escaneado: r3((a.escaneado || 0) + (l.escaneado || 0)), recibido: r3(a.recibido + l.recibido),
      revisado: a.revisado && l.revisado, origen: a.origen === l.origen ? a.origen : 'corregir' });
  }
  return [...m.values()];
}
const porFecha = (a, b) => String(a.fecha).localeCompare(String(b.fecha));

// Lista completa: UN control con los controles por facturación abiertos de la sucursal (con su
// progreso; salen del store) y las facturas que no están en ningún control, sumados por PLU.
// comprobante = 'LISTA-<id>', fecha = la menor. Los cerrados/procesados quedan aparte.
// 409 si ya hay una lista abierta; 400 si no hay nada para controlar.
function abrirLista(store, { suc, idSucursal, facturas, desde = null, usuario = null, ts = ahoraLocal() }) {
  if (store.controles.some(c => c.suc === suc && c.tipo === 'lista' && c.estado === 'abierto'))
    throw httpError(409, 'Ya hay una lista completa abierta en esta sucursal.');
  const abiertos = individualesAbiertos(store.controles, suc, desde);
  const ya = tomados(store.controles, suc);
  const libres = facturas.filter(f => !ya.has(f.comprobante));
  const lineas = sumarLineas(fusionarLineas(...abiertos.map(c => c.lineas)), libres);
  if (!lineas.length) throw httpError(400, 'No hay facturaciones sin controlar.');
  const id = (Number(store.seq) || 0) + 1;
  const comprobantes = [...abiertos.map(comoFactura), ...libres].map(refComp).sort(porFecha);
  const control = { id, suc, idSucursal, tipo: 'lista', comprobante: `LISTA-${id}`, fecha: comprobantes[0].fecha, comprobantes,
    estado: 'abierto', creadoPor: usuario, creadoAt: ts, cerradoPor: null, cerradoAt: null, lineas };
  return { store: { ...store, seq: id, controles: [...store.controles.filter(c => !abiertos.includes(c)), control] }, control };
}

// Suma a una lista abierta los controles por facturación abiertos de la sucursal (con su progreso) y
// las facturas que todavía no están en ningún control. Devuelve el mismo objeto si no hay nada que
// sumar (o no es una lista abierta). Para guardarla usar conLista (saca del store los absorbidos).
function sumarALista(control, facturas, controles, desde = null) {
  if (control.tipo !== 'lista' || control.estado !== 'abierto') return control;
  const abiertos = individualesAbiertos(controles, control.suc, desde);
  const ya = tomados(controles, control.suc);
  const nuevas = facturas.filter(f => !ya.has(f.comprobante) && !control.comprobantes.some(x => x.comprobante === f.comprobante));
  if (!nuevas.length && !abiertos.length) return control;
  return { ...control, comprobantes: [...control.comprobantes, ...[...abiertos.map(comoFactura), ...nuevas].map(refComp).sort(porFecha)],
    lineas: sumarLineas(fusionarLineas(control.lineas, ...abiertos.map(c => c.lineas)), nuevas) };
}
// Guarda la lista en el store y saca los controles por facturación que absorbió (nuevo store).
function conLista(store, lista) {
  const dentro = new Set(lista.comprobantes.map(x => x.comprobante));
  return { ...store, controles: store.controles
    .filter(c => !(c.suc === lista.suc && !c.tipo && dentro.has(c.comprobante)))
    .map(c => (c.id === lista.id ? lista : c)) };
}

// Reparte q entre los cupos en orden (FIFO): a cada uno min(resto, cupo); el sobrante, al último.
function fifo(q, cupos) {
  let resto = r3(q);
  const out = cupos.map(c => { const a = r3(Math.min(resto, c)); resto = r3(resto - a); return a; });
  out[out.length - 1] = r3(out[out.length - 1] + resto);
  return out;
}
// Renglón de un comprobante al separar: env = su enviado, esc/rec = su parte FIFO de lo escaneado/recibido.
// Revisado o corregir/faltante → recibido FIFO (el faltante cae en los más nuevos). Con escaneo → recibido
// = su escaneado (aunque sea 0: así la suma de recibido no cambia). Sin tocar/tilde sin escaneo → precargado.
function lineaSeparada(l, env, esc, rec) {
  const base = { plu: l.plu, nombre: l.nombre || '', enviado: env, escaneado: esc };
  if (l.revisado) return { ...base, recibido: rec, revisado: true, origen: l.origen };
  if (l.origen === 'corregir' || l.origen === 'faltante') return { ...base, recibido: rec, revisado: false, origen: l.origen };
  if (l.escaneado > 0 || l.origen === 'escaneo') return { ...base, recibido: esc, revisado: esc >= env, origen: 'escaneo' };
  return { ...base, recibido: env, revisado: false, origen: null };
}
// Vuelve de lista completa a un control por comprobante (abiertos, ids nuevos), repartiendo lo cargado
// por antigüedad: los más viejos se completan primero. La lista sale del store. 409 si no es una lista
// abierta o si es vieja (sin lo enviado por comprobante).
function separarLista(store, listaId, { usuario = null, ts = ahoraLocal() } = {}) {
  const lista = store.controles.find(c => c.id === listaId);
  if (!lista) throw httpError(404, `Control ${listaId} inexistente.`);
  if (lista.tipo !== 'lista') throw httpError(409, `El control ${listaId} no es una lista completa.`);
  exigirAbierto(lista);
  if (!lista.comprobantes.every(x => Array.isArray(x.lineas))) throw httpError(409, 'Esta lista no se puede separar.');
  const comps = [...lista.comprobantes].sort((a, b) => porFecha(a, b) || String(a.comprobante).localeCompare(String(b.comprobante)));
  const lineas = comps.map(() => []);
  // noVenia va al más nuevo que trae productos (uno sin productos no genera control).
  const ultimo = Math.max(0, comps.map(c => c.lineas.length > 0).lastIndexOf(true));
  for (const l of lista.lineas) {
    const idx = comps.map((c, i) => i).filter(i => comps[i].lineas.some(x => x.plu === l.plu));
    if (!idx.length) { lineas[ultimo].push(l); continue; }   // noVenia: al más nuevo, tal cual
    const env = idx.map(i => comps[i].lineas.find(x => x.plu === l.plu).cant);
    const esc = fifo(l.escaneado || 0, env);
    const rec = fifo(l.recibido, env);
    idx.forEach((i, k) => lineas[i].push(lineaSeparada(l, env[k], esc[k], rec[k])));
  }
  const seq = Number(store.seq) || 0;
  // Comprobante sin productos (todo cant 0): no genera control y vuelve a sin_controlar (como abrir → 400).
  const conProductos = comps.map((c, i) => ({ c, ls: lineas[i] })).filter(x => x.ls.length);
  const controles = conProductos.map(({ c, ls }, i) => ({ id: seq + i + 1, suc: lista.suc, idSucursal: lista.idSucursal, comprobante: c.comprobante,
    fecha: c.fecha, estado: 'abierto', creadoPor: usuario, creadoAt: ts, cerradoPor: null, cerradoAt: null,
    lineas: ls.sort((a, b) => a.plu - b.plu) }));
  return { store: { ...store, seq: seq + controles.length, controles: [...store.controles.filter(c => c.id !== listaId), ...controles] }, controles };
}

// ── Renglones (sucursal) ──────────────────────────────────────────────────────
function exigirAbierto(control) {
  if (control.estado !== 'abierto') throw httpError(409, `El control ${control.id} no está abierto.`);
}
function conLinea(control, plu, cambiar) {
  exigirAbierto(control);
  const i = control.lineas.findIndex(l => l.plu === Number(plu));
  if (i < 0) throw httpError(404, `El PLU ${plu} no está en la facturación.`);
  const linea = cambiar(control.lineas[i]);
  return { control: { ...control, lineas: control.lineas.map((l, j) => (j === i ? linea : l)) }, linea };
}
// Tildar confirma el recibido actual (precargado = facturado, o lo escaneado).
// Re-tildar uno ya revisado conserva su origen (faltante/corregir/escaneo): no se pierde lo ingresado.
const tildar = (control, plu) => conLinea(control, plu, l => ({ ...l, revisado: true, origen: l.revisado ? l.origen : 'tilde' }));
// Corregir fija recibido y confirma (≠ facturado → diferencia).
const corregir = (control, plu, recibido) => conLinea(control, plu, l => ({ ...l, recibido: r3(recibido), revisado: true, origen: 'corregir' }));

// Faltante: con `cant` → recibido = facturado − cant (piso 0); sin `cant` → lo no controlado falta,
// recibido = lo controlado (corregido o escaneado; 0 si nada). Siempre confirma.
const controlado = l => (l.origen === 'corregir' ? l.recibido : l.escaneado || 0);
// Con sobrante (controlado > facturado) no hay faltante: pisarlo borraría lo que sobró → 400.
const faltante = (control, plu, cant = null) => conLinea(control, plu, l => {
  if (controlado(l) > l.enviado) throw httpError(400, `${l.nombre || 'El PLU ' + l.plu} tiene sobrante: usá Corregir.`);
  return { ...l, recibido: r3(cant == null ? controlado(l) : Math.max(0, l.enviado - cant)), revisado: true, origen: 'faltante' };
});

// Escaneo: acumula; desde el primer escaneo recibido = escaneado. Llegar a lo facturado autotilda
// (aviso 'completo'); pasarse avisa 'sobra'; plu fuera de la facturación → renglón enviado 0 ('noVenia').
function escanear(control, { plu, nombre = '', cant }) {
  exigirAbierto(control);
  const i = control.lineas.findIndex(l => l.plu === Number(plu));
  const previa = i >= 0 ? control.lineas[i]
    : { plu: Number(plu), nombre, enviado: 0, recibido: 0, escaneado: 0, revisado: false, origen: null };
  const escaneado = r3(previa.escaneado + Number(cant));
  const aviso = previa.enviado === 0 ? 'noVenia'
    : escaneado === previa.enviado ? 'completo' : escaneado > previa.enviado ? 'sobra' : null;
  const linea = { ...previa, escaneado, recibido: escaneado, revisado: escaneado >= previa.enviado, origen: 'escaneo' };
  const lineas = i >= 0 ? control.lineas.map((l, j) => (j === i ? linea : l)) : [...control.lineas, linea];
  return { control: { ...control, lineas }, linea, aviso };
}

function resumen(control) {
  const ls = control.lineas;
  return { total: ls.length, revisadas: ls.filter(l => l.revisado).length,
    difs: ls.filter(l => r3(cantFinal(l) - l.enviado) !== 0).length };
}

// Cerrar: solo abierto (409) y con todo revisado (400 {pendientes}). Es el OK de la sucursal.
function cerrar(control, { usuario = null, ts = ahoraLocal() } = {}) {
  exigirAbierto(control);
  const pendientes = control.lineas.filter(l => !l.revisado).length;
  if (pendientes) throw httpError(400, `Faltan revisar ${pendientes} producto(s).`, { pendientes });
  return { ...control, estado: 'cerrado', cerradoPor: usuario, cerradoAt: ts };
}

// Reemplaza un control por id en el store (nuevo store).
const conControl = (store, control) => ({ ...store, controles: store.controles.map(c => (c.id === control.id ? control : c)) });

// ── Central ───────────────────────────────────────────────────────────────────
// Ajuste: fija la cantidad final de un renglón (va al REC-SUC). Solo cerrado y todavía sin REC-SUC
// descargado (409); PLU de la facturación (404). final == recibido borra el ajuste.
function ajustar(control, plu, final, { usuario = null, ts = ahoraLocal() } = {}) {
  if (control.estado !== 'cerrado') throw httpError(409, `Solo se ajusta un control cerrado (el ${control.id} está ${control.estado}).`);
  if (control.exportadoAt) throw httpError(409, `${control.comprobante} ya está en un REC-SUC descargado.`);
  const i = control.lineas.findIndex(l => l.plu === Number(plu));
  if (i < 0) throw httpError(404, `El PLU ${plu} no está en la facturación.`);
  const l0 = control.lineas[i];
  const { final: _f, ajustadoPor: _p, ajustadoAt: _a, ...base } = l0;
  const linea = r3(final) === r3(l0.recibido) ? base : { ...base, final: r3(final), ajustadoPor: usuario, ajustadoAt: ts };
  return { control: { ...control, lineas: control.lineas.map((l, j) => (j === i ? linea : l)) }, linea };
}
// Cerrados de la sucursal sin REC-SUC descargado: lo que entra en su próximo REC-SUC.
const paraRecSuc = (controles, suc) => controles.filter(c => c.suc === suc && c.estado === 'cerrado' && !c.exportadoAt);
// Cerrados con REC-SUC descargado: pendientes de cargar en Siga.
const pendientesSiga = (controles, suc) => controles.filter(c => c.suc === suc && c.estado === 'cerrado' && c.exportadoAt);
// Suma por producto de las cantidades finales (orden PLU). [{ plu, nombre, cant }], sin cantidades <= 0.
function totalPorProducto(controles) {
  const m = new Map();
  for (const c of controles) for (const l of c.lineas) {
    const x = m.get(l.plu) || { plu: l.plu, nombre: l.nombre || '', cant: 0 };
    m.set(l.plu, { ...x, nombre: x.nombre || l.nombre || '', cant: r3(x.cant + cantFinal(l)) });
  }
  return [...m.values()].filter(x => x.cant > 0).sort((a, b) => a.plu - b.plu);
}
// Marca exportados (REC-SUC generado) los controles indicados (nuevos objetos).
const marcarExportados = (controles, ids, { usuario = null, ts = ahoraLocal() } = {}) =>
  controles.map(c => (ids.includes(c.id) ? { ...c, exportadoPor: usuario, exportadoAt: ts } : c));
// Marcar cargado en Siga: los pendientes de cargar de la sucursal pasan a 'procesado' (salen de la
// lista). 409 si no hay REC-SUC descargado pendiente.
function procesar(controles, suc, { usuario = null, ts = ahoraLocal() } = {}) {
  const pend = pendientesSiga(controles, suc);
  if (!pend.length) throw httpError(409, 'No hay un REC-SUC descargado pendiente de cargar en esta sucursal.');
  const ids = pend.map(c => c.id);
  return { controles: controles.map(c => (ids.includes(c.id) ? { ...c, estado: 'procesado', procesadoPor: usuario, procesadoAt: ts } : c)), ids };
}
// dif = final − facturado (lo que se ajusta en Siga); difSuc = lo que contó la sucursal − facturado.
const conDif = l => ({ ...l, dif: r3(cantFinal(l) - l.enviado), difSuc: r3(l.recibido - l.enviado) });

// ── Historial (Central) ───────────────────────────────────────────────────────
// Lo recepcionado = controles cerrados por la sucursal (cerrado o ya cargado en Siga = procesado).
// Sin q: comprobantes (más recientes primero). Con q: renglones de esos comprobantes cuyo PLU es q
// (si es número) o cuyo nombre contiene q (sin mayúsculas ni acentos). Cortado en `limite`.
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
function historial(controles, { suc = null, q = '', limite = 300 } = {}) {
  const cs = controles.filter(c => (c.estado === 'cerrado' || c.estado === 'procesado') && (!suc || c.suc === suc))
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || b.id - a.id);
  const t = norm(q);
  if (!t) {
    return { total: cs.length, comprobantes: cs.slice(0, limite).map(c => ({ ...c, lineas: c.lineas.map(conDif), resumen: resumen(c) })) };
  }
  const coincide = /^\d+$/.test(t) ? l => l.plu === Number(t) : l => norm(l.nombre).includes(t);
  const lineas = cs.flatMap(c => c.lineas.filter(coincide).map(l => ({ ...conDif(l), controlId: c.id, suc: c.suc, comprobante: c.comprobante,
    fecha: c.fecha, estado: c.estado, cerradoAt: c.cerradoAt, procesadoAt: c.procesadoAt || null,
    ...(c.tipo ? { tipo: c.tipo } : {}), ...(c.comprobantes ? { comprobantes: c.comprobantes } : {}) })));
  return { total: lineas.length, lineas: lineas.slice(0, limite) };
}

// ── Persistencia ──────────────────────────────────────────────────────────────
// Igual que preparados: leer/escribir sync; la ruta hace los await antes del leer-modificar-escribir.
// Un store viejo (encargos por ventana, antes del 2026-12-09) no tiene `controles`: arranca vacío.
function leer(ruta) {
  let txt;
  try { txt = fs.readFileSync(ruta, 'utf8'); }
  catch (err) { if (err.code === 'ENOENT') return { seq: 0, controles: [] }; throw err; }
  const d = JSON.parse(txt);   // corrupto → error explícito; nunca se sobrescribe con vacío
  if (!d || typeof d !== 'object') throw new Error(`${ruta}: contenido inválido`);
  return { ...d, seq: Number(d.seq) || 0, controles: Array.isArray(d.controles) ? d.controles : [] };
}

module.exports = { cantFinal, facturacionesPendientes, abrir, abrirLista, sumarALista, conLista, separarLista, resumenControl, tildar, corregir, faltante, escanear, resumen, cerrar, conControl,
  ajustar, paraRecSuc, pendientesSiga, totalPorProducto, marcarExportados, procesar, conDif, historial, leer, escribir };
