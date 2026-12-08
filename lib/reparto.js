'use strict';
// Control de repartos E2 (spec docs/superpowers/specs/2026-12-08-control-repartos-design.md).
// Store data/recepciones.json = { seq, encargos: [...] }. Funciones puras: devuelven objetos nuevos
// y nunca mutan la entrada. Los errores de negocio llevan .status (400/404/409) para la ruta.
const fs = require('fs');
const { ahoraLocal, escribir } = require('./preparados');

const r3 = x => Math.round(x * 1000) / 1000;
const norm = s => String(s || '').replace('T', ' ');   // fechas en formato Siga 'YYYY-MM-DD HH:MM:SS'
const mayor = (a, b) => (!a ? b : !b ? a : (norm(a) > norm(b) ? a : b));
const httpError = (status, msg, extra) => Object.assign(new Error(msg), { status, extra });

// ── Ventana ───────────────────────────────────────────────────────────────────
// desde = max(hasta del último encargo de la sucursal, último REC-SUC). null = sin corte conocido.
function desdeEncargo(encargos, suc, recSuc) {
  const ult = encargos.filter(e => e.suc === suc).reduce((m, e) => mayor(m, e.hasta), null);
  const d = mayor(ult, recSuc || null);
  return d ? norm(d) : null;
}
const abiertoDe = (encargos, suc) => encargos.find(e => e.suc === suc && e.estado === 'abierto') || null;

// Snapshot de lo cotizado en la ventana. cotSuc = cotizadoDesde(...)[suc] = { plu: { ultima, cant } }.
// hasta = `ultima` más reciente de lo incluido. null si no hay nada (cant <= 0 no entra).
function armarEncargo(cotSuc, nombres = new Map()) {
  const filas = Object.entries(cotSuc || {}).filter(([, c]) => r3(Number(c.cant) || 0) > 0);
  if (!filas.length) return null;
  const lineas = filas.map(([plu, c]) => {
    const enviado = r3(Number(c.cant));
    return { plu: Number(plu), nombre: nombres.get(Number(plu)) || '', enviado, recibido: enviado,
      escaneado: 0, revisado: false, origen: null };
  }).sort((a, b) => a.plu - b.plu);
  return { lineas, hasta: norm(filas.reduce((m, [, c]) => mayor(m, c.ultima), null)) };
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
    difs: ls.filter(l => r3(l.recibido - l.enviado) !== 0).length };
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

// ── Control de carga ──────────────────────────────────────────────────────────
// prepSuc = totales(...)[suc] ({ plu: { cant } }), cotSuc = cotizadoDesde(...)[suc] ({ plu: { cant } }).
// dif = cot − prep. Estados: ok | falta_cargar | cargado_de_mas | prep_sin_cotizar | cot_sin_preparar.
function estadoCarga(prep, cot) {
  if (prep > 0 && !(cot > 0)) return 'prep_sin_cotizar';
  if (cot > 0 && !(prep > 0)) return 'cot_sin_preparar';
  return prep === cot ? 'ok' : prep > cot ? 'falta_cargar' : 'cargado_de_mas';
}
function compararCarga(prepSuc, cotSuc, nombres = new Map()) {
  const plus = [...new Set([...Object.keys(prepSuc || {}), ...Object.keys(cotSuc || {})])].map(Number).sort((a, b) => a - b);
  const filas = plus.map(plu => {
    const prep = r3(Number(((prepSuc || {})[plu] || {}).cant) || 0);
    const cot = r3(Number(((cotSuc || {})[plu] || {}).cant) || 0);
    return { plu, nombre: nombres.get(plu) || '', prep, cot, dif: r3(cot - prep), estado: estadoCarga(prep, cot) };
  }).filter(f => f.prep > 0 || f.cot > 0);
  const resumenCarga = {};
  for (const f of filas) resumenCarga[f.estado] = (resumenCarga[f.estado] || 0) + 1;
  return { filas, resumen: resumenCarga };
}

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

module.exports = { desdeEncargo, abiertoDe, armarEncargo, abrir, tildar, corregir, escanear, resumen, cerrar,
  conEncargo, compararCarga, leer, escribir };
