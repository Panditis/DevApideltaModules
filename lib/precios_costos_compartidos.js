'use strict';
// ── Precios · costos compartidos (spec docs/specs/prod2_mo_maquinas.md) ──
// Puro, sin I/O. costeo.compartidos = { costoHora ($/h de mano de obra), valorEnergiaKwh ($/kWh) }: un solo valor para
// Reventa, Producción v2 y Fraccionado. Lo guarda PUT /api/precios/config/esquema/compartidos; lo crea
// scripts/migrar_costos_compartidos.js (borra la raíz costoHora y fraccionado.{costoHora, valorEnergiaKwh}).
const { normalizarCosteoFraccionado } = require('./precios_fraccionado_costo');

const COSTO_HORA_MAX = 1e7; // $ por hora
const ENERGIA_MAX = 100000; // $ por kWh
const DEFAULT = Object.freeze({ costoHora: 9000, valorEnergiaKwh: 200 }); // decisión de la spec (el MO de Fraccionado)

const objeto = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const esNum = v => typeof v === 'number' && Number.isFinite(v);
const noNegativo = v => (esNum(v) && v >= 0 ? v : null);

// → { costoHora, valorEnergiaKwh } (null = sin cargar: esa parte suma 0 y avisa). Sin compartidos (antes de correr la
// migración) → los de fraccionado, para que no haya ventana sin MO entre el reinicio y la migración.
function compartidosDe(costeo) {
  const co = objeto(costeo);
  const c = 'compartidos' in co ? objeto(co.compartidos) : objeto(co.fraccionado);
  return { costoHora: noNegativo(c.costoHora), valorEnergiaKwh: noNegativo(c.valorEnergiaKwh) };
}

// costeo.fraccionado normalizado con MO y energía de los compartidos (los cálculos siguen leyendo cf.costoHora y
// cf.valorEnergiaKwh). Los de fraccionado, si quedaran sin migrar, se pisan: un solo origen.
const fraccionadoConCompartidos = costeo => normalizarCosteoFraccionado({ ...objeto(objeto(costeo).fraccionado), ...compartidosDe(costeo) });

function valor(b, k, max, unidad) {
  if (!(k in b)) throw new Error(`${k}: falta (número de 0 a ${max}, o null)`);
  const v = b[k];
  if (v == null || v === '') return null;
  if (!esNum(v) || v < 0 || v > max) throw new Error(`${k}: número de 0 a ${max} (${unidad})`);
  return v;
}

// Body de PUT …/compartidos { costoHora, valorEnergiaKwh } (las dos claves; null/'' = sin cargar) → compartidos o throw.
function validarCompartidos(body) {
  const b = objeto(body);
  return { costoHora: valor(b, 'costoHora', COSTO_HORA_MAX, '$ por hora'), valorEnergiaKwh: valor(b, 'valorEnergiaKwh', ENERGIA_MAX, '$ por kWh') };
}

// Migración: crea compartidos (con el MO y la energía de Fraccionado si los hay, si no DEFAULT) y borra la raíz costoHora y
// fraccionado.{costoHora, valorEnergiaKwh}. → { costeo, claves } o null si ya estaba. No muta la entrada.
function migrarCostosCompartidos(costeo) {
  const { costoHora: _raiz, ...c } = objeto(costeo);
  const f = objeto(c.fraccionado);
  const { costoHora: _fh, valorEnergiaKwh: _fe, ...fraccionado } = f;
  const claves = [
    ...('compartidos' in c ? [] : ['compartidos']),
    ...('costoHora' in objeto(costeo) ? ['-costoHora'] : []),
    ...['costoHora', 'valorEnergiaKwh'].filter(k => k in f).map(k => `-fraccionado.${k}`),
  ];
  if (!claves.length) return null;
  const compartidos = 'compartidos' in c ? c.compartidos : {
    costoHora: noNegativo(f.costoHora) ?? DEFAULT.costoHora,
    valorEnergiaKwh: noNegativo(f.valorEnergiaKwh) ?? DEFAULT.valorEnergiaKwh,
  };
  return { costeo: { ...c, compartidos, ...('fraccionado' in c ? { fraccionado } : {}) }, claves };
}

module.exports = { compartidosDe, fraccionadoConCompartidos, validarCompartidos, migrarCostosCompartidos, DEFAULT };
