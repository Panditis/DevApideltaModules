'use strict';
// Costeo masivo de los códigos de Producción v2: una sola pasada por costosMP y nombres (sin N+1).
// Compartido por GET /codigos y la vista general/alertas. Canal por c.tipo: minorista → costoKg, mayorista (y variantes) → costoKgMayorista del dueño.
const { costoReceta, costoCodigo, costoFamilia, plusDeReceta, armarFuentes } = require('./prod2_costeo');

// → { lista (orden de datos.codigos), costos: Map de costosMP, recetas: Map id→receta, familias: Map id→familia }
async function costearCodigos(datos, { costosMP, nombresDe }) {
  const recetas = new Map(datos.recetas.map(r => [r.id, r]));
  const familias = new Map((datos.familias || []).map(f => [f.id, f]));
  const plusIns = datos.codigos.flatMap(c => (c.insumos || []).map(i => i.plu));
  const plusRec = [...recetas.values()].flatMap(plusDeReceta);
  const costos = await costosMP([...new Set([...plusIns, ...plusRec, ...[...familias.values()].map(f => f.pluBase)])]);
  const costoDe = p => (costos.get(p) || {}).costo;
  const nombres = await nombresDe([...new Set([...plusIns, ...datos.codigos.map(c => c.plu)])]);
  const costeoDueno = {
    receta: new Map([...recetas].map(([id, r]) => [id, costoReceta(r, costoDe)])),
    familia: new Map([...familias].map(([id, f]) => [id, costoFamilia(f, p => costos.get(p))])),
  };
  const lista = datos.codigos.map(c => {
    const canal = c.tipo === 'mayorista' ? 'mayorista' : 'minorista'; // variantes bulto/pack son tipo mayorista
    const d = c.dueno && costeoDueno[c.dueno.tipo] ? costeoDueno[c.dueno.tipo].get(c.dueno.id) : null;
    const kg = d ? (canal === 'mayorista' ? d.costoKgMayorista : d.costoKg) ?? null : null;
    const costeo = costoCodigo(c, { costoKgReceta: kg, costoDe });
    const fuente = { tipo: c.dueno.tipo, id: c.dueno.id, costoKg: kg, canal };
    return { ...c, nombre: nombres.get(c.plu) ?? null, costeo, fuente, ...armarFuentes((c.insumos || []).map(i => i.plu), costos, nombres) };
  });
  return { lista, costos, recetas, familias };
}

module.exports = { costearCodigos };
