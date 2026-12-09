'use strict';
// Control de repartos E2 (spec docs/superpowers/specs/2026-12-08-control-repartos-design.md).
// Store data/recepciones.json = { seq, encargos: [...] }. Funciones puras: devuelven objetos nuevos
// y nunca mutan la entrada. Los errores de negocio llevan .status (400/404/409) para la ruta.
const fs = require('fs');
const { ahoraLocal, claveFecha, escribir } = require('./preparados');

const r3 = x => Math.round(x * 1000) / 1000;
const norm = s => String(s || '').replace('T', ' ');   // formato Siga 'YYYY-MM-DD HH:MM:SS[.mmm]' (conserva los ms)
const mayor = (a, b) => (!a ? b : !b ? a : (claveFecha(a) > claveFecha(b) ? a : b));
const httpError = (status, msg, extra) => Object.assign(new Error(msg), { status, extra });
// Cantidad que va al REC-SUC: la fijada por Central al ajustar, si no la recibida por la sucursal.
const cantFinal = l => (l.final != null ? l.final : l.recibido);

// ── Ventana ───────────────────────────────────────────────────────────────────
// E3: con encargos, desde = hasta del último encargo (cualquier estado) y el REC-SUC se ignora (un
// REC-SUC tardío no saltea cotizaciones). Sin encargos, el último REC-SUC. null = sin corte conocido.
function desdeEncargo(encargos, suc, recSuc) {
  const d = encargos.filter(e => e.suc === suc).reduce((m, e) => mayor(m, e.hasta), null) || recSuc || null;
  return d ? norm(d) : null;
}
const abiertoDe = (encargos, suc) => encargos.find(e => e.suc === suc && e.estado === 'abierto') || null;

// Corte único por sucursal (reemplaza a ultimoRecSuc como recByKey): sin encargos → REC-SUC; con alguno
// procesado → hasta del último procesado; con encargos y ninguno procesado → desde del primero.
function corteProcesado(encargos, recByKey = {}) {
  const out = { ...recByKey };
  const porSuc = {};
  for (const e of encargos) (porSuc[e.suc] = porSuc[e.suc] || []).push(e);
  for (const [suc, es] of Object.entries(porSuc)) {
    const proc = es.filter(e => e.estado === 'procesado').reduce((m, e) => mayor(m, e.hasta), null);
    const d = proc || es.reduce((p, e) => (e.id < p.id ? e : p)).desde;
    if (d) out[suc] = norm(d);
  }
  return out;
}

// Snapshot de lo cotizado en la ventana. cotSuc = cotizadoDesde(...)[suc] = { plu: { ultima, cant } }.
// hasta = `ultima` más reciente de lo incluido. null si no hay nada (cant <= 0 no entra).
function armarEncargo(cotSuc, nombres = new Map()) {
  const todas = Object.entries(cotSuc || {});
  const filas = todas.filter(([, c]) => r3(Number(c.cant) || 0) > 0);
  if (!filas.length) return null;
  const lineas = filas.map(([plu, c]) => {
    const enviado = r3(Number(c.cant));
    return { plu: Number(plu), nombre: nombres.get(Number(plu)) || '', enviado, recibido: enviado,
      escaneado: 0, revisado: false, origen: null };
  }).sort((a, b) => a.plu - b.plu);
  // hasta cubre también los plu netos <= 0 (cotización + DEV-COTIZACION que la anula): si quedaran fuera,
  // la DEV-COTIZACION posterior al hasta volvería a restar en la ventana siguiente.
  return { lineas, hasta: norm(todas.reduce((m, [, c]) => mayor(m, c.ultima), null)) };
}

// Agrega un encargo abierto al store. 409 si la sucursal ya tiene uno abierto.
function abrir(store, { suc, idSucursal, desde, disponible, usuario = null, ts = ahoraLocal() }) {
  if (abiertoDe(store.encargos, suc)) throw httpError(409, 'Ya hay un encargo abierto para esta sucursal: cerralo primero.');
  if (!disponible || !disponible.lineas.length) throw httpError(400, 'No hay cotizaciones nuevas para esta sucursal.');
  const id = (Number(store.seq) || 0) + 1;
  const encargo = { id, suc, idSucursal, estado: 'abierto', desde, hasta: disponible.hasta,
    creadoPor: usuario, creadoAt: ts, cerradoPor: null, cerradoAt: null, lineas: disponible.lineas };
  return { store: { ...store, seq: id, encargos: [...store.encargos, encargo] }, encargo };
}

// ── Renglones ─────────────────────────────────────────────────────────────────
function exigirAbierto(encargo) {
  if (encargo.estado !== 'abierto') throw httpError(409, `El encargo ${encargo.id} no está abierto.`);
}
function conLinea(encargo, plu, cambiar) {
  exigirAbierto(encargo);
  const i = encargo.lineas.findIndex(l => l.plu === Number(plu));
  if (i < 0) throw httpError(404, `El PLU ${plu} no está en el encargo.`);
  const linea = cambiar(encargo.lineas[i]);
  return { encargo: { ...encargo, lineas: encargo.lineas.map((l, j) => (j === i ? linea : l)) }, linea };
}
// Tildar confirma el recibido actual (precargado = enviado, o lo escaneado).
const tildar = (encargo, plu) => conLinea(encargo, plu, l => ({ ...l, revisado: true, origen: 'tilde' }));
// Corregir fija recibido y confirma (≠ enviado → diferencia).
const corregir = (encargo, plu, recibido) => conLinea(encargo, plu, l => ({ ...l, recibido: r3(recibido), revisado: true, origen: 'corregir' }));

// Escaneo: acumula; desde el primer escaneo recibido = escaneado. Llegar a enviado autotilda
// (aviso 'completo'); pasarse avisa 'sobra'; plu fuera del encargo → línea enviado:0 ('noVenia').
// ponytail: igualdad exacta a 3 decimales (pregunta abierta 3).
function escanear(encargo, { plu, nombre = '', cant }) {
  exigirAbierto(encargo);
  const i = encargo.lineas.findIndex(l => l.plu === Number(plu));
  const previa = i >= 0 ? encargo.lineas[i]
    : { plu: Number(plu), nombre, enviado: 0, recibido: 0, escaneado: 0, revisado: false, origen: null };
  const escaneado = r3(previa.escaneado + Number(cant));
  const aviso = previa.enviado === 0 ? 'noVenia'
    : escaneado === previa.enviado ? 'completo' : escaneado > previa.enviado ? 'sobra' : null;
  const linea = { ...previa, escaneado, recibido: escaneado, revisado: escaneado >= previa.enviado, origen: 'escaneo' };
  const lineas = i >= 0 ? encargo.lineas.map((l, j) => (j === i ? linea : l)) : [...encargo.lineas, linea];
  return { encargo: { ...encargo, lineas }, linea, aviso };
}

function resumen(encargo) {
  const ls = encargo.lineas;
  return { total: ls.length, revisadas: ls.filter(l => l.revisado).length,
    difs: ls.filter(l => r3(cantFinal(l) - l.enviado) !== 0).length };
}

// Cerrar: solo abierto (409) y con todo revisado (400 {pendientes}). No toca Siga.
function cerrar(encargo, { usuario = null, ts = ahoraLocal() } = {}) {
  exigirAbierto(encargo);
  const pendientes = encargo.lineas.filter(l => !l.revisado).length;
  if (pendientes) throw httpError(400, `Faltan revisar ${pendientes} renglón(es).`, { pendientes });
  return { ...encargo, estado: 'cerrado', cerradoPor: usuario, cerradoAt: ts };
}

// Reemplaza un encargo por id en el store (nuevo store).
const conEncargo = (store, encargo) => ({ ...store, encargos: store.encargos.map(e => (e.id === encargo.id ? encargo : e)) });

// ── Envíos (E3, central) ──────────────────────────────────────────────────────
// Devolver: cerrado → abierto con motivo (3-300). 409 si la sucursal ya tiene otro abierto. Conserva
// los renglones; cerradoPor/At pasan al historial. El export previo se anula: el archivo quedó viejo.
function devolver(encargos, encargo, { motivo, usuario = null, ts = ahoraLocal() } = {}) {
  const m = typeof motivo === 'string' ? motivo.trim() : '';
  if (m.length < 3 || m.length > 300) throw httpError(400, 'El motivo es obligatorio (3 a 300 caracteres).');
  if (encargo.estado !== 'cerrado') throw httpError(409, `Solo se puede devolver un encargo cerrado (el ${encargo.id} está ${encargo.estado}).`);
  if (abiertoDe(encargos, encargo.suc)) throw httpError(409, 'La sucursal ya tiene un encargo abierto: no se puede devolver este.');
  const dev = { por: usuario, at: ts, motivo: m, cerradoPor: encargo.cerradoPor, cerradoAt: encargo.cerradoAt };
  // Los ajustes de Central se descartan: la sucursal vuelve a contar y cierra de nuevo.
  return { ...encargo, estado: 'abierto', cerradoPor: null, cerradoAt: null, exportadoPor: null, exportadoAt: null,
    lineas: encargo.lineas.map(({ final, ajustadoPor, ajustadoAt, ...l }) => l),
    devoluciones: [...(encargo.devoluciones || []), dev] };
}
// Ajuste de Central: fija la cantidad final de un renglón (va al REC-SUC). Solo cerrado (409); PLU del
// encargo (404). final == recibido borra el ajuste. Un REC-SUC ya descargado queda viejo: se anula.
function ajustar(encargo, plu, final, { usuario = null, ts = ahoraLocal() } = {}) {
  if (encargo.estado !== 'cerrado') throw httpError(409, `Solo se ajusta un encargo cerrado (el ${encargo.id} está ${encargo.estado}).`);
  const i = encargo.lineas.findIndex(l => l.plu === Number(plu));
  if (i < 0) throw httpError(404, `El PLU ${plu} no está en el encargo.`);
  const l0 = encargo.lineas[i];
  const { final: _f, ajustadoPor: _p, ajustadoAt: _a, ...base } = l0;
  const linea = r3(final) === r3(l0.recibido) ? base : { ...base, final: r3(final), ajustadoPor: usuario, ajustadoAt: ts };
  return { encargo: { ...encargo, exportadoPor: null, exportadoAt: null, lineas: encargo.lineas.map((l, j) => (j === i ? linea : l)) }, linea };
}
// Registra la generación del REC-SUC. Solo cerrado/procesado.
function marcarExportado(encargo, { usuario = null, ts = ahoraLocal() } = {}) {
  if (encargo.estado !== 'cerrado' && encargo.estado !== 'procesado')
    throw httpError(409, `El encargo ${encargo.id} está ${encargo.estado}: solo se exporta cerrado o procesado.`);
  return { ...encargo, exportadoPor: usuario, exportadoAt: ts };
}
// Procesar: cerrado, exportado y sin encargo anterior (id menor) abierto/cerrado de la sucursal.
function procesar(encargos, encargo, { usuario = null, ts = ahoraLocal() } = {}) {
  if (encargo.estado === 'procesado') throw httpError(409, `El encargo ${encargo.id} ya está procesado.`);
  if (encargo.estado !== 'cerrado') throw httpError(409, `El encargo ${encargo.id} no está cerrado.`);
  if (!encargo.exportadoAt) throw httpError(409, 'Generá el archivo REC-SUC antes de marcarlo procesado.');
  const previo = encargos.find(e => e.suc === encargo.suc && e.id < encargo.id && (e.estado === 'abierto' || e.estado === 'cerrado'));
  if (previo) throw httpError(409, `Primero procesá el encargo ${previo.id} de la sucursal (está ${previo.estado}).`);
  return { ...encargo, estado: 'procesado', procesadoPor: usuario, procesadoAt: ts };
}
// DEV-COTIZACION que son la NC de un faltante. devs = [{ suc, plu, cant (<0), comprobante, fecha }].
// Empareja (la DEV más vieja primero, con el encargo cerrado más viejo) cuando: misma suc y plu, fecha
// posterior al cerradoAt, encargo cerrado/procesado con faltante enviado − recibido = −cant, y ese
// plu todavía sin ajuste en el encargo. Sobrantes no se emparejan. Devuelve { encargos (nuevos si hubo
// cambio, si no los mismos), usados: Set('comprobante|plu') } con lo ya guardado + lo nuevo.
// comprobante = clave completa Letra-CentroEmisor-Numero (claveComprobante en reparto_siga.js).
function emparejarAjustes(encargos, devs) {
  const clave = (comp, plu) => comp + '|' + plu;
  const usados = new Set(encargos.flatMap(e => (e.ajustes || []).map(a => clave(a.comprobante, a.plu))));
  let lista = encargos;
  const orden = [...devs].sort((a, b) => claveFecha(a.fecha).localeCompare(claveFecha(b.fecha)));
  for (const d of orden) {
    const q = r3(-d.cant);
    if (!(q > 0) || usados.has(clave(d.comprobante, d.plu))) continue;
    const e = lista.filter(x => x.suc === d.suc && (x.estado === 'cerrado' || x.estado === 'procesado') && x.cerradoAt
        && claveFecha(x.cerradoAt) < claveFecha(d.fecha) && !(x.ajustes || []).some(a => a.plu === d.plu)
        && x.lineas.some(l => l.plu === d.plu && r3(l.enviado - cantFinal(l)) === q))
      .sort((a, b) => claveFecha(a.cerradoAt).localeCompare(claveFecha(b.cerradoAt)) || a.id - b.id)[0];
    if (!e) continue;
    const nuevo = { ...e, ajustes: [...(e.ajustes || []), { plu: d.plu, cant: q, comprobante: d.comprobante, fecha: d.fecha }] };
    lista = lista.map(x => (x.id === e.id ? nuevo : x));
    usados.add(clave(d.comprobante, d.plu));
  }
  return { encargos: lista, usados };
}
// dif = final − enviado (lo que se ajusta en Siga); difSuc = lo que contó la sucursal − enviado.
const conDif = l => ({ ...l, dif: r3(cantFinal(l) - l.enviado), difSuc: r3(l.recibido - l.enviado) });
const diferencias = encargo => encargo.lineas.map(conDif).filter(l => l.dif !== 0 || l.difSuc !== 0);
// Horas desde cerradoAt (hora local sin zona, ver ahoraLocal); null si no está cerrado.
const antiguedadHs = (encargo, ahoraMs = Date.now()) => (encargo.estado === 'cerrado' && encargo.cerradoAt
  ? Math.floor((ahoraMs - new Date(String(encargo.cerradoAt).replace(' ', 'T')).getTime()) / 3600000) : null);

// ── Persistencia ──────────────────────────────────────────────────────────────
// Igual que preparados: leer/escribir sync; la ruta hace los await antes del leer-modificar-escribir.
function leer(ruta) {
  let txt;
  try { txt = fs.readFileSync(ruta, 'utf8'); }
  catch (err) { if (err.code === 'ENOENT') return { seq: 0, encargos: [] }; throw err; }
  const d = JSON.parse(txt);   // corrupto → error explícito; nunca se sobrescribe con vacío
  if (!d || !Array.isArray(d.encargos)) throw new Error(`${ruta}: sin array "encargos"`);
  return d;
}

module.exports = { desdeEncargo, abiertoDe, corteProcesado, armarEncargo, abrir, tildar, corregir, escanear, resumen, cerrar,
  conEncargo, devolver, ajustar, cantFinal, marcarExportado, procesar, emparejarAjustes, conDif, diferencias, antiguedadHs, leer, escribir };
