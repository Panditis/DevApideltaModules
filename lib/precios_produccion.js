'use strict';
// Módulo puro de costeo — Precios, Producción (recetas, variantes, presentaciones). Spec 2026-10-07 §2.1 (fase 4 + 2026-10-13):
// costo real por unidad = mercadería (Σ materias primas ÷ (rendimiento × (1 − merma)) × kg por unidad) + insumos de la
// presentación (envase, etiqueta…) + mano de obra (minutos por unidad × costo hora ÷ 60); sin máquinas ni corrección.
// Sin fs/SQL/Express: costoDe(plu) → { costo, fuente, nombre? } | null lo inyecta la ruta (el costo de cada materia prima
// en su tab, lib/precios_listado_esquema costoEnSuTab). "Nunca optimista": una materia prima sin costo va a faltantes.
// Los precios NO se calculan acá: salen del motor del esquema (lib/precios_esquema) en los routers.
const { redondear2 } = require('./precios_costeo');
const { ERROR_MARGEN, esMargenValido } = require('./precios_esquema');
const herencia = require('./precios_produccion_herencia');

// Campos que una variante hereda de su base salvo que los pise.
const HEREDABLES = ['rendimientoKg', 'mermaPct'];
const NOMBRE_MAX = 60;
const UNIDADES = ['kg', 'u'];

const claveDe = it => (it.plu != null ? String(it.plu) : it.manualId);

// Costo utilizable: número > 0. Un 0 de SIGA es dato faltante, no "gratis" (nunca cero implícito).
function costoValido(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

// Receta con la variante resuelta: materias primas = base con su delta (sobrescribe/quita, lib/precios_produccion_herencia)
// + extras, campos heredados salvo override.
// Un solo nivel: la base de una variante no puede ser a su vez variante. validado nunca se hereda.
// Rendimiento de la variante (kg por tanda): el explícito si lo tiene; si no, el de la base + Σ kg
// de extras (los extras en 'u' no suman). La merma heredada se aplica sobre ese rendimiento total,
// igual que en la base — no hay merma separada para los extras.
function recetaEfectiva(receta, recetasDelProducto) {
  if (!receta.varianteDe) return { ...receta, materiasPrimas: receta.materiasPrimas || [] };
  const base = (recetasDelProducto || {})[receta.varianteDe];
  if (!base) throw new Error(`varianteDe: la receta base "${receta.varianteDe}" no existe`);
  if (base.varianteDe) throw new Error('varianteDe: una variante no puede ser base de otra variante');
  const heredados = Object.fromEntries(HEREDABLES.map(k => [k, receta[k] != null ? receta[k] : base[k]]));
  return { ...receta, ...heredados, rendimientoKg: herencia.rendimientoVariante(receta, base), materiasPrimas: herencia.filasEfectivas(receta, base) };
}

// Línea de costo de una materia prima × cantidad. Sin costo → costoUnit/importe null.
function lineaItem(it, costoDe) {
  const c = costoDe(claveDe(it));
  const costoUnit = costoValido(c && c.costo);
  return {
    plu: claveDe(it), nombre: (c && c.nombre) || null, cantidad: it.cantidad, costoUnit,
    importe: costoUnit == null ? null : redondear2(costoUnit * it.cantidad), fuente: (c && c.fuente) || null,
  };
}

// Acumula líneas en { componentes, costos (snapshot comparable), faltantes }. costos guarda el
// costo unitario, que es lo que se compara al detectar cambios.
function acumular(lineas) {
  return {
    componentes: lineas,
    costos: Object.fromEntries(lineas.map(l => [l.plu, l.costoUnit])),
    faltantes: lineas.filter(l => l.importe == null).map(l => l.plu),
  };
}

const sumaImportes = lineas => redondear2(lineas.reduce((s, l) => s + l.importe, 0));

// Mano de obra de una unidad: minutos por unidad × costo hora global (Configuración › Costos, costeo.json costoHora) ÷ 60.
// Sin minutos → null (no hay línea). Sin costo hora → importe 0 con sinCostoHora (aviso 'costoHora', no faltante: se carga
// en Configuración). El snapshot guarda el IMPORTE (clave _manoObra): cambiar los minutos o el costo hora marca "a revisar".
const CLAVE_MO = '_manoObra';
function lineaManoDeObra(minutosPorUnidad, costoHora) {
  const minutos = Number(minutosPorUnidad);
  if (!(minutos > 0)) return null;
  const ch = costoValido(costoHora);
  return { plu: CLAVE_MO, nombre: 'Mano de obra', cantidad: minutos, costoUnit: ch, importe: ch == null ? 0 : redondear2(minutos * ch / 60),
    fuente: 'config', rol: 'mo', sinCostoHora: ch == null };
}
// Suma la MO (si hay) a un costeo por unidad { componentes, costos, faltantes }: línea, snapshot, aviso y costo total.
function conManoDeObra({ componentes, costos, faltantes }, minutosPorUnidad, costoHora) {
  const mo = lineaManoDeObra(minutosPorUnidad, costoHora);
  const lineas = mo ? [...componentes, mo] : componentes;
  return {
    componentes: lineas, costos: mo ? { ...costos, [CLAVE_MO]: mo.importe } : costos, faltantes,
    costoUnidad: faltantes.length ? null : sumaImportes(lineas), avisos: mo && mo.sinCostoHora ? ['costoHora'] : [],
  };
}

// Costeo de una receta (o variante) por batch y por kg neto de merma:
// costoKg = costoBatch / (rendimientoKg × (1 − mermaPct/100)), costoBatch = Σ materias primas.
function costearReceta({ receta, recetasDelProducto, costoDe } = {}) {
  const ef = recetaEfectiva(receta, recetasDelProducto);
  const { componentes, costos, faltantes } = acumular(ef.materiasPrimas.map(mp => lineaItem(mp, costoDe)));
  const rend = Number(ef.rendimientoKg);
  const merma = Number(ef.mermaPct) || 0;
  if (!(rend > 0)) faltantes.push('rendimientoKg');
  if (merma < 0 || merma >= 100) faltantes.push('mermaPct');
  const costoBatch = faltantes.length ? null : sumaImportes(componentes);
  const costoKg = costoBatch == null ? null : redondear2(costoBatch / (rend * (1 - merma / 100)));
  // Variedad: cuánto suman los ingredientes de la base (fila fija "Receta base" en su tabla de extras).
  const nBase = ef.varianteDe ? herencia.filasDeBase(receta, (recetasDelProducto || {})[ef.varianteDe] || {}).length : 0;
  const deBase = componentes.slice(0, nBase);
  const baseIng = ef.varianteDe ? { costoBaseIngredientes: deBase.some(l => l.importe == null) ? null : sumaImportes(deBase) } : {};
  // Variedad: desglose del producto terminado por tanda para la UI (los extras son para una tanda de la
  // base y suman peso; los extras en 'u' no suman). Sólo datos: la cuenta de costo no cambia.
  const kg3 = n => Math.round(n * 1000) / 1000;
  const extras = receta.extras || [];
  const desglose = ef.varianteDe ? { desglose: {
    baseKg: Number(((recetasDelProducto || {})[ef.varianteDe] || {}).rendimientoKg) || null,
    extrasKg: kg3(extras.filter(e => (e.unidad || 'kg') === 'kg').reduce((t, e) => t + (Number(e.cantidad) || 0), 0)),
    extrasEnUnidades: extras.some(e => e.unidad === 'u'),
    totalKg: rend > 0 ? rend : null, rendimientoPropio: receta.rendimientoKg != null,
    mermaPct: merma, utilKg: rend > 0 ? kg3(rend * (1 - merma / 100)) : null,
  } } : {};
  return {
    ...baseIng, ...desglose,
    nombre: ef.nombre, varianteDe: ef.varianteDe || null,
    rendimientoKg: rend > 0 ? rend : null, kgUtiles: rend > 0 && merma >= 0 && merma < 100 ? rend * (1 - merma / 100) : null,
    costoBatch, costoKg, componentes, costos, faltantes,
  };
}

// Costeo de una presentación (PLU vendible): kg de receta × costo/kg de la receta (mercadería) + insumos por unidad (rol
// 'insumo', costo de su tab) + mano de obra. Hereda los faltantes de su receta; un insumo sin costo es faltante (nunca 0).
// Snapshot = el de la receta + cada insumo + la MO: una materia prima que sube marca la receta Y cada presentación que la usa.
function costearPresentacion({ plu, nombre = null, presentacion, recetaCosteada, costoDe = () => null, costoHora = null } = {}) {
  const p = presentacion || {};
  const kg = Number(p.kgPorUnidad);
  const costoKg = recetaCosteada ? recetaCosteada.costoKg : null;
  const receta = {
    plu: '_receta', nombre: recetaCosteada ? recetaCosteada.nombre : null, cantidad: kg, costoUnit: costoKg,
    importe: costoKg == null || !(kg > 0) ? null : redondear2(costoKg * kg), fuente: 'receta',
  };
  const insumos = acumular((p.insumos || []).map(it => ({ ...lineaItem(it, costoDe), rol: 'insumo' })));
  const faltantes = [...new Set([...(recetaCosteada ? recetaCosteada.faltantes : ['receta']), ...(kg > 0 ? [] : ['kgPorUnidad']), ...insumos.faltantes])];
  // Materias primas de la receta llevadas a UNA unidad (× kg por unidad ÷ kg útiles de la tanda): el "Ver detalle" del
  // modal de precios. Sólo para mostrar: el costo sigue saliendo de costo/kg × kg (la suma puede diferir por redondeo).
  const f = recetaCosteada && recetaCosteada.kgUtiles > 0 && kg > 0 ? kg / recetaCosteada.kgUtiles : null;
  const materiasPrimas = f == null ? [] : recetaCosteada.componentes.map(l => ({
    ...l, cantidad: redondear4(l.cantidad * f), importe: l.importe == null ? null : redondear2(l.importe * f), rol: 'mp' }));
  const total = conManoDeObra({ componentes: [receta, ...insumos.componentes],
    costos: { ...(recetaCosteada ? recetaCosteada.costos : {}), ...insumos.costos }, faltantes }, p.minutosPorUnidad, costoHora);
  return { plu, nombre, recetaId: p.recetaId, ...total, materiasPrimas };
}

// Δ% de antes → ahora, 1 decimal (como compararConVigente). null si falta uno solo o antes es 0.
function deltaPct(antes, ahora) {
  if (antes == null || ahora == null) return antes == ahora ? 0 : null; // eslint-disable-line eqeqeq
  if (antes === ahora) return 0;
  if (antes === 0) return null;
  return +(((ahora - antes) / antes) * 100).toFixed(1);
}

// Compara los costos actuales contra el snapshot validado (pull, no eventos). 'cambio' si algún
// componente se movió más que toleranciaPct (el borde es ok), pasó a faltar, o se agregó/quitó.
// deltaPct = variación del costo total validado (costoKg o costoUnidad) contra costoActual.
function detectarCambios({ validado, costosActuales, costoActual = null, toleranciaPct } = {}) {
  if (!validado || !validado.costos) return { estado: 'sin-validar', deltaPct: null, componentes: [], nuevos: [], quitados: [] };
  const antes = validado.costos;
  const ahora = costosActuales || {};
  const tol = Number(toleranciaPct) || 0;
  const nuevos = Object.keys(ahora).filter(k => !Object.hasOwn(antes, k));
  const quitados = Object.keys(antes).filter(k => !Object.hasOwn(ahora, k));
  const componentes = Object.keys(ahora).filter(k => Object.hasOwn(antes, k))
    .map(k => ({ plu: k, antes: antes[k], ahora: ahora[k], deltaPct: deltaPct(antes[k], ahora[k]) }))
    .filter(c => c.deltaPct === null || Math.abs(c.deltaPct) > tol);
  const hayCambio = componentes.length || nuevos.length || quitados.length;
  const costoValidado = validado.costoKg !== undefined ? validado.costoKg : validado.costoUnidad;
  return { estado: hayCambio ? 'cambio' : 'ok', deltaPct: deltaPct(costoValidado, costoActual), componentes, nuevos, quitados };
}

// Snapshot a guardar como `validado` de una receta (costoKg) o presentación (costoUnidad).
function snapshotDe(costeo, fecha) {
  const total = costeo.costoKg !== undefined ? { costoKg: costeo.costoKg } : { costoUnidad: costeo.costoUnidad };
  return { fecha, ...total, costos: { ...costeo.costos } };
}

function conEstado(costeo, validado, toleranciaPct, costoActual) {
  const cambios = detectarCambios({ validado, costosActuales: costeo.costos, costoActual, toleranciaPct });
  return { ...costeo, estado: cambios.estado, cambios };
}

// "A revisar" (spec §2.1): materias primas cuyo costo se movió desde la última validación, con nombre, costo anterior y
// nuevo (agregadas: antes null; quitadas: ahora null). antes/ahora = costos del snapshot validado y actuales. Sin
// estado 'cambio' → null.
function revisionDe(cambios, antes = {}, ahora = {}, nombres = {}) {
  if (!cambios || cambios.estado !== 'cambio') return null;
  return [...cambios.componentes.map(c => c.plu), ...cambios.nuevos, ...cambios.quitados]
    .map(plu => ({ plu, nombre: nombres[plu] || null, antes: antes[plu] ?? null, ahora: ahora[plu] ?? null }));
}

const mapValores = (obj, fn) => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [k, fn(v, k)]));

// ── Envasado Apidelta (ej. mieles): Familia › Variedad › PLUs (spec 2026-11-24 envasado simple) ──
// Un producto envasado = una VARIEDAD: { tipo: 'envasado', familia, nombre (variedad), presentaciones: { plu: { kgPorUnidad,
// granelPlu, componentes: [{ plu, cantidad, rol: 'envase'|'tapa'|'extra' }], minutosPorUnidad?, validado? } },
// margenEspecial?, creado }. Cada PLU de venta = su granel × kg por unidad + envase + tapa + extras + mano de obra, cada
// uno con el costo de su tab (costoDe). Sin rendimiento ni merma. Sin costo → faltante con su PLU (nunca 0).
// costearEnvasado costea UN PLU (vista plana { plu, nombre, granelPlu, kgPorUnidad, componentes, minutosPorUnidad }).
function costearEnvasado({ producto, costoDe, costoHora = null } = {}) {
  const p = producto || {};
  const kg = Number(p.kgPorUnidad);
  const granel = p.granelPlu == null ? [] : [{ ...lineaItem({ plu: String(p.granelPlu), cantidad: kg }, costoDe), rol: 'granel' }];
  const empaque = (p.componentes || []).map(it => ({ ...lineaItem(it, costoDe), rol: 'empaque' }));
  const { componentes, costos, faltantes } = acumular([...granel, ...empaque]);
  const falta = [...faltantes, ...(granel.length ? [] : ['granelPlu']), ...(kg > 0 ? [] : ['kgPorUnidad'])];
  return { plu: p.plu, nombre: p.nombre || null, ...conManoDeObra({ componentes, costos, faltantes: falta }, p.minutosPorUnidad, costoHora) };
}

// Variedad envasada con la forma de costearProducto: cada PLU es una presentación (listado, alertas, toast y validar la
// tratan igual que a una presentación de receta), con su snapshot validado en la presentación.
function costearProductoEnvasado({ producto, costoDe, toleranciaPct, costoHora }) {
  const presentaciones = mapValores(producto.presentaciones, (pr, plu) => {
    const c = costearEnvasado({ producto: { ...pr, plu }, costoDe, costoHora });
    const conCambios = conEstado(c, pr.validado, toleranciaPct, c.costoUnidad);
    const nombres = Object.fromEntries(c.componentes.filter(l => l.nombre).map(l => [l.plu, l.nombre]));
    return { ...conCambios, revisar: revisionDe(conCambios.cambios, (pr.validado || {}).costos, c.costos, nombres) };
  });
  const filas = Object.values(presentaciones);
  return {
    nombre: producto.nombre, tipo: 'envasado', recetas: {}, presentaciones,
    resumen: { alertas: filas.filter(f => f.estado === 'cambio').length, faltantes: filas.filter(f => f.faltantes.length).length },
  };
}

// Migración perezosa (al leer, idempotente). 1) Envasado viejo de UN PLU ({ nombre, plu, kgPorUnidad, componentes, validado? })
// → variedad con ese PLU como única presentación; familia = primera palabra del nombre ("Miel Pradera 10Kg" → Miel › "Pradera
// 10Kg"; una sola palabra queda de nombre, sin familia). 2) Spec 2026-11-24: el granel de la variedad pasa a cada presentación
// que no tenga; roles envase/tapa se conservan (el segundo del mismo rol, etiqueta o sin rol → 'extra'); se descartan
// granelPlu, insumosDelta, catalogoInsumos y minutosDefault del producto. Otro tipo → el mismo objeto.
const ROLES_ENVASADO = ['envase', 'tapa', 'extra'];
function deUnPlu(p) {
  const { plu, kgPorUnidad, componentes, validado, ...resto } = p;
  const [primera, ...demas] = String(p.nombre || '').trim().split(/\s+/);
  const [familia, nombre] = demas.length ? [primera, demas.join(' ')] : ['', p.nombre];
  return { ...resto, familia, nombre, presentaciones: { [plu]: { kgPorUnidad, componentes: componentes || [], ...(validado ? { validado } : {}) } } };
}
function migrarPresentacionEnvasada(pr, granelVariedad) {
  const o = objeto(pr);
  const vistos = new Set();
  const componentes = (Array.isArray(o.componentes) ? o.componentes : []).filter(c => c && c.plu != null && c.plu !== '').map(c => {
    const unico = (c.rol === 'envase' || c.rol === 'tapa') && !vistos.has(c.rol);
    if (unico) vistos.add(c.rol);
    return { plu: String(c.plu), cantidad: c.cantidad, rol: unico ? c.rol : 'extra' };
  });
  const granel = o.granelPlu ?? granelVariedad;
  return { ...o, ...(granel == null ? {} : { granelPlu: String(granel) }), componentes };
}
function normalizarEnvasado(p) {
  if (!p || p.tipo !== 'envasado') return p;
  const v = p.presentaciones || p.plu == null ? p : deUnPlu(p);
  const { granelPlu, insumosDelta: _d, catalogoInsumos: _c, minutosDefault: _m, ...resto } = v;
  return { ...resto, presentaciones: mapValores(v.presentaciones, pr => migrarPresentacionEnvasada(pr, granelPlu)) };
}

// PLUs de venta de Producción (presentaciones de recetas y PLUs envasados): se venden con el precio de Producción, así que
// no se listan en Reventa. Materias primas, granel e insumos no entran (siguen en su tab).
function plusVentaProduccion(productos) {
  return new Set(Object.values(productos || {}).flatMap(p => Object.keys((normalizarEnvasado(p) || {}).presentaciones || {})));
}

// Todo el producto costeado + estado de cambio y "a revisar" de cada receta/presentación. Una sola función para
// selector, detalle, listado y toast: nunca muestran cosas distintas.
// costoHora: el global de Configuración › Costos (mano de obra de presentaciones y PLUs envasados).
function costearProducto({ producto, costoDe, toleranciaPct, costoHora = null } = {}) {
  if (producto.tipo === 'envasado') return costearProductoEnvasado({ producto, costoDe, toleranciaPct, costoHora });
  const recetasIn = producto.recetas || {};
  const costeadas = mapValores(recetasIn, (r, id) => {
    const c = costearReceta({ receta: r, recetasDelProducto: recetasIn, costoDe });
    return conEstado({ id, ...c }, r.validado, toleranciaPct, c.costoKg);
  });
  const nombres = Object.fromEntries(Object.values(costeadas).flatMap(r => r.componentes.map(l => [l.plu, l.nombre])).filter(([, n]) => n));
  const conRevision = (f, validado, propios = {}) => ({ ...f, revisar: revisionDe(f.cambios, (validado || {}).costos, f.costos, { ...nombres, ...propios }) });
  const recetas = mapValores(costeadas, (r, id) => conRevision(r, recetasIn[id].validado));
  const presentaciones = mapValores(producto.presentaciones, (p, plu) => {
    const c = costearPresentacion({ plu, nombre: p.nombre || null, presentacion: p, recetaCosteada: recetas[p.recetaId], costoDe, costoHora });
    // Dato viejo: presentación sobre una receta base (decisión 14 pide una variedad). Se costea igual y avisa.
    const receta = recetasIn[p.recetaId];
    const avisos = [...(receta && !herencia.esVariedad(producto, p.recetaId) ? ['variedad'] : []), ...c.avisos];
    const propios = Object.fromEntries(c.componentes.filter(l => l.nombre && l.plu !== '_receta').map(l => [l.plu, l.nombre])); // insumos y MO
    return { ...conRevision(conEstado(c, p.validado, toleranciaPct, c.costoUnidad), p.validado, propios), avisos, formulaSiga: formulaParaSiga(producto, plu) };
  });
  const filas = [...Object.values(recetas), ...Object.values(presentaciones)];
  return {
    nombre: producto.nombre, recetas, presentaciones,
    resumen: { alertas: filas.filter(f => f.estado === 'cambio').length, faltantes: filas.filter(f => f.faltantes.length).length },
  };
}

// Decisión 12: los extras de una variedad son "por tanda de la base". Si la base cambia su kg por
// tanda, sus variedades escalan extras (y su rendimientoKg explícito, si lo tienen) por el mismo factor,
// a 4 decimales. `validado` no se toca: si el costo por kg se mueve, queda visible como 'cambio'.
const redondear4 = n => Math.round(n * 1e4) / 1e4;
function escalarVariantes(recetas, baseId, factor) {
  if (!(Number(factor) > 0) || factor === 1) return recetas;
  return Object.fromEntries(Object.entries(recetas || {}).map(([id, r]) => {
    if (!r || r.varianteDe !== baseId) return [id, r];
    const extras = (r.extras || []).map(e => ({ ...e, cantidad: redondear4(Number(e.cantidad) * factor) }));
    const rend = r.rendimientoKg != null ? { rendimientoKg: redondear4(Number(r.rendimientoKg) * factor) } : {};
    const sob = r.sobrescribe ? { sobrescribe: mapValores(r.sobrescribe, c => redondear4(Number(c) * factor)) } : {};
    return [id, { ...r, extras, ...rend, ...sob }];
  }));
}

// Decisión 13: el módulo NO escribe en SIGA. Para que el usuario cargue la fórmula a mano: componentes
// por UNIDAD vendida. Ingredientes de la variedad (base + extras) por unidad vendida = cantidad / rendimiento efectivo ×
// kgPorUnidad (4 decimales, su unidad) + los insumos de la presentación con su cantidad por unidad ('u').
function formulaParaSiga(producto, clave) {
  const pres = ((producto && producto.presentaciones) || {})[clave];
  const receta = pres && (producto.recetas || {})[pres.recetaId];
  if (!receta) return [];
  let ef;
  try { ef = recetaEfectiva(receta, producto.recetas); } catch { return []; }
  const rend = Number(ef.rendimientoKg), kg = Number(pres.kgPorUnidad);
  const ingredientes = rend > 0 && kg > 0 ? ef.materiasPrimas.map(mp => ({
    plu: String(mp.plu), cantidad: redondear4(Number(mp.cantidad) / rend * kg), unidad: mp.unidad || 'kg', origen: 'ingrediente',
  })) : [];
  const insumos = (pres.insumos || []).map(it => ({ plu: String(it.plu), cantidad: it.cantidad, unidad: 'u', origen: 'insumo' }));
  return [...ingredientes, ...insumos];
}

// Alertas para el toast: sólo estado 'cambio' (sin-validar no avisa). Mayor |Δ%| primero.
// productosCosteados = { productoId: costearProducto(...) }.
function resumenAlertas(productosCosteados) {
  const items = Object.entries(productosCosteados || {}).flatMap(([productoId, p]) =>
    [['receta', p.recetas], ['presentacion', p.presentaciones]].flatMap(([tipo, filas]) =>
      Object.entries(filas || {}).filter(([, f]) => f.estado === 'cambio').map(([id, f]) => ({
        productoId, producto: p.nombre, tipo, id, nombre: f.nombre || id, deltaPct: f.cambios.deltaPct, componentes: f.revisar || [],
      }))));
  const orden = i => Math.abs(i.deltaPct == null ? 0 : i.deltaPct);
  return { total: items.length, items: [...items].sort((a, b) => orden(b) - orden(a)) };
}

// ── Validadores (rechazo fuerte con throw, mismo patrón que validarCostosExtra) ──

function objeto(b) { return b && typeof b === 'object' ? b : {}; }

function texto(v, campo) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > NOMBRE_MAX) throw new Error(`${campo}: texto de 1 a ${NOMBRE_MAX} caracteres`);
  return s;
}

function pluValido(v, campo) {
  const s = v == null ? '' : String(v).trim();
  if (!/^\d+$/.test(s)) throw new Error(`${campo}: debe ser un PLU numérico`);
  return s;
}

function positivo(v, campo) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new Error(`${campo}: debe ser un número mayor a 0`);
  return v;
}

// Minutos por unidad (mano de obra): número finito ≥ 0.
function noNegativo(v, campo) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`${campo}: debe ser un número desde 0`);
  return v;
}

function mermaValida(v, campo) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v >= 100) throw new Error(`${campo}: debe ser un % de 0 a menos de 100`);
  return v;
}

const opcional =(b, k, fn) => (b[k] == null ? {} : { [k]: fn(b[k], k) });

const MODOS_RECETAS = ['compartida', 'independiente'];
// modoRecetas sólo se devuelve si es 'independiente' (ausente = compartida: los productos viejos no se reescriben).
function validarProducto(body) {
  const b = objeto(body);
  if (b.modoRecetas != null && !MODOS_RECETAS.includes(b.modoRecetas)) throw new Error('modoRecetas: debe ser compartida o independiente');
  return { nombre: texto(b.nombre, 'nombre'), ...(b.modoRecetas === 'independiente' ? { modoRecetas: 'independiente' } : {}) };
}

// Margen especial del producto: puntos % por canal que se suman al margen general del canal en todas sus presentaciones.
// Cada canal es opcional (null / 0 = sin especial), misma regla que las tablas de margen (> −100, sin tope). Vacío → null (se borra).
// campo = nombre en los errores: el mismo validador sirve para el ajuste de margen del producto (costeo.margenProducto).
const CANALES_MARGEN = ['minorista', 'pack', 'bulto'];
// conCero: el 0 se guarda (margen fijo del producto: 0 % es un margen válido). valida/error: otra regla por canal (precio fijo).
function validarMargenEspecial(body, campo = 'margenEspecial', { conCero = false, valida = esMargenValido, error = ERROR_MARGEN } = {}) {
  const b = objeto(body);
  const ajena = Object.keys(b).find(k => !CANALES_MARGEN.includes(k));
  if (ajena) throw new Error(`${campo}: canal desconocido "${ajena}" (${CANALES_MARGEN.join(', ')})`);
  const limpio = Object.fromEntries(CANALES_MARGEN.filter(c => b[c] != null && (conCero || b[c] !== 0)).map(c => {
    const v = b[c];
    if (!valida(v)) throw new Error(`${campo}.${c}: ${error}`);
    return [c, v];
  }));
  return Object.keys(limpio).length ? limpio : null;
}
// Margen del producto (costeo.margenProducto): { modo, minorista?, pack?, bulto? }. modo 'fijo' = el valor es el margen del
// canal (0 vale); 'ajuste' = puntos % que se suman (0 = sin ajuste). Sin modo → 'ajuste' (como lo guardado antes del modo).
// Sin ningún canal → null (se borra). El precio fijo de Reventa NO vive acá: es costeo.precioFijo (validarPrecioFijo).
const MODOS_MARGEN_PRODUCTO = ['fijo', 'ajuste'];
function validarMargenProducto(body) {
  const { modo = 'ajuste', ...canales } = objeto(body);
  if (!MODOS_MARGEN_PRODUCTO.includes(modo)) throw new Error(`margenProducto.modo: debe ser ${MODOS_MARGEN_PRODUCTO.join(' o ')}`);
  const limpio = validarMargenEspecial(canales, 'margenProducto', { conCero: modo === 'fijo' });
  return limpio ? { modo, ...limpio } : null;
}

// Precio fijo de un producto de Reventa (costeo.precioFijo[plu]): { minorista?, pack?, bulto? }. minorista = precio final con IVA;
// pack/bulto = precio neto sin IVA por unidad. Cada canal es opcional (null = sin precio en ese canal) y, si viene, un número > 0
// con hasta 2 decimales (el 0 no es un precio). Sin ningún canal → null (se borra). Que el PLU sea de Reventa lo exige la ruta.
const esPrecioValido = v => typeof v === 'number' && Number.isFinite(v) && v > 0 && Math.round(v * 100) / 100 === v;
function validarPrecioFijo(body) {
  return validarMargenEspecial(body, 'precioFijo', { conCero: true, valida: esPrecioValido, error: 'El precio debe ser mayor a 0 y tener hasta 2 decimales' });
}

function validarMateriasPrimas(lista, campo) {
  if (!Array.isArray(lista)) throw new Error(`${campo}: debe ser una lista`);
  return lista.map((it, i) => {
    if (!it || typeof it !== 'object') throw new Error(`${campo}[${i}]: ítem inválido`);
    const unidad = it.unidad == null ? 'kg' : it.unidad;
    if (!UNIDADES.includes(unidad)) throw new Error(`${campo}[${i}].unidad: debe ser ${UNIDADES.join(' o ')}`);
    return { plu: pluValido(it.plu, `${campo}[${i}].plu`), cantidad: positivo(it.cantidad, `${campo}[${i}].cantidad`), unidad };
  });
}

// Variante: un solo nivel, base existente del mismo producto, y la receta que se guarda no puede
// ser base de otras variantes (quedaría variante de variante).
function validarVariante(b, recetas, recetaId) {
  if (b.varianteDe === recetaId) throw new Error('varianteDe: una receta no puede ser variante de sí misma');
  const base = recetas[b.varianteDe];
  if (!base) throw new Error(`varianteDe: la receta base "${b.varianteDe}" no existe`);
  if (base.varianteDe) throw new Error('varianteDe: no se puede crear una variante de una variante');
  if (Object.values(recetas).some(r => r && r.varianteDe === recetaId)) {
    throw new Error(`varianteDe: "${recetaId}" tiene variantes, no puede pasar a ser variante`);
  }
  return {
    varianteDe: b.varianteDe, extras: validarMateriasPrimas(b.extras || [], 'extras'),
    ...validarDelta(b, base), ...opcional(b, 'rendimientoKg', positivo),
  };
}

// Delta sobre la base: sobrescribe { clave: cantidad > 0 } y quita [clave], sólo claves de filas de la base y no las dos a la
// vez sobre la misma fila. Vacíos no se guardan.
function validarDelta(b, base) {
  const claves = new Set((base.materiasPrimas || []).map(herencia.claveDe));
  const deLaBase = (k, campo) => { if (!claves.has(k)) throw new Error(`${campo}: "${k}" no es una fila de la receta base`); return k; };
  const sobIn = b.sobrescribe == null ? {} : b.sobrescribe;
  if (typeof sobIn !== 'object' || Array.isArray(sobIn)) throw new Error('sobrescribe: debe ser un objeto { clave: cantidad }');
  const sobrescribe = Object.fromEntries(Object.entries(sobIn).map(([k, v]) => [deLaBase(String(k), 'sobrescribe'), positivo(v, `sobrescribe.${k}`)]));
  if (b.quita != null && !Array.isArray(b.quita)) throw new Error('quita: debe ser una lista de claves');
  const quita = [...new Set((b.quita || []).map(k => deLaBase(String(k), 'quita')))];
  const ambas = quita.find(k => Object.hasOwn(sobrescribe, k));
  if (ambas) throw new Error(`"${ambas}": no puede estar en quita y sobrescribe a la vez`);
  return { ...(Object.keys(sobrescribe).length ? { sobrescribe } : {}), ...(quita.length ? { quita } : {}) };
}

// Body limpio de una receta (sólo claves conocidas). `validado` no se toca: editar la receta
// no re-valida (lo conserva la ruta).
function validarReceta(body, producto, recetaId) {
  const b = objeto(body);
  const recetas = (producto && producto.recetas) || {};
  const indep = herencia.modoDe(producto) === 'independiente';
  const ajeno = indep && ['varianteDe', 'extras', 'sobrescribe', 'quita'].find(k => b[k] != null);
  if (ajeno) throw new Error(`${ajeno}: no aplica en recetas independientes`);
  const nucleo = indep ? validarBase(b, 'la receta') : b.varianteDe != null ? validarVariante(b, recetas, recetaId) : validarBase(b);
  return {
    nombre: texto(b.nombre, 'nombre'), ...nucleo,
    ...opcional(b, 'mermaPct', mermaValida),
  };
}

function validarBase(b, quien = 'la receta base') {
  const materiasPrimas = validarMateriasPrimas(b.materiasPrimas, 'materiasPrimas');
  if (!materiasPrimas.length) throw new Error(`materiasPrimas: ${quien} necesita al menos una materia prima`);
  return { rendimientoKg: positivo(b.rendimientoKg, 'rendimientoKg'), materiasPrimas };
}

// Una receta no se borra si es base de variantes o la usa alguna presentación.
function validarBorrarReceta(producto, recetaId) {
  const p = objeto(producto);
  const variantes = Object.entries(p.recetas || {}).filter(([, r]) => r && r.varianteDe === recetaId).map(([id]) => id);
  if (variantes.length) throw new Error(`no se puede borrar: tiene variantes (${variantes.join(', ')})`);
  const usos = Object.entries(p.presentaciones || {}).filter(([, pr]) => pr && pr.recetaId === recetaId).map(([plu]) => plu);
  if (usos.length) throw new Error(`no se puede borrar: la usan las presentaciones ${usos.join(', ')}`);
}

// Body limpio de una presentación. Un PLU de presentación pertenece a un solo producto.
// Clave de presentación: PLU de SIGA o provisoria "n-<slug>" (todavía no está en SIGA; decisión 13).
const CLAVE_PROVISORIA = /^n-[a-z0-9-]{1,40}$/;
function clavePresentacion(v) {
  const s = v == null ? '' : String(v).trim();
  if (CLAVE_PROVISORIA.test(s)) return s;
  return pluValido(s, 'plu');
}

// Nombre de un producto para mensajes y listas: una variedad envasada va con su familia ("Miel Pradera").
const nombreProducto = p => (p.tipo === 'envasado' ? `${p.familia || ''} ${p.nombre}`.trim() : p.nombre);

// Dueño de un PLU de venta fuera de quien edita (otro producto, u otra variedad del mismo producto Con receta). null = libre.
// Única fuente de verdad: la usan el chequeo por celda (rutas de Códigos) y los validadores de abajo.
function duenioDe(productos, plu, productoId, recetaId) {
  for (const [id, p] of Object.entries(productos || {})) {
    const pr = p && (p.presentaciones || {})[plu];
    if (!pr) continue;
    const mismo = id === productoId && (p.tipo === 'envasado' || pr.recetaId === recetaId);
    if (!mismo) return { productoId: id, producto: nombreProducto(p), recetaId: pr.recetaId || null };
  }
  return null;
}

// Un PLU de venta pertenece a un solo producto: presentación de una receta o PLU de una variedad envasada. Dentro del mismo
// producto no se exige acá (la variedad dueña la controla la ruta de Códigos).
function duenioDelPlu(todosLosProductos, plu, productoId) {
  const d = duenioDe(todosLosProductos, plu, productoId);
  if (d && d.productoId !== productoId) throw new Error(`plu: la presentación ${plu} ya pertenece al producto "${d.producto}"`);
}

// Insumos de un PLU envasado: [{ plu, cantidad > 0 }] sin repetir, ni el granel ni el propio PLU.
const COMPONENTES_MAX = 100;
// Rol opcional de un insumo (columnas de la grilla de Códigos); sin rol = "Otros". No se deduce de SIGA.
const ROLES_INSUMO = ['envase', 'tapa', 'etiqueta'];
function validarInsumosEnvasado(lista, { plu, granelPlu, campo }) {
  const l = lista == null ? [] : lista;
  if (!Array.isArray(l) || l.length > COMPONENTES_MAX) throw new Error(`${campo}: debe ser una lista de hasta ${COMPONENTES_MAX}`);
  const componentes = l.map((it, i) => {
    const c = objeto(it);
    if (c.rol != null && !ROLES_INSUMO.includes(c.rol)) throw new Error(`${campo}[${i}].rol: debe ser ${ROLES_INSUMO.join(', ')} o vacío`);
    return { plu: pluValido(c.plu, `${campo}[${i}].plu`), cantidad: positivo(c.cantidad, `${campo}[${i}].cantidad`), ...(c.rol ? { rol: c.rol } : {}) };
  });
  const vistos = new Set();
  for (const c of componentes) {
    if (c.plu === granelPlu) throw new Error(`${campo}: el PLU ${c.plu} ya es el granel`);
    if (c.plu === plu) throw new Error(`${campo}: el PLU ${c.plu} es el mismo PLU que se vende`);
    if (vistos.has(c.plu)) throw new Error(`${campo}: PLU ${c.plu} repetido`);
    vistos.add(c.plu);
  }
  return componentes;
}

// Body limpio de una variedad envasada (alta / renombrado): familia y nombre. Los PLUs se cargan en Códigos
// (validarPresentacionEnvasada); validado, creado y margenEspecial los conserva la ruta. Familia: texto libre, puede ir vacía.
// Familia vacía (variedades sin familia) en la URL de las rutas de familia: '~' (no se acepta como nombre de familia).
const FAMILIA_VACIA = '~';
function validarEnvasado(body) {
  const b = objeto(body);
  const familia = typeof b.familia === 'string' ? b.familia.trim() : '';
  if (familia.length > NOMBRE_MAX) throw new Error(`familia: texto de hasta ${NOMBRE_MAX} caracteres`);
  if (familia === FAMILIA_VACIA) throw new Error(`familia: "${FAMILIA_VACIA}" está reservado (familia vacía)`);
  return { tipo: 'envasado', familia, nombre: texto(b.nombre, 'nombre'), presentaciones: {} };
}
const validarFamilia = v => texto(v, 'familia');

// Un código envasado en la forma de la API ({ kgPorUnidad, granelPlu, envase?, tapa?, extras?, minutosPorUnidad? }) → la forma
// guardada { kgPorUnidad, granelPlu, componentes: [{ plu, cantidad, rol }], minutosPorUnidad? }. Envase y tapa: a lo sumo uno,
// cantidad 1 por defecto. Granel: no es PLU de venta de nadie (ni el propio ni otro del lote: plusLote). Sin PLU repetido
// entre granel/envase/tapa/extras. Que existan en SIGA lo chequea la ruta (una sola consulta). validado lo conserva la ruta.
// Código mayorista (spec 2026-11-24): 'pack' | 'bulto'; null/omitido = no mayorista. → { mayorista } o {} (no se guarda null).
function validarMayorista(v) {
  if (v == null) return {};
  if (v !== 'pack' && v !== 'bulto') throw new Error('mayorista: debe ser pack o bulto');
  return { mayorista: v };
}

function validarPresentacionEnvasada(body, todosLosProductos, { plu, productoId, plusLote = [] } = {}) {
  const b = objeto(body);
  const pluOk = pluValido(plu, 'plu');
  duenioDelPlu(todosLosProductos, pluOk, productoId);
  const kgPorUnidad = positivo(b.kgPorUnidad, 'kgPorUnidad');
  const granelPlu = pluValido(b.granelPlu, 'granelPlu');
  const duenio = duenioDe(todosLosProductos, granelPlu, null);
  if (duenio) throw new Error(`granelPlu: el PLU ${granelPlu} es una presentación del producto "${duenio.producto}"`);
  if (granelPlu === pluOk || plusLote.includes(granelPlu)) throw new Error(`granelPlu: el PLU ${granelPlu} es un PLU de venta`);
  const filas = [...componenteUnico(b.envase, 'envase'), ...componenteUnico(b.tapa, 'tapa'), ...extrasEnvasado(b.extras)];
  const vistos = new Set();
  for (const [campo, c] of filas) {
    if (c.plu === granelPlu) throw new Error(`${campo}: el PLU ${c.plu} ya es el granel`);
    if (c.plu === pluOk) throw new Error(`${campo}: el PLU ${c.plu} es el mismo PLU que se vende`);
    if (vistos.has(c.plu)) throw new Error(`${campo}: PLU ${c.plu} repetido`);
    vistos.add(c.plu);
  }
  return { kgPorUnidad, granelPlu, componentes: filas.map(([, c]) => c), ...opcional(b, 'minutosPorUnidad', noNegativo), ...validarMayorista(b.mayorista) };
}
// Envase / tapa: null = no tiene; { plu, cantidad? } (cantidad 1 por defecto). → [[campo, componente]] (0 o 1).
function componenteUnico(v, rol) {
  if (v == null) return [];
  const c = objeto(v);
  return [[`${rol}.plu`, { plu: pluValido(c.plu, `${rol}.plu`), cantidad: c.cantidad == null ? 1 : positivo(c.cantidad, `${rol}.cantidad`), rol }]];
}
function extrasEnvasado(lista) {
  const l = lista == null ? [] : lista;
  if (!Array.isArray(l) || l.length > COMPONENTES_MAX) throw new Error(`extras: debe ser una lista de hasta ${COMPONENTES_MAX}`);
  return l.map((e, i) => [`extras[${i}].plu`, { plu: pluValido(objeto(e).plu, `extras[${i}].plu`), cantidad: positivo(objeto(e).cantidad, `extras[${i}].cantidad`), rol: 'extra' }]);
}
// [campo, plu] de cada PLU de un código envasado guardado (chequeo de SIGA con el mensaje de su celda).
function camposPluEnvasado(pr) {
  let i = 0;
  return [['granelPlu', pr.granelPlu], ...(pr.componentes || []).map(c => [c.rol === 'extra' ? `extras[${i++}].plu` : `${c.rol}.plu`, c.plu])];
}

// La familia se compara sin mayúsculas ni espacios de más (lo que se tipea en el editor no siempre coincide en mayúsculas).
const claveFamilia = s => String(s || '').trim().toLowerCase();
// Ids de las variedades envasadas de una familia ('' = las que no tienen familia).
function idsDeFamilia(productos, familia) {
  const k = claveFamilia(familia);
  return Object.entries(objeto(productos)).filter(([, p]) => p && p.tipo === 'envasado' && claveFamilia(p.familia) === k).map(([id]) => id);
}

function validarPresentacion(body, producto, todosLosProductos, { plu, productoId } = {}) {
  const b = objeto(body);
  const prod = objeto(producto);
  const pluOk = clavePresentacion(plu);
  // Rediseño 2026-11-20: ya no se crean ni editan claves n-… (sólo vincular o borrar las existentes).
  if (CLAVE_PROVISORIA.test(pluOk)) throw new Error('plu: el código tiene que existir en SIGA (una presentación sin SIGA sólo se vincula o se borra)');
  duenioDelPlu(todosLosProductos, pluOk, productoId);
  if (typeof b.recetaId !== 'string' || !Object.hasOwn(prod.recetas || {}, b.recetaId)) {
    throw new Error('recetaId: la receta no existe en este producto');
  }
  if (!herencia.esVariedad(prod, b.recetaId)) {
    throw new Error('recetaId: elegí una variedad, no la receta base (si el producto no tiene sabores, creá una variedad sin extras)');
  }
  // Insumos por unidad (envase, etiqueta…): la misma regla que los de un PLU envasado (sin granel). Vacío no se guarda.
  const insumos = validarInsumosEnvasado(b.insumos, { plu: pluOk, granelPlu: null, campo: 'insumos' });
  return {
    recetaId: b.recetaId, kgPorUnidad: positivo(b.kgPorUnidad, 'kgPorUnidad'),
    ...opcional(b, 'nombre', v => texto(v, 'nombre')),
    ...(insumos.length ? { insumos } : {}), ...opcional(b, 'minutosPorUnidad', noNegativo), ...validarMayorista(b.mayorista),
  };
}

// ── Catálogo de insumos + minutos (spec 2026-11-24) ──
// Catálogo base: [{plu, cantidad > 0, rol?}] hasta 100, sin plu repetido (misma regla que los insumos de un código).
const validarCatalogo = (lista, campo = 'catalogo') => validarInsumosEnvasado(lista, { plu: null, granelPlu: null, campo });
const validarMinutosDefault = (v, campo = 'minutosDefault') => (v == null ? null : noNegativo(v, campo));

// insumosDelta de una variedad contra el catálogo base. null / vacío → null (hereda todo). Throw con mensaje si es inválido.
function validarInsumosDelta(delta, catalogoBase) {
  if (delta == null) return null;
  if (typeof delta !== 'object' || Array.isArray(delta)) throw new Error('delta: debe ser un objeto { extras, quita, sobrescribe, minutosDefault } o null');
  const base = new Set((catalogoBase || []).map(it => String(it.plu)));
  const deLaBase = (k, campo) => { if (!base.has(k)) throw new Error(`${campo}: el PLU ${k} no está en el catálogo base`); return k; };
  const extras = validarCatalogo(delta.extras, 'extras');
  const repetido = extras.find(e => base.has(e.plu));
  if (repetido) throw new Error(`extras: el PLU ${repetido.plu} ya está en el catálogo base (sobrescribilo)`);
  if (delta.quita != null && !Array.isArray(delta.quita)) throw new Error('quita: debe ser una lista de PLUs');
  const quita = [...new Set((delta.quita || []).map(k => deLaBase(String(k), 'quita')))];
  const sobIn = delta.sobrescribe == null ? {} : delta.sobrescribe;
  if (typeof sobIn !== 'object' || Array.isArray(sobIn)) throw new Error('sobrescribe: debe ser un objeto { plu: { cantidad?, rol? } }');
  const sobrescribe = Object.fromEntries(Object.entries(sobIn).map(([k, v]) => {
    const s = objeto(v);
    const campo = `sobrescribe.${k}`;
    deLaBase(String(k), 'sobrescribe');
    if (s.cantidad == null && s.rol == null) throw new Error(`${campo}: indicá cantidad o rol`);
    if (s.rol != null && !ROLES_INSUMO.includes(s.rol)) throw new Error(`${campo}.rol: debe ser ${ROLES_INSUMO.join(', ')}`);
    if (quita.includes(String(k))) throw new Error(`${k}: no puede estar en quita y sobrescribe a la vez`);
    return [String(k), { ...(s.cantidad != null ? { cantidad: positivo(s.cantidad, `${campo}.cantidad`) } : {}), ...(s.rol != null ? { rol: s.rol } : {}) }];
  }));
  const minutosDefault = validarMinutosDefault(delta.minutosDefault, 'delta.minutosDefault');
  const limpio = { extras, quita, sobrescribe, ...(minutosDefault != null ? { minutosDefault } : {}) };
  return herencia.deltaVacio(limpio) ? null : limpio;
}

// Limpieza de recetas_produccion.json (fase 5): sin máquinas, MO vieja ni corrección; los snapshots validados quedan con
// las materias primas del producto (sin _costoHora/_maquina/_correccion) y sin el costo total viejo, así "a revisar" compara
// MP contra MP. → { datos, quitadas } o null si no había nada que sacar. No muta. Desde 2026-10-13 los insumos y los
// minutosPorUnidad de una presentación volvieron: se conservan, y su snapshot conserva también esos insumos y _manoObra.
// ponytail: una MP quitada de la receta después de validar también se poda del snapshot (no avisa "quitada" esa vez).
const CLAVES_MUERTAS_RECETA = ['minutosElaboracion', 'categoriaMaquinaId'];
const CLAVES_MUERTAS_PRESENTACION = ['minutosEmpaquetado', 'correccionPct'];
// El costo total de los snapshots viejos incluía MO/máquina/insumos: se descarta y el Δ% queda null hasta revalidar.
// Corre una vez tras la migración: re-correrla después de revalidar también descartaría los totales nuevos (sólo se pierde el Δ%).
const COSTOS_TOTALES_VALIDADO = ['costoKg', 'costoUnidad'];
function limpiarRecetas(datos) {
  const d = objeto(datos);
  const quitadas = new Set();
  const sacar = (o, claves, donde) => Object.fromEntries(Object.entries(o).filter(([k]) => {
    if (!claves.includes(k)) return true;
    quitadas.add(`${donde}.${k}`);
    return false;
  }));
  const podarValidado = (o, mps, donde) => {
    if (!o.validado) return o;
    const v = sacar(o.validado, COSTOS_TOTALES_VALIDADO, `${donde}.validado`);
    const costos = v.costos;
    const solo = costos && Object.fromEntries(Object.entries(costos).filter(([k]) => mps.has(k)));
    if (costos && Object.keys(solo).length !== Object.keys(costos).length) quitadas.add(`${donde}.validado.costos`);
    return { ...o, validado: costos ? { ...v, costos: solo } : v };
  };
  const productos = Object.fromEntries(Object.entries(objeto(d.productos)).map(([id, p]) => {
    if (p && p.tipo === 'envasado') return [id, p]; // sus snapshots tienen granel e insumos: no es lo de la fase 5
    const recetasIn = objeto(p.recetas);
    const mps = new Set(Object.values(recetasIn).flatMap(r => [...(r.materiasPrimas || []), ...(r.extras || [])]).map(it => String(it.plu)));
    const recetas = Object.fromEntries(Object.entries(recetasIn).map(([rid, r]) => [rid, podarValidado(sacar(r, CLAVES_MUERTAS_RECETA, 'receta'), mps, 'receta')]));
    const presentaciones = Object.fromEntries(Object.entries(objeto(p.presentaciones))
      .map(([plu, pr]) => [plu, podarValidado(sacar(pr, CLAVES_MUERTAS_PRESENTACION, 'presentacion'),
        new Set([...mps, ...(pr.insumos || []).map(it => String(it.plu)), CLAVE_MO]), 'presentacion')]));
    return [id, { ...sacar(p, ['insumos'], 'producto'), recetas, presentaciones }];
  }));
  const resto = sacar(d, ['insumosManuales', 'categoriasMaquina'], 'archivo');
  return quitadas.size ? { datos: { ...resto, productos }, quitadas: [...quitadas] } : null;
}

module.exports = {
  recetaEfectiva, costearReceta, costearPresentacion, costearProducto, detectarCambios, revisionDe, resumenAlertas, snapshotDe,
  validarProducto, validarMargenEspecial, validarMargenProducto, validarPrecioFijo, validarReceta, validarPresentacion, validarBorrarReceta, escalarVariantes,
  formulaParaSiga, CLAVE_PROVISORIA, ROLES_INSUMO, duenioDe, duenioDelPlu, limpiarRecetas, costearEnvasado, validarEnvasado, normalizarEnvasado, nombreProducto, plusVentaProduccion,
  ROLES_ENVASADO, validarPresentacionEnvasada, camposPluEnvasado, validarFamilia, idsDeFamilia, FAMILIA_VACIA,
  validarCatalogo, validarMinutosDefault, validarInsumosDelta, validarMayorista,
};
