'use strict';
// Costeo masivo de los códigos de Producción v2: una sola pasada por costosMP y nombres (sin N+1).
// Compartido por GET /codigos y la vista general/alertas. Dos pasadas: primero los códigos base (costoKg del dueño),
// después las variantes bulto/pack (mismo costo final que el base).
const { costeadorRecetas, costoCodigo, costoFamilia, plusDeReceta, armarFuentes, costoPropioEtiquetado } = require('./prod2_costeo');
const { costoFraccionadoPorKg } = require('./prod2_fraccionado');
const { normalizarCosteoFraccionado, plusInsumos } = require('./precios_fraccionado_costo');
const { redondear2 } = require('./precios_costeo');
const { ventaDe } = require('./prod2_precio');

// Suma el fraccionado al costo por unidad. Los insumos 'propios' ya están en costeo.lineas: no se cuentan dos veces.
function conFraccionado(costeo, fr) {
  if (!fr || costeo.costo == null) return costeo;
  const extra = fr.lineas.filter(l => l.origen !== 'propios').reduce((s, l) => s + l.importe, 0);
  return { ...costeo, costo: redondear2(costeo.costo + extra) };
}

const esEtiquetado = c => Boolean(c.dueno && c.dueno.tipo === 'etiquetado');

// Costo del PLU propio de los códigos Solo etiquetado (base, no variantes): costoPropioEtiquetado con los costos SIGA crudos
// (también con costoManual, para mostrarlos). → Map plu → { costo, fuente, automatico, ... }. Sin etiquetados no llama a
// costosProductoSiga (puede no estar inyectado).
async function propiosEtiquetado(codigos, costosProductoSiga) {
  const etiq = codigos.filter(c => esEtiquetado(c) && !c.variante);
  if (!etiq.length) return new Map();
  if (!costosProductoSiga) throw new Error('prod2_costear: falta costosProductoSiga');
  const siga = await costosProductoSiga(etiq.map(c => c.plu));
  return new Map(etiq.map(c => [c.plu, costoPropioEtiquetado(c, siga.get(c.plu))]));
}

// → { lista (orden de datos.codigos), costos: Map de costosMP, propios: Map plu→{costo,fuente} del PLU propio de los etiquetados,
//   recetas: Map id→receta, familias: Map id→familia, familiasEtiquetado: Map id→familia de etiquetado }
// cf = costeo.fraccionado con compartidos (crudo o normalizado); sin pasar → vacío (los códigos con fraccionado, MO o máquinas dan avisos).
async function costearCodigos(datos, { costosMP, costosProductoSiga, nombresDe, cf: cfCrudo }) {
  const cf = normalizarCosteoFraccionado(cfCrudo);
  const recetas = new Map(datos.recetas.map(r => [r.id, r]));
  const familias = new Map((datos.familias || []).map(f => [f.id, f]));
  const familiasEtiquetado = new Map((datos.familiasEtiquetado || []).map(f => [f.id, f]));
  const insumosDe = c => (c.variante ? [] : c.insumos || []); // las variantes no tienen insumos propios
  const plusIns = datos.codigos.flatMap(c => insumosDe(c).map(i => i.plu));
  const plusRec = [...recetas.values()].flatMap(r => plusDeReceta(r));
  const costos = await costosMP([...new Set([...plusIns, ...plusRec, ...[...familias.values()].map(f => f.pluBase), ...plusInsumos(cf)])]);
  const costoDe = p => (costos.get(p) || {}).costo;
  const propios = await propiosEtiquetado(datos.codigos, costosProductoSiga);
  const nombres = await nombresDe([...new Set([...plusIns, ...datos.codigos.map(c => c.plu)])]);
  const costeoReceta = costeadorRecetas(datos.recetas, costoDe, cf); // subrecetas en vivo
  const costoKg = {
    receta: new Map([...recetas.keys()].map(id => [id, costeoReceta(id).costoKg])),
    familia: new Map([...familias].map(([id, f]) => [id, costoFamilia(f, p => costos.get(p), cf).costoKg])),
  };
  const costear = (c, costoBase) => {
    const kg = c.dueno && costoKg[c.dueno.tipo] ? costoKg[c.dueno.tipo].get(c.dueno.id) ?? null : null;
    const fraccionadoCosto = costoFraccionadoPorKg(c, cf, Math.round(c.kgMP * 1000), p => costos.get(p) || null);
    const costeo = conFraccionado(costoCodigo(c, { costoKgReceta: kg, costoDe, costoBase, propio: propios.get(c.plu), cf, familia: familiasEtiquetado.get(c.dueno.id) }), fraccionadoCosto);
    const fuente = { tipo: c.dueno.tipo, id: c.dueno.id, costoKg: kg }; // etiquetado: costoKg null (no hay costoKg de dueño)
    return { ...c, venta: ventaDe(c), nombre: nombres.get(c.plu) ?? null, costeo, fraccionadoCosto, fuente, ...armarFuentes(insumosDe(c).map(i => i.plu), costos, nombres) };
  };
  const bases = new Map(datos.codigos.filter(c => !c.variante).map(c => [c.plu, costear(c)]));
  const lista = datos.codigos.map(c => bases.get(c.plu) || costear(c, (bases.get(c.variante.deMinorista) || { costeo: {} }).costeo.costo));
  return { lista, costos, propios, recetas, familias, familiasEtiquetado };
}

module.exports = { costearCodigos };
