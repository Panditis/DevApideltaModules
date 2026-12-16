'use strict';
// "A revisar" de Producción v2 (puro). Compara el costo actual contra lo validado al confirmar el código.
// componentes = [{ plu, costo, fuente, porActualizar }]: ingredientes/insumos de la receta (y de sus subrecetas), pluBase de la familia,
// insumos propios del código. Las variantes bulto/pack usan los del código base (no tienen insumos propios).
const { costoFamilia, plusDeReceta, sumaConceptos } = require('./prod2_costeo');

const variacion = (antes, ahora) => (antes === 0 ? (ahora === 0 ? 0 : Infinity) : Math.abs(ahora - antes) / Math.abs(antes) * 100);

// Componentes de un código con el costo vigente. entradaDe(plu) → entrada de costosMP.
// codigos = Map plu → código (para las variantes). Etiquetado: [PLU propio (propioDe → { costo, fuente }: costoPropioEtiquetado), insumos,
// pseudo-componente `extras:<familiaId>` = Σ costos extra de su familia (cambio > tolerancia o de familia → a revisar)].
function componentesDe(codigo, { recetas, familias, familiasEtiquetado = new Map(), codigos = new Map() }, { entradaDe, propioDe = () => null }) {
  const de = plu => { const e = entradaDe(plu) || {}; return { plu, costo: e.costo ?? null, fuente: e.fuente ?? null, porActualizar: Boolean(e.porActualizar) }; };
  const delBase = codigo.variante ? codigos.get(codigo.variante.deMinorista) || {} : codigo;
  const propios = (delBase.insumos || []).map(i => de(i.plu));
  const d = codigo.dueno || {};
  if (d.tipo === 'etiquetado') {
    const p = propioDe(delBase.plu) || {};
    const fe = familiasEtiquetado.get(d.id);
    const extras = { plu: `extras:${d.id}`, costo: fe ? sumaConceptos(fe.costosExtra) : null, fuente: null, porActualizar: false };
    return [{ plu: delBase.plu, costo: p.costo ?? null, fuente: p.fuente ?? null, porActualizar: false }, ...propios, extras];
  }
  if (d.tipo === 'receta') {
    const r = recetas.get(d.id);
    return [...(r ? [...new Set(plusDeReceta(r, recetas))].map(de) : []), ...propios];
  }
  const f = familias.get(d.id);
  if (!f) return propios;
  const c = costoFamilia(f, entradaDe);
  const base = { ...de(f.pluBase), costo: c.costoBaseKg, fuente: c.fuenteBase };
  return [base, ...propios];
}

function snapshotValidado({ costo, componentes, precio, fecha }) {
  return {
    fecha, costo, precio,
    costosPorPlu: Object.fromEntries(componentes.map(c => [c.plu, c.costo])),
    fuentesPorPlu: Object.fromEntries(componentes.map(c => [c.plu, c.fuente])),
  };
}

function motivosContra(validado, { costo, componentes, tolerancia }) {
  const previos = validado.costosPorPlu || {};
  const fuentes = validado.fuentesPorPlu || {};
  const motivos = [];
  if (costo == null || componentes.some(c => c.costo == null)) {
    motivos.push({ tipo: 'falta-costo', plus: componentes.filter(c => c.costo == null).map(c => c.plu) });
  }
  const actuales = new Set(componentes.map(c => c.plu));
  const nuevos = componentes.filter(c => !(c.plu in previos)).map(c => c.plu);
  const quitados = Object.keys(previos).filter(p => !actuales.has(p));
  if (nuevos.length || quitados.length) motivos.push({ tipo: 'componentes', nuevos, quitados });
  for (const c of componentes) {
    const antes = previos[c.plu];
    if (c.costo != null && antes != null && variacion(antes, c.costo) > tolerancia) {
      motivos.push({ tipo: 'costo-plu', plu: c.plu, antes, ahora: c.costo, variacionPct: variacion(antes, c.costo) });
    }
    if (c.plu in fuentes && c.fuente !== fuentes[c.plu]) motivos.push({ tipo: 'fuente', plu: c.plu, antes: fuentes[c.plu], ahora: c.fuente });
    if (c.porActualizar) motivos.push({ tipo: 'por-actualizar', plu: c.plu });
  }
  if (costo != null && validado.costo != null && variacion(validado.costo, costo) > tolerancia) {
    motivos.push({ tipo: 'costo', antes: validado.costo, ahora: costo, variacionPct: variacion(validado.costo, costo) });
  }
  return motivos;
}

// → { estado: 'sin-margen'|'ok'|'a-revisar', motivos[] }. El margen nunca se toca acá.
function estadoDe({ costo, margenPct, componentes, validado, tolerancia }) {
  if (margenPct == null) return { estado: 'sin-margen', motivos: [] };
  const motivos = validado ? motivosContra(validado, { costo, componentes, tolerancia }) : [{ tipo: 'sin-validar' }];
  return { estado: motivos.length ? 'a-revisar' : 'ok', motivos };
}

module.exports = { componentesDe, snapshotValidado, estadoDe };
