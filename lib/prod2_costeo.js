'use strict';
// Costeo puro de Producción v2 (sin I/O).
// Costo/kg receta = (ingredientes + insumos propios del lote) ÷ (rindeKg × (1 − merma/100)) + Σ costosIndirectos $/kg.
// Costo/kg familia = base MP/kg + Σ costosEnvasado $/kg.
const { redondear2 } = require('./precios_costeo'); // helper puro, sin dependencias

const costoValido = c => (Number.isFinite(c) && c >= 0 ? c : null);

// receta.costosIndirectos / familia.costosEnvasado guardado → [{ concepto, importe }] ($/kg). Forma por canal
// { minorista, mayorista } → la lista minorista; cualquier otra forma vieja (conceptos fijos) → [] (no sumaba desde 2026-11-25).
function conceptosDe(v) {
  const lista = Array.isArray(v) ? v : v && Array.isArray(v.minorista) ? v.minorista : [];
  return lista.map(i => ({ concepto: i?.concepto, importe: i?.importe })); // ítem null → lo rechaza el validador (400), no TypeError
}
const sumaConceptos = v => redondear2(conceptosDe(v).reduce((s, i) => s + (Number(i.importe) || 0), 0));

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
  const indirectosKg = sumaConceptos(receta.costosIndirectos);
  const costoKg = faltantes.length || !(kgNetos > 0) ? null : redondear2(subtotalLote / kgNetos + indirectosKg);
  return { lineas, subtotalLote, kgNetos, indirectosKg, costoKg, faltantes };
}

// Variante bulto/pack: cuesta lo mismo que el código base (deMinorista, con insumos y fraccionado); cantidad siempre 1.
// Sin insumos propios (los guardados se ignoran). Base sin costo → costo null y faltante el PLU del base.
function costoVariante({ deMinorista }, costoBase) {
  const costoUnit = costoValido(costoBase);
  return { base: { tipo: 'codigoBase', plu: deMinorista, cantidad: 1, costoUnit, importe: costoUnit }, lineas: [], faltantes: costoUnit == null ? [deMinorista] : [], costo: costoUnit };
}

// Costo de un código: kgMP × costoKg del dueño (receta o familia) + insumos propios. Variante: costoVariante con costoBase.
// Faltante 'base' = no hay costo/kg del dueño; costo null si falta algo.
function costoCodigo(codigo, { costoKgReceta, costoDe, costoBase }) {
  if (codigo.variante) return costoVariante(codigo.variante, costoBase);
  const base = { tipo: 'mp', cantidad: codigo.kgMP, costoUnit: costoValido(costoKgReceta) };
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
  const envasadoKg = sumaConceptos(familia.costosEnvasado);
  const costoKg = costoBaseKg == null ? null : redondear2(costoBaseKg + envasadoKg);
  return {
    costoBaseKg,
    fuenteBase: costoBaseKg == null ? null : f.fuente,
    envasadoKg,
    costoKg,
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

module.exports = { costoReceta, costoCodigo, costoFamilia, plusDeReceta, armarFuentes, conceptosDe };
