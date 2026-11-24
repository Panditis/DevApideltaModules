// ── Precios · Producción › Presentaciones (vista global, rediseño 2026-11-20, F3): funciones puras ──────────────
// Script clásico, sin DOM (test/precios_prod_global_ui.test.js). Lo usan precios_prod_global*.js.
// Contrato back (bajo /api/precios/produccion):
//   GET  presentaciones → { filas:[{productoId, clase:'receta'|'envasado', producto, variante, recetaId, receta, plu, sinSiga, nombre,
//                           kgPorUnidad, envase, insumos, minutosPorUnidad, validado, actualizado}], actualizados:{productoId:actualizado} }
//   POST presentaciones/lote {accion, items:[{productoId, plu, nuevoPlu?}], actualizados, recetaId?, envasePlu?} (máx. 100 items)
//        → 200 {accion, guardados:[{productoId, actualizado}], fallidos:[{productoId, status, error}]} | 200 {error, errores:[{fila, productoId, plu, error}]} (no guarda nada) | 503 | 409

const PRG_ITEMS_MAX = 100;
const PRG_PLU = /^\d{1,12}$/;
const PRG_CLASES = { receta: 'Con receta', envasado: 'Envasado' };
const PRG_ACCIONES = { 'asignar-receta': 'Asignar receta', 'asignar-envase': 'Asignar envase', duplicar: 'Duplicar', eliminar: 'Eliminar', validar: 'Validar' };
const prgNorm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const prgClaveFila = f => `${f.productoId}|${f.recetaId ?? ''}|${f.plu ?? ''}`;
const prgClaveItem = (productoId, plu) => `${productoId}|${plu}`; // errores del server: sólo traen productoId y plu
const prgClaveGrupo = f => `${f.clase}|${f.producto}`;
const prgNombreProducto = f => f.producto || 'Sin familia';

// Filtros: clase (todas | receta | envasado), modo (todas | sinReceta | sinCodigo) y texto (producto, variante, código, nombre).
function prgFiltrar(filas, { clase = 'todas', modo = 'todas', q = '' } = {}) {
  const t = prgNorm(q).trim();
  return (filas || []).filter(f => {
    if (clase !== 'todas' && f.clase !== clase) return false;
    if (modo === 'sinReceta' && f.receta != null) return false;
    if (modo === 'sinCodigo' && f.plu != null) return false;
    return !t || prgNorm(`${prgNombreProducto(f)} ${f.variante} ${f.plu ?? ''} ${f.nombre ?? ''}`).includes(t);
  });
}
// Grupos plegables por producto (Con receta) o familia (Envasado), en el orden que trajo el server.
function prgAgrupar(filas) {
  const grupos = new Map();
  for (const f of filas || []) {
    const k = prgClaveGrupo(f);
    if (!grupos.has(k)) grupos.set(k, { clave: k, clase: f.clase, producto: prgNombreProducto(f), filas: [] });
    grupos.get(k).filas.push(f);
  }
  return [...grupos.values()].map(g => ({ ...g, codigos: g.filas.filter(f => f.plu != null).length,
    sinReceta: g.filas.filter(f => f.receta == null).length, sinCodigo: g.filas.filter(f => f.plu == null).length }));
}
// Conteos de los filtros sobre todas las filas (para los botones).
const prgConteos = filas => ({ todas: (filas || []).length, sinReceta: (filas || []).filter(f => f.receta == null).length,
  sinCodigo: (filas || []).filter(f => f.plu == null).length });

// Estado visible de una fila: con el costeo del producto (det = GET productos/:id) si ya llegó; si no, el snapshot de la fila.
function prgEstadoFila(f, det) {
  if (f.plu == null) return { t: 'sinCodigo', m: 'Sin código' };
  if (f.sinSiga) return { t: 'sin', m: 'Sin SIGA' };
  const p = det && det.presentaciones && det.presentaciones[f.plu];
  if (!p) return f.validado ? { t: 'ok', m: 'Validado' } : { t: 'sv', m: 'Sin validar' };
  if ((p.faltantes || []).length) return { t: 'falta', m: 'Faltan datos' };
  if (p.estado === 'cambio') return { t: 'cambio', m: 'Costo cambió' };
  return p.estado === 'ok' ? { t: 'ok', m: 'Validado' } : { t: 'sv', m: 'Sin validar' };
}
const prgValidable = est => est.t === 'sv' || est.t === 'cambio';
// Filas a las que aplica "Validar todos" (las del filtro, con código SIGA, sin validar ni faltantes).
const prgParaValidar = (filas, detDe) => (filas || []).filter(f => prgValidable(prgEstadoFila(f, detDe(f.productoId))));

// Variedades a las que se puede asignar una receta en un producto Con receta: [{ recetaId, nombre }].
function prgVariedadesDe(filas, productoId) {
  const m = new Map();
  (filas || []).filter(f => f.productoId === productoId && f.clase === 'receta' && f.recetaId && f.receta != null).forEach(f => m.set(f.recetaId, f.receta));
  return [...m].map(([recetaId, nombre]) => ({ recetaId, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

// ── Armado de lotes por acción ──────────────────────────────────────────────────
// filas = seleccionadas; params = { recetaId } | { envasePlu } | { nuevos:[plu…] } (mismo orden que las filas con código).
// → { lotes:[body…] } (de 100 en 100; cada uno lleva sólo los `actualizados` de sus productos) | { error }.
function prgArmarLotes(accion, filas, actualizados, params = {}) {
  if (!PRG_ACCIONES[accion]) return { error: 'Acción desconocida' };
  const sel = (filas || []).filter(f => f.plu != null);
  if (!sel.length) return { error: 'Elegí al menos un código (las variedades sin código no se pueden seleccionar).' };
  const extra = {};
  if (accion === 'asignar-receta') {
    if (sel.some(f => f.clase !== 'receta')) return { error: 'Asignar receta solo aplica a Con receta: sacá los códigos de Envasado de la selección.' };
    if (new Set(sel.map(f => f.productoId)).size > 1) return { error: 'Asignar receta: elegí códigos de un solo producto (la receta es una variedad de ese producto).' };
    if (!params.recetaId) return { error: 'Elegí la variedad (receta).' };
    extra.recetaId = params.recetaId;
  } else if (accion === 'asignar-envase') {
    const plu = String(params.envasePlu ?? '').trim();
    if (!PRG_PLU.test(plu)) return { error: 'El envase tiene que ser un código numérico de SIGA.' };
    extra.envasePlu = plu;
  }
  let nuevos = [];
  if (accion === 'duplicar') {
    nuevos = (params.nuevos || []).map(x => String(x ?? '').trim());
    if (nuevos.length !== sel.length) return { error: `Cargá un código nuevo por cada código elegido (${sel.length}); hay ${nuevos.length}.` };
    const mal = nuevos.findIndex(x => !PRG_PLU.test(x));
    if (mal >= 0) return { error: `El código nuevo de la línea ${mal + 1} tiene que ser numérico.` };
    const rep = nuevos.findIndex((x, i) => nuevos.indexOf(x) !== i);
    if (rep >= 0) return { error: `El código nuevo ${nuevos[rep]} está repetido.` };
  }
  const items = sel.map((f, i) => ({ productoId: f.productoId, plu: f.plu, ...(accion === 'duplicar' ? { nuevoPlu: nuevos[i] } : {}) }));
  const lotes = [];
  for (let i = 0; i < items.length; i += PRG_ITEMS_MAX) {
    const parte = items.slice(i, i + PRG_ITEMS_MAX), ids = [...new Set(parte.map(x => x.productoId))];
    lotes.push({ accion, items: parte, actualizados: Object.fromEntries(ids.map(id => [id, (actualizados || {})[id] ?? ''])), ...extra });
  }
  return { lotes };
}

// ── Respuesta de un lote ────────────────────────────────────────────────────────
// r = { status, ok, datos } de prrPedir → { tipo, msg, errores?, guardados?, fallidos? }
function prgInterpretar(r) {
  const d = r.datos || {};
  if (r.status === 0) return { tipo: 'red', msg: d.error || 'No se pudo conectar con el servidor, reintentá' };
  if (r.status === 503) return { tipo: 'siga', msg: d.error || 'SIGA no responde: no se guardó nada, reintentá en un momento' };
  if (r.status === 409) return { tipo: 'conflicto', msg: d.error || 'Otro usuario cambió estos productos' };
  if (Array.isArray(d.errores) && d.errores.length) return { tipo: 'errores', msg: d.error || 'Hay filas con error: no se guardó nada', errores: d.errores };
  if (d.error || !r.ok) return { tipo: 'error', msg: d.error || 'No se pudo completar la acción' };
  return { tipo: 'ok', guardados: d.guardados || [], fallidos: d.fallidos || [] };
}
// Errores del server → Map `${productoId}|${plu}` → texto (varios errores de una fila se juntan).
function prgErroresPorFila(errores) {
  const m = new Map();
  for (const e of errores || []) {
    const k = prgClaveItem(e.productoId, e.plu), prev = m.get(k);
    m.set(k, prev ? `${prev}; ${e.error}` : e.error);
  }
  return m;
}
// Aviso de productos que fallaron por conflicto (409) o error: nombres legibles.
function prgTextoFallidos(fallidos, nombreDe) {
  if (!fallidos || !fallidos.length) return '';
  const quien = f => `${nombreDe(f.productoId)}${f.status === 409 ? ' (otro usuario lo cambió)' : ` (${f.error})`}`;
  return `No se guardó en ${fallidos.length === 1 ? 'este producto' : 'estos productos'}: ${fallidos.map(quien).join('; ')}. Se recargaron: revisá y repetí la acción.`;
}
// Mezcla los `actualizado` nuevos de un lote guardado en el mapa (para el lote siguiente, sin 409 propio).
const prgMezclarActualizados = (actualizados, guardados) => ({ ...(actualizados || {}), ...Object.fromEntries((guardados || []).map(g => [g.productoId, g.actualizado])) });

// ── Pack / Bulto (portado de filasPackBulto del modal #mBase, 80d20b0) ──────────
// codigos = filas de la grilla con código; detDe(productoId) = GET productos/:id. Por código con vínculos: sus pack/bulto
// con el sugerido sin y con IVA (motor, fila esquema del código), vigente, Δ% y margen total. Sin vínculos no aparecen,
// salvo con { todos: true } (códigos con costo calculado y filas [] para asignarles pack/bulto). origen: 'manual' | 'siga' (ausente = 'siga').
function prgFilasPackBulto(codigos, detDe, { todos = false } = {}) {
  return (codigos || []).filter(f => f.plu != null).map(f => {
    const det = detDe(f.productoId), p = det && det.presentaciones && det.presentaciones[f.plu];
    const e = p && p.esquema;
    if (!e || (!todos && !(e.mayoristas || []).length)) return null;
    const s = (e.sugeridos || {}).sistema, ok = s && !s.error ? s : null;
    const filas = (e.mayoristas || []).map(m => {
      const x = (ok && (ok.mayoristas || []).find(y => y.plu === m.plu)) || {};
      return { plu: m.plu, nombre: m.nombre, tipo: m.tipo, origen: m.origen === 'manual' ? 'manual' : 'siga', unidades: m.unidades ?? null, vigente: m.vigente ?? null, neto: x.neto ?? null, conIva: x.conIva ?? null,
        deltaPct: x.deltaPct ?? null, estado: x.estado ?? null, margenNetoPct: x.margenTotalNetoPct ?? null, margenIvaPct: x.margenTotalIvaPct ?? null, faltante: x.faltante ?? null };
    });
    return { plu: f.plu, productoId: f.productoId, nombre: f.nombre || p.nombre || e.nombre || f.plu, variedad: f.variante, producto: prgNombreProducto(f), filas };
  }).filter(Boolean);
}

// Tipo sugerido para un pack/bulto por su nombre (igual que Configuración › Pack / Bulto).
const prgTipoPackSugerido = nombre => (/\bpack\b/i.test(nombre || '') ? 'pack' : 'bulto');
// Valida asignar `packPlu` como pack/bulto de `codigo`. vinculos = GET pack-bulto/vinculos.vinculos.
// → { ok:false, motivo } | { ok:true, mueveDe: null | { basePlu, baseNombre } } (mueveDe = hoy es pack/bulto de OTRO código).
function prgChequearAsignacion(codigo, packPlu, vinculos) {
  if (!packPlu) return { ok: false, motivo: 'Elegí el código del pack o bulto.' };
  if (String(packPlu) === String(codigo)) return { ok: false, motivo: 'Un código no puede ser su propio pack o bulto.' };
  const v = (vinculos || []).find(x => String(x.plu) === String(packPlu));
  if (v && String(v.basePlu) !== String(codigo)) return { ok: true, mueveDe: { basePlu: v.basePlu, baseNombre: v.baseNombre || '' } };
  return { ok: true, mueveDe: null };
}

// Variedades donde se pueden pegar códigos: una por (producto, receta); Envasado = una por variedad. Incluye las que no tienen códigos.
function prgVariedades(filas) {
  const m = new Map();
  for (const f of filas || []) {
    if (f.clase === 'receta' && !f.recetaId) continue;
    const k = `${f.productoId}|${f.recetaId ?? ''}`;
    if (!m.has(k)) m.set(k, { key: k, productoId: f.productoId, recetaId: f.recetaId ?? null, clase: f.clase, label: `${prgNombreProducto(f)} › ${f.variante || 'Base'}` });
  }
  return [...m.values()];
}

// Estado de carga del costeo por producto. det[id]: GET productos/:id (tiene `definicion`), { error } si falló, { cargando } o ausente = pendiente.
// → { estado:'vacio'|'cargando'|'parcial'|'listo', total, cargados, errores:[{ id, error }] }. 'parcial' = ya llegó todo y alguno falló.
function prgEstadoCarga(ids, det) {
  const lista = ids || [], d = det || {};
  const errores = lista.filter(id => d[id] && d[id].error).map(id => ({ id, error: d[id].error }));
  const cargados = lista.filter(id => d[id] && d[id].definicion).length;
  const estado = !lista.length ? 'vacio' : cargados + errores.length < lista.length ? 'cargando' : errores.length ? 'parcial' : 'listo';
  return { estado, total: lista.length, cargados, errores };
}
// "1 código" / "3 códigos" (cuenta códigos, no filas: las variedades sin código no suman).
const prgTextoCodigos = n => `${n} código${n === 1 ? '' : 's'}`;

// Productos distintos de una lista de filas (para pedir su costeo).
const prgProductosDe = filas => [...new Set((filas || []).map(f => f.productoId))];

if (typeof module === 'object' && module.exports) {
  module.exports = { PRG_ITEMS_MAX, PRG_ACCIONES, prgNorm, prgClaveFila, prgClaveItem, prgFiltrar, prgAgrupar, prgConteos, prgEstadoFila, prgValidable, prgParaValidar,
    prgVariedadesDe, prgArmarLotes, prgInterpretar, prgErroresPorFila, prgTextoFallidos, prgMezclarActualizados, prgFilasPackBulto, prgTipoPackSugerido, prgChequearAsignacion, prgProductosDe, prgVariedades, prgEstadoCarga, prgTextoCodigos };
}
