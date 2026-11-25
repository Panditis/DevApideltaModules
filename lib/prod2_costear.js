'use strict';
// Costeo masivo de los códigos de Producción v2: una sola pasada por costosMP y nombres (sin N+1).
// Compartido por GET /codigos y la vista general/alertas. Las variantes necesitan a su minorista.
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
  const costoKg = {
    receta: new Map([...recetas].map(([id, r]) => [id, costoReceta(r, costoDe).costoKg])),
    familia: new Map([...familias].map(([id, f]) => [id, costoFamilia(f, p => costos.get(p)).costoKg])),
  };
  const porPlu = new Map();
  const costeado = c => {
    const v = c.variante;
    const kg = c.dueno && costoKg[c.dueno.tipo] ? costoKg[c.dueno.tipo].get(c.dueno.id) ?? null : null;
    const costeo = costoCodigo(c, { costoKgReceta: kg, costoDe, costoMinorista: v ? (porPlu.get(v.deMinorista) || {}).costo ?? null : null });
    const fuente = v ? { tipo: 'minorista', plu: v.deMinorista } : { tipo: c.dueno.tipo, id: c.dueno.id, costoKg: kg };
    const r = { ...c, nombre: nombres.get(c.plu) ?? null, costeo, fuente, ...armarFuentes((c.insumos || []).map(i => i.plu), costos, nombres) };
    porPlu.set(c.plu, costeo);
    return r;
  };
  const normales = datos.codigos.filter(c => !c.variante).map(costeado);
  const variantes = datos.codigos.filter(c => c.variante).map(costeado);
  const orden = new Map([...normales, ...variantes].map(c => [c.plu, c]));
  return { lista: datos.codigos.map(c => orden.get(c.plu)), costos, recetas, familias };
}

module.exports = { costearCodigos };
