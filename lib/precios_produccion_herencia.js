'use strict';
// Herencia variante → base con delta (spec 2026-11-20 rediseño Producción, F1). Una variante guarda sólo lo que cambia:
// extras (filas propias), sobrescribe { clave: cantidad } (pisa la cantidad de una fila de la base) y quita [clave] (la saca).
// Efectiva = base − quita, con las cantidades sobrescritas, + extras. Puro: sin fs/SQL; no muta.

const claveDe = it => (it.plu != null ? String(it.plu) : it.manualId);
const esKg = it => (it.unidad || 'kg') === 'kg';
const sumaKg = filas => filas.filter(esKg).reduce((s, f) => s + (Number(f.cantidad) || 0), 0);

// Filas de la base que quedan en la variante (con su cantidad efectiva), sin los extras.
function filasDeBase(variante, base) {
  const quita = new Set((variante.quita || []).map(String));
  const sob = variante.sobrescribe || {};
  return (base.materiasPrimas || []).filter(f => !quita.has(claveDe(f)))
    .map(f => (Object.hasOwn(sob, claveDe(f)) ? { ...f, cantidad: sob[claveDe(f)] } : f));
}

const filasEfectivas = (variante, base) => [...filasDeBase(variante, base), ...(variante.extras || [])];

// Rinde sin valor explícito = rinde base + Δkg de las filas efectivas (sólo kg). Δ de base y extras por separado: sin
// sobrescribe/quita el Δ de base es 0 exacto (misma lista, misma suma) y el resultado es idéntico a la herencia vieja (base + kg de extras).
function rendimientoVariante(variante, base) {
  if (variante.rendimientoKg != null) return variante.rendimientoKg;
  const deltaBase = sumaKg(filasDeBase(variante, base)) - sumaKg(base.materiasPrimas || []);
  return Number(base.rendimientoKg) + (deltaBase + sumaKg(variante.extras || []));
}

// Variantes de baseId que sobrescriben una fila que la base nueva ya no tiene (borrarla perdería su cantidad → 409).
function variantesAfectadas(recetas, baseId, nuevasMateriasPrimas) {
  const claves = new Set((nuevasMateriasPrimas || []).map(claveDe));
  return Object.entries(recetas || {}).filter(([, r]) => r && r.varianteDe === baseId)
    .map(([id, r]) => ({ id, nombre: r.nombre, claves: Object.keys(r.sobrescribe || {}).filter(k => !claves.has(k)) }))
    .filter(v => v.claves.length);
}

// Quitar una fila que la base ya no tiene no pierde nada: se poda (recetas nuevas; quita vacía no se guarda).
function podarQuitas(recetas, baseId) {
  const claves = new Set(((recetas[baseId] || {}).materiasPrimas || []).map(claveDe));
  return Object.fromEntries(Object.entries(recetas).map(([id, r]) => {
    if (!r || r.varianteDe !== baseId || !r.quita) return [id, r];
    const { quita, ...resto } = r;
    const quedan = quita.filter(k => claves.has(String(k)));
    return [id, quedan.length ? { ...resto, quita: quedan } : resto];
  }));
}

// Forma común de insumos por unidad para las dos clases: Con receta guarda `insumos`, Envasado `componentes`.
const insumosDe = pres => ((pres && (pres.insumos || pres.componentes)) || []).map(it => ({ plu: String(it.plu), cantidad: it.cantidad, rol: it.rol || null }));

module.exports = { claveDe, filasDeBase, filasEfectivas, rendimientoVariante, variantesAfectadas, podarQuitas, insumosDe };
