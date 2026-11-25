'use strict';
// Costos por canal de Producción v2 (receta.costosIndirectos / familia.costosEnvasado), todo en $/kg:
// { minorista: [{ concepto, importe }], mayorista: [...] }. Forma vieja (objeto de conceptos fijos) se
// convierte: ambas listas reciben los conceptos con importe > 0, así los costos existentes no cambian.
const { redondear2 } = require('./precios_costeo');

const CANALES = ['minorista', 'mayorista'];
const ETIQUETAS = { maquinaria: 'Maquinaria', manoObra: 'Mano de obra', servicios: 'Servicios', otros: 'Otros', luz: 'Luz' };
const MAX_ITEMS = 30;
const MAX_CONCEPTO = 60;

const esFormaNueva = v => v && typeof v === 'object' && CANALES.some(k => Array.isArray(v[k]));

function deFormaVieja(v) {
  const lista = Object.keys(ETIQUETAS)
    .filter(k => Number(v[k]) > 0)
    .map(k => ({ concepto: ETIQUETAS[k], importe: Number(v[k]) }));
  return { minorista: lista, mayorista: lista.map(i => ({ ...i })) };
}

// Lectura tolerante (datos guardados): siempre devuelve la forma nueva.
function normalizarCostos(v) {
  if (esFormaNueva(v)) return Object.fromEntries(CANALES.map(k => [k, (v[k] || []).map(i => ({ concepto: i.concepto, importe: i.importe }))]));
  return deFormaVieja(v && typeof v === 'object' ? v : {});
}

// Validación estricta (entrada de la API). falla(msg) debe tirar.
function validarCostos(v, donde, falla) {
  if (v != null && !esFormaNueva(v)) return deFormaVieja(validarVieja(v, donde, falla));
  return Object.fromEntries(CANALES.map(k => [k, validarLista((v || {})[k] ?? [], `${donde} ${k}`, falla)]));
}

function validarVieja(v, donde, falla) {
  if (typeof v !== 'object') falla(`${donde}: formato inválido`);
  for (const k of Object.keys(ETIQUETAS)) {
    const n = Number(v[k] ?? 0);
    if (!(Number.isFinite(n) && n >= 0)) falla(`${donde} ${ETIQUETAS[k]}: debe ser un $/kg >= 0`);
  }
  return v;
}

function validarLista(lista, donde, falla) {
  if (!Array.isArray(lista)) falla(`${donde}: debe ser una lista`);
  if (lista.length > MAX_ITEMS) falla(`${donde}: máximo ${MAX_ITEMS} conceptos`);
  const vistos = new Set();
  return lista.map((i, n) => {
    const concepto = String((i || {}).concepto ?? '').trim();
    if (!concepto) falla(`${donde} ${n + 1}: falta el concepto`);
    if (concepto.length > MAX_CONCEPTO) falla(`${donde} ${n + 1}: concepto de más de ${MAX_CONCEPTO} caracteres`);
    const clave = concepto.toLowerCase();
    if (vistos.has(clave)) falla(`${donde}: concepto "${concepto}" repetido`);
    vistos.add(clave);
    const importe = i.importe === '' || i.importe == null ? NaN : Number(i.importe);
    if (!(Number.isFinite(importe) && importe >= 0)) falla(`${donde} "${concepto}": importe debe ser un $/kg >= 0`);
    return { concepto, importe };
  });
}

// → { minorista: $/kg, mayorista: $/kg }
function sumaPorCanal(v) {
  const c = normalizarCostos(v);
  return Object.fromEntries(CANALES.map(k => [k, redondear2(c[k].reduce((s, i) => s + (Number(i.importe) || 0), 0))]));
}

module.exports = { normalizarCostos, validarCostos, sumaPorCanal, MAX_ITEMS, MAX_CONCEPTO };
