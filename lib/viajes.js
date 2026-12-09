'use strict';
// Viajes de reparto (2026-12-09): ruta de cada viaje con horarios. Un viaje = fecha, conductor,
// acompañantes, salida/llegada de Central y paradas en orden. Parada fija = sucursal de reparto
// (distribucion_config.json); eventual = lugar escrito a mano. Cada parada lleva llegada y salida.
// Store data/viajes.json = { seq, viajes: [...] }. Horas 'HH:MM' o null (se cargan de a poco).
// Funciones puras: devuelven objetos nuevos. Errores de negocio llevan .status para la ruta.
const fs = require('fs');
const { ahoraLocal, escribir } = require('./preparados');

const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const TEXTO_MAX = 80;
const PARADAS_MAX = 30;
const ACOMP_MAX = 6;

const httpError = (status, msg) => Object.assign(new Error(msg), { status });

function texto(v, campo, { requerido = false } = {}) {
  const s = String(v == null ? '' : v).trim().replace(/\s+/g, ' ');
  if (s.length > TEXTO_MAX) throw httpError(400, `${campo}: máximo ${TEXTO_MAX} caracteres`);
  if (requerido && !s) throw httpError(400, `${campo} es obligatorio`);
  return s;
}
function hora(v, campo) {
  if (v == null || v === '') return null;
  if (!HORA_RE.test(String(v))) throw httpError(400, `${campo}: hora inválida (HH:MM)`);
  return String(v);
}

// Valida lo que manda la página y devuelve los campos editables normalizados.
// esSuc(key) → true si es sucursal de reparto; nombreSuc(key) → nombre a guardar.
function normalizar(b, { esSuc, nombreSuc = k => k }) {
  if (!FECHA_RE.test(String(b.fecha || ''))) throw httpError(400, 'fecha inválida (AAAA-MM-DD)');
  const acomp = Array.isArray(b.acompanantes) ? b.acompanantes : [];
  if (acomp.length > ACOMP_MAX) throw httpError(400, `Máximo ${ACOMP_MAX} acompañantes`);
  const paradas = Array.isArray(b.paradas) ? b.paradas : [];
  if (paradas.length > PARADAS_MAX) throw httpError(400, `Máximo ${PARADAS_MAX} paradas`);
  return {
    fecha: String(b.fecha),
    conductor: texto(b.conductor, 'Conductor'),
    acompanantes: acomp.map(a => texto(a, 'Acompañante')).filter(Boolean),
    salidaCentral: hora(b.salidaCentral, 'Salida de Central'),
    llegadaCentral: hora(b.llegadaCentral, 'Llegada a Central'),
    nota: texto(b.nota, 'Nota'),
    paradas: paradas.map((p, i) => {
      const n = `Parada ${i + 1}`;
      const base = { llegada: hora(p && p.llegada, `${n} llegada`), salida: hora(p && p.salida, `${n} salida`) };
      if (p && p.tipo === 'fija') {
        if (!esSuc(p.suc)) throw httpError(400, `${n}: sucursal inválida`);
        return { tipo: 'fija', suc: p.suc, nombre: nombreSuc(p.suc), ...base };
      }
      return { tipo: 'eventual', suc: null, nombre: texto(p && p.nombre, `${n} lugar`, { requerido: true }), ...base };
    }),
  };
}

// Alta (sin id) o reemplazo (con id) de un viaje.
// ponytail: último que guarda gana; si dos personas editan el mismo viaje a la vez, agregar versión.
function guardar(store, datos, { id = null, usuario = null, ts = ahoraLocal() } = {}) {
  if (id == null) {
    const nuevoId = store.seq + 1;
    const viaje = { id: nuevoId, ...datos, creadoPor: usuario, creadoAt: ts, actualizadoPor: usuario, actualizadoAt: ts };
    return { store: { ...store, seq: nuevoId, viajes: [...store.viajes, viaje] }, viaje };
  }
  const previo = store.viajes.find(v => v.id === id);
  if (!previo) throw httpError(404, `Viaje ${id} inexistente.`);
  const viaje = { ...previo, ...datos, id, actualizadoPor: usuario, actualizadoAt: ts };
  return { store: { ...store, viajes: store.viajes.map(v => (v.id === id ? viaje : v)) }, viaje };
}

function borrar(store, id) {
  if (!store.viajes.some(v => v.id === id)) throw httpError(404, `Viaje ${id} inexistente.`);
  return { ...store, viajes: store.viajes.filter(v => v.id !== id) };
}

// Viajes de una fecha, por hora de salida (sin salida al final).
const delDia = (store, fecha) => store.viajes.filter(v => v.fecha === fecha)
  .sort((a, b) => String(a.salidaCentral || '99').localeCompare(String(b.salidaCentral || '99')) || a.id - b.id);

// Para autocompletar: personas y lugares eventuales ya usados (más recientes primero).
function sugerencias(store) {
  const rec = [...store.viajes].sort((a, b) => b.id - a.id);
  const unicos = arr => [...new Set(arr.filter(Boolean))];
  return {
    personas: unicos(rec.flatMap(v => [v.conductor, ...(v.acompanantes || [])])),
    lugares: unicos(rec.flatMap(v => (v.paradas || []).filter(p => p.tipo === 'eventual').map(p => p.nombre))),
  };
}

function leer(ruta) {
  let txt;
  try { txt = fs.readFileSync(ruta, 'utf8'); }
  catch (err) { if (err.code === 'ENOENT') return { seq: 0, viajes: [] }; throw err; }
  const d = JSON.parse(txt);   // corrupto → error explícito; nunca se sobrescribe con vacío
  if (!d || typeof d !== 'object') throw new Error(`${ruta}: contenido inválido`);
  return { ...d, seq: Number(d.seq) || 0, viajes: Array.isArray(d.viajes) ? d.viajes : [] };
}

module.exports = { normalizar, guardar, borrar, delDia, sugerencias, leer, escribir };
