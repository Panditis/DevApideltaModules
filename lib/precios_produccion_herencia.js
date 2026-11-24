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

// ── Catálogo de insumos + minutos de MO (spec 2026-11-24): base del producto/familia + insumosDelta por variedad ──
// base = { catalogo:[{plu,cantidad,rol?}], minutosDefault }; delta = { extras, quita, sobrescribe:{plu:{cantidad?,rol?}}, minutosDefault? }.
// Efectivo = base − quita, con sobrescribe, + extras (un extra con plu de la base la reemplaza: la base pudo sumarlo después).
function catalogoEfectivo(base, delta) {
  const d = delta || {};
  const quita = new Set((d.quita || []).map(String));
  const sob = d.sobrescribe || {};
  const extras = (d.extras || []).map(it => ({ plu: String(it.plu), cantidad: it.cantidad, rol: it.rol || null, origen: 'propio' }));
  const enExtras = new Set(extras.map(e => e.plu));
  const heredados = ((base && base.catalogo) || []).filter(it => !quita.has(String(it.plu)) && !enExtras.has(String(it.plu))).map(it => {
    const fila = { plu: String(it.plu), cantidad: it.cantidad, rol: it.rol || null };
    const s = sob[fila.plu];
    if (!s) return { ...fila, origen: 'heredado' };
    return { ...fila, ...(s.cantidad != null ? { cantidad: s.cantidad } : {}), ...(s.rol != null ? { rol: s.rol } : {}), origen: 'sobrescrito', baseCantidad: it.cantidad };
  });
  const propio = d.minutosDefault != null;
  return { catalogo: [...heredados, ...extras], minutos: propio ? d.minutosDefault : ((base && base.minutosDefault) ?? null), minutosOrigen: propio ? 'propio' : 'heredado' };
}

// Variedades [{id,nombre,delta}] que sobrescriben un plu que el catálogo nuevo ya no tiene (borrarlo perdería su valor → 409).
function huerfanosCatalogo(variedades, catalogoNuevo) {
  const plus = new Set((catalogoNuevo || []).map(it => String(it.plu)));
  return (variedades || []).map(v => ({ id: v.id, nombre: v.nombre, claves: Object.keys((v.delta && v.delta.sobrescribe) || {}).filter(k => !plus.has(k)) }))
    .filter(v => v.claves.length);
}

// Delta sin las quitas que el catálogo nuevo ya no tiene (no se pierde nada). Delta vacío → null.
function podarDelta(delta, catalogoNuevo) {
  if (!delta) return null;
  const plus = new Set((catalogoNuevo || []).map(it => String(it.plu)));
  const { quita, ...resto } = delta;
  const quedan = (quita || []).filter(k => plus.has(String(k)));
  const nuevo = { ...resto, ...(quedan.length ? { quita: quedan } : {}) };
  return deltaVacio(nuevo) ? null : nuevo;
}
const deltaVacio = d => !(d.extras || []).length && !(d.quita || []).length && !Object.keys(d.sobrescribe || {}).length && d.minutosDefault == null;

// Valor más frecuente (empate: el primero que apareció). Valores comparados por JSON.
function moda(valores) {
  const n = new Map();
  for (const v of valores) { const k = JSON.stringify(v); n.set(k, (n.get(k) || 0) + 1); }
  let mejor = null;
  for (const [k, c] of n) if (!mejor || c > mejor[1]) mejor = [k, c];
  return mejor ? JSON.parse(mejor[0]) : null;
}

// Propuesta desde los datos viejos: variedades [{id,nombre,codigos:[{insumos:[{plu,cantidad,rol}], minutosPorUnidad}]}].
// Base = insumos presentes en todas las variedades con códigos (cantidad/rol más frecuentes); minutos = los más frecuentes.
// Delta = diferencias de cada variedad (extras, sobrescribe, minutos). Variedad sin códigos → delta null (hereda todo).
function catalogoDesdeCodigos(variedades) {
  const porVariedad = (variedades || []).map(v => {
    const insumos = (v.codigos || []).flatMap(c => c.insumos || []);
    const plus = [...new Set(insumos.map(it => String(it.plu)))];
    const items = plus.map(plu => ({ plu, ...moda(insumos.filter(it => String(it.plu) === plu).map(it => ({ cantidad: it.cantidad, rol: it.rol || null }))) }));
    const mins = (v.codigos || []).map(c => c.minutosPorUnidad).filter(m => m != null);
    return { v, items, minutos: mins.length ? moda(mins) : null, conCodigos: (v.codigos || []).length > 0 };
  });
  const usadas = porVariedad.filter(x => x.conCodigos);
  const comunes = usadas.length ? usadas[0].items.map(it => it.plu).filter(plu => usadas.every(x => x.items.some(it => it.plu === plu))) : [];
  const catalogo = comunes.map(plu => {
    const { cantidad, rol } = moda(usadas.map(x => { const it = x.items.find(i => i.plu === plu); return { cantidad: it.cantidad, rol: it.rol }; }));
    return { plu, cantidad, ...(rol ? { rol } : {}) };
  });
  const minutosDefault = moda(usadas.map(x => x.minutos).filter(m => m != null));
  const deltaDe = x => {
    if (!x.conCodigos) return null;
    const extras = x.items.filter(it => !comunes.includes(it.plu)).map(({ plu, cantidad, rol }) => ({ plu, cantidad, ...(rol ? { rol } : {}) }));
    const sobrescribe = Object.fromEntries(catalogo.map(b => [b, x.items.find(i => i.plu === b.plu)])
      .filter(([b, it]) => it.cantidad !== b.cantidad || it.rol !== (b.rol || null))
      .map(([b, it]) => [b.plu, { ...(it.cantidad !== b.cantidad ? { cantidad: it.cantidad } : {}), ...(it.rol !== (b.rol || null) && it.rol ? { rol: it.rol } : {}) }])
      .filter(([, s]) => Object.keys(s).length));
    const d = { extras, quita: [], sobrescribe, ...(x.minutos != null && x.minutos !== minutosDefault ? { minutosDefault: x.minutos } : {}) };
    return deltaVacio(d) ? null : d;
  };
  return { base: { catalogo, minutosDefault }, variedades: porVariedad.map(x => ({ id: x.v.id, nombre: x.v.nombre, delta: deltaDe(x) })) };
}

// Modo de recetas del producto (spec 2026-11-24 recetas independientes). Ausente = 'compartida' (base + variedades).
const modoDe = p => (p && p.modoRecetas === 'independiente' ? 'independiente' : 'compartida');
// Variedad = receta de la que puede salir una presentación: en independiente toda receta; en compartida, las que tienen varianteDe.
function esVariedad(producto, recetaId) {
  const r = ((producto && producto.recetas) || {})[recetaId];
  return !!r && (modoDe(producto) === 'independiente' || !!r.varianteDe);
}

module.exports = { modoDe, esVariedad, claveDe, filasDeBase, filasEfectivas, rendimientoVariante, variantesAfectadas, podarQuitas, insumosDe,
  catalogoEfectivo, huerfanosCatalogo, podarDelta, deltaVacio, catalogoDesdeCodigos };
