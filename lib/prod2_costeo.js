'use strict';
// Costeo puro de Producción v2 (sin I/O).
// Costo/kg = (ingredientes + insumos propios del lote) ÷ (rindeKg × (1 − merma/100)) + costos indirectos $/kg.
const { redondear2 } = require('./precios_costeo'); // helper puro, sin dependencias
const { sumaPorCanal } = require('./prod2_costos_canal');

const costoValido = c => (Number.isFinite(c) && c >= 0 ? c : null);

// costoDe(plu) → número o null/undefined (faltante). Nunca optimista: con faltantes, costoKg = null.
function costoReceta(receta, costoDe) {
  const items = [
    ...receta.ingredientes.map(i => ({ plu: i.plu, cantidad: i.cantidad, unidad: i.unidad, rol: 'ingrediente' })),
    ...(receta.insumos || []).map(i => ({ plu: i.plu, cantidad: i.cantidad, unidad: 'unid', rol: i.rol })),
  ];
  const lineas = items.map(it => {
    const costoUnit = costoValido(costoDe(it.plu));
    return { ...it, costoUnit, importe: costoUnit == null ? null : redondear2(it.cantidad * costoUnit) };
  });
  const faltantes = lineas.filter(l => l.importe == null).map(l => l.plu);
  const subtotalLote = redondear2(lineas.reduce((s, l) => s + (l.importe || 0), 0));
  const kgNetos = receta.rindeKg * (1 - receta.mermaPct / 100);
  const ind = sumaPorCanal(receta.costosIndirectos);
  const conInd = n => (faltantes.length || !(kgNetos > 0) ? null : redondear2(subtotalLote / kgNetos + n));
  return {
    lineas, subtotalLote, kgNetos, faltantes,
    indirectosKg: ind.minorista, costoKg: conInd(ind.minorista),
    indirectosKgMayorista: ind.mayorista, costoKgMayorista: conInd(ind.mayorista),
  };
}

// Costo de un código: kg × costoKg del dueño (receta o familia) + insumos propios. Normal: kg = kgMP. Variante
// bulto/pack: kg = unidades (kg de receta directos de la fórmula SIGA); el minorista y sus insumos no entran.
// Faltante 'base' = no hay costo/kg del dueño; costo null si falta algo.
function costoCodigo(codigo, { costoKgReceta, costoDe }) {
  const cantidad = codigo.variante ? codigo.variante.unidades : codigo.kgMP;
  const base = { tipo: 'mp', cantidad, costoUnit: costoValido(costoKgReceta) };
  const baseImp = { ...base, importe: base.costoUnit == null ? null : redondear2(base.cantidad * base.costoUnit) };
  const lineas = (codigo.insumos || []).map(i => {
    const costoUnit = costoValido(costoDe(i.plu));
    return { ...i, costoUnit, importe: costoUnit == null ? null : redondear2(i.cantidad * costoUnit) };
  });
  const faltantes = [...(baseImp.importe == null ? ['base'] : []), ...lineas.filter(l => l.importe == null).map(l => l.plu)];
  const costo = faltantes.length ? null : redondear2(baseImp.importe + lineas.reduce((s, l) => s + l.importe, 0));
  return { base: baseImp, lineas, faltantes, costo };
}

// Familia: costoKg = base MP/kg (manual o fuente de costosMP) + envasado $/kg. fuenteDe(plu) → entrada de costosMP
// ({ costo, fuente }) o null. Sin base → costoKg null y faltante el pluBase.
function costoFamilia(familia, fuenteDe) {
  const f = familia.costoBaseManual != null ? { costo: familia.costoBaseManual, fuente: 'manual' } : fuenteDe(familia.pluBase) || {};
  const costoBaseKg = costoValido(f.costo);
  const env = sumaPorCanal(familia.costosEnvasado);
  const conEnv = n => (costoBaseKg == null ? null : redondear2(costoBaseKg + n));
  return {
    costoBaseKg,
    fuenteBase: costoBaseKg == null ? null : f.fuente,
    envasadoKg: env.minorista,
    costoKg: conEnv(env.minorista),
    envasadoKgMayorista: env.mayorista,
    costoKgMayorista: conEnv(env.mayorista),
    faltantes: costoBaseKg == null ? [familia.pluBase] : [],
  };
}

const plusDeReceta =r => [...r.ingredientes, ...(r.insumos || [])].map(i => i.plu);

// Respuesta para la UI: fuentes[plu] = { costo, fuente, porActualizar, nombre } o null si no hay costo;
// nombres[plu] = nombre SIGA o null (siempre, tenga costo o no).
function armarFuentes(plus, costos, nombresMap) {
  const nombres = Object.fromEntries(plus.map(p => [p, nombresMap.get(p) ?? null]));
  const fuentes = Object.fromEntries(plus.map(p => [p, costos.get(p) ? { ...costos.get(p), nombre: nombres[p] } : null]));
  return { fuentes, nombres };
}

module.exports = { costoReceta, costoCodigo, costoFamilia,plusDeReceta, armarFuentes };
