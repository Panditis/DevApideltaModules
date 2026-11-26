'use strict';
// Costeo puro de Producción v2 (sin I/O).
// Costo/kg receta = (ingredientes + insumos propios + MO + máquinas del lote) ÷ (rindeKg × (1 − merma/100)) + Σ costosIndirectos $/kg.
// Costo/kg familia = base MP/kg + (MO + máquinas cada 100 kg) ÷ 100 + Σ costosEnvasado $/kg.
// MO = horas × costoHora compartido; máquina = horas × kW × $/kWh + horas × costoHora de la máquina (spec prod2_mo_maquinas).
const { redondear2 } = require('./precios_costeo'); // helper puro, sin dependencias

const costoValido = c => (Number.isFinite(c) && c >= 0 ? c : null);

// receta.costosIndirectos / familia.costosEnvasado guardado → [{ concepto, importe }] ($/kg). Forma por canal
// { minorista, mayorista } → la lista minorista; cualquier otra forma vieja (conceptos fijos) → [] (no sumaba desde 2026-11-25).
function conceptosDe(v) {
  const lista = Array.isArray(v) ? v : v && Array.isArray(v.minorista) ? v.minorista : [];
  return lista.map(i => ({ concepto: i?.concepto, importe: i?.importe })); // ítem null → lo rechaza el validador (400), no TypeError
}
const sumaConceptos = v => redondear2(conceptosDe(v).reduce((s, i) => s + (Number(i.importe) || 0), 0));

const KG_FAMILIA = 100; // las horas de una familia son cada 100 kg (fijo, spec)
const horasDe = v => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);

// MO y máquinas de { manoObraHoras, tiemposMaquina: [{ maquinaId, horas }] } sobre kg (kg netos del lote o KG_FAMILIA).
// cf = costeo.fraccionado con compartidos (lib/precios_costos_compartidos fraccionadoConCompartidos): maquinas, costoHora,
// valorEnergiaKwh. Horas 0 o vacías → sin línea. Lo que falta → aviso y esa parte suma 0 (nunca bloquea):
// 'costoHora' (MO sin $/h), 'valorEnergia' (máquina con consumo sin $/kWh), 'sinConsumo:<id>', 'maquinaInexistente:<id>'.
// → { manoObra: { horas, costoHora, importe, importeKg } | null, tiemposMaquina: [{ maquinaId, nombre, horas, consumoKwhHora,
//    energia, maquina, importe, importeKg }], manoObraKg, maquinasKg, avisos, crudoKg }. importe = del lote / de los 100 kg.
// tiemposMaquina, no `maquinas`: lib/precios_permisos oculta esa clave sin precios-config (maquinasKg pasa: compara clave exacta).
function costoTiempos(dueno, kg, cf = {}) {
  const avisos = [];
  const porKg = v => (kg > 0 ? v / kg : 0);
  const h = horasDe(dueno.manoObraHoras);
  const costoHora = cf.costoHora ?? null;
  if (h && costoHora == null) avisos.push('costoHora');
  const moCrudo = h * (costoHora ?? 0);
  const manoObra = h ? { horas: h, costoHora, importe: redondear2(moCrudo), importeKg: redondear2(porKg(moCrudo)) } : null;
  const crudas = (Array.isArray(dueno.tiemposMaquina) ? dueno.tiemposMaquina : []).filter(m => horasDe(m && m.horas)).map(({ maquinaId, horas }) => {
    const m = (cf.maquinas || []).find(x => x.id === maquinaId);
    if (!m) { avisos.push(`maquinaInexistente:${maquinaId}`); return { maquinaId, nombre: null, horas: Number(horas), consumoKwhHora: null, energia: 0, maquina: 0, crudo: 0 }; }
    const consumo = Number.isFinite(m.consumoKwhHora) && m.consumoKwhHora > 0 ? m.consumoKwhHora : null;
    if (consumo == null) avisos.push(`sinConsumo:${maquinaId}`);
    else if (cf.valorEnergiaKwh == null) avisos.push('valorEnergia');
    const energia = consumo == null ? 0 : Number(horas) * consumo * (cf.valorEnergiaKwh ?? 0);
    const maquina = Number(horas) * (Number.isFinite(m.costoHora) ? m.costoHora : 0);
    return { maquinaId, nombre: m.nombre, horas: Number(horas), consumoKwhHora: consumo, energia: redondear2(energia), maquina: redondear2(maquina), crudo: energia + maquina };
  });
  const maqCrudo = crudas.reduce((s, m) => s + m.crudo, 0);
  const tiemposMaquina = crudas.map(({ crudo, ...m }) => ({ ...m, importe: redondear2(crudo), importeKg: redondear2(porKg(crudo)) }));
  return { manoObra, tiemposMaquina, manoObraKg: redondear2(porKg(moCrudo)), maquinasKg: redondear2(porKg(maqCrudo)), avisos: [...new Set(avisos)], crudoKg: porKg(moCrudo + maqCrudo) };
}

// costoDe(plu) → número o null/undefined (faltante). Nunca optimista: con faltantes, costoKg = null. cf → costoTiempos.
function costoReceta(receta, costoDe, cf) {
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
  const { crudoKg, ...tiempos } = costoTiempos(receta, kgNetos, cf);
  const costoKg = faltantes.length || !(kgNetos > 0) ? null : redondear2(subtotalLote / kgNetos + crudoKg + indirectosKg);
  return { lineas, subtotalLote, kgNetos, indirectosKg, ...tiempos, costoKg, faltantes };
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
// ({ costo, fuente }) o null. Sin base → costoKg null y faltante el pluBase. cf → costoTiempos (horas cada 100 kg).
function costoFamilia(familia, fuenteDe, cf) {
  const f = familia.costoBaseManual != null ? { costo: familia.costoBaseManual, fuente: 'manual' } : fuenteDe(familia.pluBase) || {};
  const costoBaseKg = costoValido(f.costo);
  const envasadoKg = sumaConceptos(familia.costosEnvasado);
  const { crudoKg, ...tiempos } = costoTiempos(familia, KG_FAMILIA, cf);
  const costoKg = costoBaseKg == null ? null : redondear2(costoBaseKg + crudoKg + envasadoKg);
  return {
    costoBaseKg,
    fuenteBase: costoBaseKg == null ? null : f.fuente,
    envasadoKg,
    ...tiempos,
    costoKg,
    faltantes: costoBaseKg == null ? [familia.pluBase] : [],
  };
}

// Catálogo de máquinas para el editor sin precios-config: solo id y nombre (los costos los oculta lib/precios_permisos a propósito).
const catalogoEquipos = (cf = {}) => (cf.maquinas || []).map(({ id, nombre }) => ({ id, nombre }));

const plusDeReceta =r => [...r.ingredientes, ...(r.insumos || [])].map(i => i.plu);

// Respuesta para la UI: fuentes[plu] = { costo, fuente, porActualizar, nombre } o null si no hay costo;
// nombres[plu] = nombre SIGA o null (siempre, tenga costo o no).
function armarFuentes(plus, costos, nombresMap) {
  const nombres = Object.fromEntries(plus.map(p => [p, nombresMap.get(p) ?? null]));
  const fuentes = Object.fromEntries(plus.map(p => [p, costos.get(p) ? { ...costos.get(p), nombre: nombres[p] } : null]));
  return { fuentes, nombres };
}

module.exports = { costoReceta, costoCodigo, costoFamilia, costoTiempos, catalogoEquipos, plusDeReceta, armarFuentes, conceptosDe, KG_FAMILIA };
