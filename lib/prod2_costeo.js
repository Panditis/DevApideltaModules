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

// Fila de ingrediente que es otra receta: { recetaId, cantidad } en kg (sin plu).
const esSubreceta = i => Boolean(i && i.recetaId != null);

// Línea de costeo de una subreceta: cantidad (kg) × costoKg completo de la subreceta. subDe(id) → { nombre, costoKg } | null.
function lineaSubreceta(i, subDe) {
  const s = subDe(i.recetaId) || {};
  const costoUnit = costoValido(s.costoKg);
  return { rol: 'receta', recetaId: i.recetaId, nombre: s.nombre ?? null, cantidad: i.cantidad, unidad: 'kg', costoUnit, importe: costoUnit == null ? null : redondear2(i.cantidad * costoUnit) };
}

// costoDe(plu) → número o null/undefined (faltante). Nunca optimista: con faltantes, costoKg = null. cf → costoTiempos.
// subDe(recetaId) → { nombre, costoKg } de la subreceta (ver costeadorRecetas); faltante = 'receta:<id>'.
function costoReceta(receta, costoDe, cf, subDe = () => null) {
  const items = [
    ...receta.ingredientes.filter(i => !esSubreceta(i)).map(i => ({ plu: i.plu, cantidad: i.cantidad, unidad: i.unidad, rol: 'ingrediente' })),
    ...(receta.insumos || []).map(i => ({ plu: i.plu, cantidad: i.cantidad, unidad: 'unid', rol: i.rol })),
  ];
  const lineas = [
    ...items.map(it => {
      const costoUnit = costoValido(costoDe(it.plu));
      return { ...it, costoUnit, importe: costoUnit == null ? null : redondear2(it.cantidad * costoUnit) };
    }),
    ...receta.ingredientes.filter(esSubreceta).map(i => lineaSubreceta(i, subDe)),
  ];
  const faltantes = lineas.filter(l => l.importe == null).map(l => (l.rol === 'receta' ? `receta:${l.recetaId}` : l.plu));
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

// Costo del PLU propio de un Solo etiquetado (base). siga = costosProductoSiga del PLU ({ costoSistema, costoUltimaCompra,
// ingresoHoy, fechaUltimaCompra }) o null. Orden: costoManual del código > fuenteCosto elegida > automático (última compra si
// se cargó una compra hoy con costo > 0; si no, sistema). Fuente sin dato → costo null (faltante 'base'), nunca cae a la otra.
// No usa las decisiones ni los costos extra de Reventa.
function costoPropioEtiquetado(codigo, siga) {
  const s = { costoSistema: null, costoUltimaCompra: null, ingresoHoy: false, fechaUltimaCompra: null, ...siga };
  const auto = s.ingresoHoy && s.costoUltimaCompra > 0 ? 'ultimaCompra' : 'sistema';
  const fuente = codigo.costoManual != null ? 'manual' : codigo.fuenteCosto || auto;
  const deSiga = fuente === 'sistema' ? s.costoSistema : s.costoUltimaCompra;
  const costo = fuente === 'manual' ? codigo.costoManual : deSiga > 0 ? deSiga : null; // SIGA <= 0 = sin dato
  return { costo, fuente, automatico: codigo.costoManual == null && codigo.fuenteCosto == null, ...s };
}

// Solo etiquetado: base = el propio PLU × 1 (propio = costoPropioEtiquetado: { costo, fuente, automatico, costos SIGA crudos })
// + insumos + MO (manoObraMin por unidad con el costoHora compartido vía costoTiempos; sin $/h → aviso, suma 0)
// + costos extra de su familia ($/unid; familia = la de familiasEtiquetado, sin pasar → extras vacíos).
function costoEtiquetado(codigo, { costoDe, propio = {}, cf, familia }) {
  const costoUnit = costoValido(propio.costo);
  const base = {
    tipo: 'propio', plu: codigo.plu, fuenteBase: costoUnit == null ? null : propio.fuente ?? null, cantidad: 1, costoUnit, importe: costoUnit,
    automatico: Boolean(propio.automatico), costoSistema: propio.costoSistema ?? null, costoUltimaCompra: propio.costoUltimaCompra ?? null,
    ingresoHoy: propio.ingresoHoy === true, fechaUltimaCompra: propio.fechaUltimaCompra ?? null,
  };
  const min = horasDe(codigo.manoObraMin);
  const { manoObra: mo, avisos, crudoKg } = costoTiempos({ manoObraHoras: min / 60 }, 1, cf); // kg = 1 → importe por unidad
  const manoObra = mo ? { cantidad: min, costoUnit: mo.costoHora, importe: mo.importe } : null; // cantidad = min/unid, costoUnit = $/h
  const lineasExtra = conceptosDe(familia && familia.costosExtra);
  const extras = { familia: familia ? familia.nombre : null, lineas: lineasExtra, importe: sumaConceptos(lineasExtra) };
  return { base, ...insumosYCosto(codigo, costoDe, base.importe, crudoKg + extras.importe), manoObra, extras, avisos };
}

// Líneas de insumos propios + faltantes + costo (null si falta algo). extra = importe sin redondear que se suma (MO).
function insumosYCosto(codigo, costoDe, baseImporte, extra = 0) {
  const lineas = (codigo.insumos || []).map(i => {
    const costoUnit = costoValido(costoDe(i.plu));
    return { ...i, costoUnit, importe: costoUnit == null ? null : redondear2(i.cantidad * costoUnit) };
  });
  const faltantes = [...(baseImporte == null ? ['base'] : []), ...lineas.filter(l => l.importe == null).map(l => l.plu)];
  const costo = faltantes.length ? null : redondear2(baseImporte + lineas.reduce((s, l) => s + l.importe, 0) + extra);
  return { lineas, faltantes, costo };
}

// Costo de un código: kgMP × costoKg del dueño (receta o familia) + insumos propios. Variante: costoVariante con costoBase.
// Etiquetado: costoEtiquetado (propio, cf, familia de etiquetado). Faltante 'base' = no hay costo/kg del dueño (o del PLU propio); costo null si falta algo.
function costoCodigo(codigo, { costoKgReceta, costoDe, costoBase, propio, cf, familia }) {
  if (codigo.variante) return costoVariante(codigo.variante, costoBase);
  if (codigo.dueno && codigo.dueno.tipo === 'etiquetado') return costoEtiquetado(codigo, { costoDe, propio, cf, familia });
  const base = { tipo: 'mp', cantidad: codigo.kgMP, costoUnit: costoValido(costoKgReceta) };
  const baseImp = { ...base, importe: base.costoUnit == null ? null : redondear2(base.cantidad * base.costoUnit) };
  return { base: baseImp, ...insumosYCosto(codigo, costoDe, baseImp.importe) };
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

// Costeo de recetas con subrecetas, siempre en vivo desde la definición actual (recursivo con memo).
// → costeoDe(id) = salida de costoReceta | null (inexistente). Un ciclo (dato corrupto; el validador los rechaza) → la subreceta sin costo.
function costeadorRecetas(recetas, costoDe, cf) {
  const porId = new Map(recetas.map(r => [r.id, r]));
  const memo = new Map();
  const subDe = id => { const r = porId.get(id); return r ? { nombre: r.nombre, costoKg: (costeoDe(id) || {}).costoKg ?? null } : null; };
  function costeoDe(id) {
    if (memo.has(id)) return memo.get(id);
    memo.set(id, null); // en curso: si un ciclo vuelve acá, ve "sin costo"
    const r = porId.get(id);
    const c = r ? costoReceta(r, costoDe, cf, subDe) : null;
    memo.set(id, c);
    return c;
  }
  return costeoDe;
}

// PLU de ingredientes e insumos de la receta. Con porId (Map id → receta) suma los de sus subrecetas a cualquier nivel.
function plusDeReceta(r, porId, vistos = new Set()) {
  vistos.add(r.id);
  const propios = [...r.ingredientes, ...(r.insumos || [])].filter(i => !esSubreceta(i)).map(i => i.plu);
  if (!porId) return propios;
  const anidados = r.ingredientes.filter(esSubreceta).filter(i => porId.has(i.recetaId) && !vistos.has(i.recetaId))
    .flatMap(i => plusDeReceta(porId.get(i.recetaId), porId, vistos));
  return [...propios, ...anidados];
}

// Respuesta para la UI: fuentes[plu] = { costo, fuente, porActualizar, nombre } o null si no hay costo;
// nombres[plu] = nombre SIGA o null (siempre, tenga costo o no).
function armarFuentes(plus, costos, nombresMap) {
  const nombres = Object.fromEntries(plus.map(p => [p, nombresMap.get(p) ?? null]));
  const fuentes = Object.fromEntries(plus.map(p => [p, costos.get(p) ? { ...costos.get(p), nombre: nombres[p] } : null]));
  return { fuentes, nombres };
}

module.exports = { costoReceta, costeadorRecetas, esSubreceta, costoCodigo, costoFamilia, costoTiempos, catalogoEquipos, plusDeReceta, armarFuentes, conceptosDe, sumaConceptos, costoPropioEtiquetado, KG_FAMILIA };
