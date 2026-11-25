'use strict';
// Producción v2 · costo de fraccionado de un código base (spec docs/specs/prod2_costo_fraccionado.md). Puro, sin I/O.
// codigo.fraccionado = { tipo:'maquina', maquinaId, minutos } | { tipo:'manual', minutos, insumo:'propios'|'bolsa' } (minutos por unidad).
// cf = normalizarCosteoFraccionado(costeo.fraccionado); pesoG = kgMP × 1000 (clave de envasePorPeso); costoDe(plu) → { costo, nombre } | null.
// Máquina = máquina + energía + bobina del peso. Manual = MO (costoHora global) + insumos propios del código o bolsa/bobina del peso.
// Lo que falta (máquina, bolsa, bobina, costo) → aviso y esa línea suma 0; nunca bloquea.
const { redondear2 } = require('./precios_costeo');
const { CLAVE_MO, CLAVE_MAQUINA, CLAVE_BOBINA, CLAVE_ENERGIA } = require('./precios_fraccionado_costo');

const CONCEPTO = 'Costo de fraccionado';
const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

const lineaTiempo = (plu, nombre, rol, minutos, costoHora) => ({ plu, nombre, rol, cantidad: minutos, costoUnit: costoHora, crudo: minutos * costoHora / 60 });
const lineaInsumo = (plu, nombre, origen, cantidad, costoUnit) => ({ plu, nombre, rol: 'insumo', origen, cantidad, costoUnit, crudo: cantidad * costoUnit });

function bobina(cf, e, avisos) {
  if (!e.bobinaG) { avisos.push('sinBobina'); return []; }
  if (cf.costoBobinaKg == null) { avisos.push('sinCostoBobina'); return []; }
  return [lineaInsumo(CLAVE_BOBINA, 'Bobina', 'bobina', e.bobinaG / 1000, cf.costoBobinaKg)];
}

function insumoSiga(plu, cantidad, origen, costoDe, avisos) {
  const c = costoDe(String(plu));
  const costo = c ? num(Number(c.costo)) : null;
  if (costo == null) { avisos.push(`sinCosto:${plu}`); return []; }
  return [lineaInsumo(String(plu), (c && c.nombre) || null, origen, cantidad, costo)];
}

function lineasMaquina(f, cf, e, avisos) {
  const m = (cf.maquinas || []).find(x => x.id === f.maquinaId);
  if (!m) { avisos.push('maquinaInexistente'); return []; }
  const lineas = [lineaTiempo(CLAVE_MAQUINA, m.nombre, 'maquina', f.minutos, num(m.costoHora) ?? 0)];
  const consumo = num(m.consumoKwhHora);
  if (consumo > 0 && cf.valorEnergiaKwh == null) avisos.push('valorEnergia');
  if (consumo > 0 && cf.valorEnergiaKwh != null) lineas.push(lineaTiempo(CLAVE_ENERGIA, 'Energía', 'energia', f.minutos, consumo * cf.valorEnergiaKwh));
  return e.sinEnvase ? lineas : [...lineas, ...bobina(cf, e, avisos)];
}

function lineasManual(codigo, f, cf, e, costoDe, avisos) {
  if (cf.costoHora == null && f.minutos > 0) avisos.push('costoHora');
  const mo = cf.costoHora == null ? [] : [lineaTiempo(CLAVE_MO, 'Mano de obra', 'mo', f.minutos, cf.costoHora)];
  if (f.insumo === 'propios') return [...mo, ...(codigo.insumos || []).flatMap(i => insumoSiga(i.plu, i.cantidad, 'propios', costoDe, avisos))];
  if (e.sinEnvase) return mo;
  if (e.bolsaPlu) return [...mo, ...insumoSiga(e.bolsaPlu, 1, 'bolsa', costoDe, avisos)];
  if (e.bobinaG) return [...mo, ...bobina(cf, e, avisos)];
  avisos.push('sinBolsa');
  return mo;
}

// → null (sin fraccionado o variante) | { concepto, tipo, porUnidad, porKg, lineas:[{ plu, nombre, rol, origen?, cantidad, costoUnit, importe }], avisos }
function costoFraccionadoPorKg(codigo, cf, pesoG, costoDe = () => null) {
  const f = codigo.fraccionado;
  if (!f || codigo.variante) return null;
  const avisos = [];
  const e = (cf.envasePorPeso || {})[String(pesoG)] || {};
  const crudas = f.tipo === 'maquina' ? lineasMaquina(f, cf, e, avisos) : lineasManual(codigo, f, cf, e, costoDe, avisos);
  const total = crudas.reduce((s, l) => s + l.crudo, 0);
  const lineas = crudas.map(({ crudo, ...l }) => ({ ...l, importe: redondear2(crudo) }));
  const kg = pesoG / 1000;
  return { concepto: CONCEPTO, tipo: f.tipo, porUnidad: redondear2(total), porKg: kg > 0 ? redondear2(total / kg) : 0, lineas, avisos: [...new Set(avisos)] };
}

module.exports = { costoFraccionadoPorKg, CONCEPTO };
