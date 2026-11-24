// ── Precios · Producción › Códigos: estado y Validar por fila (mudado de precios_prod_global_datos/_acciones) ───────
// Script clásico, sin dependencias de prg*. Puras (test/precios_prod_codigos_estado.test.js): prceEstado, prceValidable,
// prceParaValidar, prcePedidoCodigo, prcePedidoTodos, prceInterpretar, prceTextoOmitidos. UI: prceHtmlEstado, prceHtmlValidar,
// prceHtmlValidarTodos + prceConectar (usan esc, prrPedir, urlProd de precios_produccion.js / precios_prod_recetas.js).
// Estados (severidad): faltantes > cambio > sin-validar > ok. Aparte: 'sin-siga' (código viejo sin vínculo SIGA, no se valida).
// Contrato: POST productos/:id/validar { tipo:'presentacion', id:plu } | { tipo:'receta', id:recetaId } | { tipo:'todo' }
//   → { omitidos:[{tipo,id,faltantes:[clave]}] } | { error } | 409 | 503. Los códigos con faltantes se omiten, no fallan.
// Uso del host: tras cada pintado llamar prceConectar(raiz, { productoId, pedidoTodos, repintar, alValidar }).
//   alValidar(res) → Promise: el host vuelve a pedir el detalle del producto (res = { omitidos }); si falla, que lance Error.

const PRCE_ESTADOS = {
  faltantes: 'Faltan datos', cambio: 'Costo cambió', 'sin-validar': 'Sin validar', ok: 'Validado', 'sin-siga': 'Sin SIGA',
};

// ── Puras ───────────────────────────────────────────────────────────────────────
// Estado de un código (cod = { plu, sinSiga, validado }) con el costeo del producto (det = GET productos/:id) si ya llegó;
// si no, el snapshot (cod.validado). → { t, m }
function prceEstado(cod, det) {
  if (cod.sinSiga) return { t: 'sin-siga', m: PRCE_ESTADOS['sin-siga'] };
  const p = det && det.presentaciones && det.presentaciones[cod.plu];
  const t = !p ? (cod.validado ? 'ok' : 'sin-validar')
    : (p.faltantes || []).length ? 'faltantes'
      : p.estado === 'cambio' ? 'cambio'
        : p.estado === 'ok' ? 'ok' : 'sin-validar';
  return { t, m: PRCE_ESTADOS[t] };
}
const prceValidable = est => est.t === 'sin-validar' || est.t === 'cambio';
// Códigos a los que aplica "Validar todos": con código SIGA, sin validar o con cambios (faltantes no).
const prceParaValidar = (codigos, det) => (codigos || []).filter(c => c.plu != null && prceValidable(prceEstado(c, det)));

// Pedidos del POST validar.
const prcePedidoCodigo = plu => ({ tipo: 'presentacion', id: String(plu) });
// Todos: Con receta con recetaId → { tipo:'receta', id }; sin recetaId (Envasado o toda la base) → { tipo:'todo' }.
const prcePedidoTodos = recetaId => (recetaId ? { tipo: 'receta', id: recetaId } : { tipo: 'todo' });

// Respuesta de prrPedir ({ status, ok, datos }) → { tipo:'ok', omitidos } | { tipo:'red'|'siga'|'conflicto'|'error', msg }.
function prceInterpretar(r) {
  const d = r.datos || {};
  if (r.status === 0) return { tipo: 'red', msg: d.error || 'No se pudo conectar con el servidor, reintentá' };
  if (r.status === 503) return { tipo: 'siga', msg: d.error || 'SIGA no responde: no se validó nada, reintentá en un momento' };
  if (r.status === 409) return { tipo: 'conflicto', msg: d.error || 'Otro usuario cambió este producto: recargá y reintentá' };
  if (d.error || !r.ok) return { tipo: 'error', msg: d.error || 'No se pudo validar' };
  return { tipo: 'ok', omitidos: d.omitidos || [] };
}
// Aviso de lo omitido por faltantes. nombreDe(o) → nombre legible; textoFalta(clave) → texto (opcional).
function prceTextoOmitidos(omitidos, nombreDe = o => o.id, textoFalta = k => k) {
  if (!omitidos || !omitidos.length) return '';
  return `No se validaron porque les faltan datos: ${omitidos.map(o => `${nombreDe(o)} (${(o.faltantes || []).map(textoFalta).join(', ')})`).join('; ')}.`;
}

// ── Qué falta, resumen por estado y salto (puras) ───────────────────────────────
// Claves del costeo: PLU numérico (sin costo en SIGA) o clave fija del modelo.
const PRCE_FALTA_FIJA = { granelPlu: 'materia prima', kgPorUnidad: 'peso por unidad', rendimientoKg: 'rendimiento de la tanda', mermaPct: 'merma válida', receta: 'costo de la receta', variedad: 'variedad' };
const prceEsPlu = k => /^[0-9]+$/.test(String(k));
// Texto corto (una línea) y completo (con nombres, para el tooltip) de lo que falta en un código. Sin faltantes: textos vacíos.
function prceFaltantes(plu, det) {
  const p = det && det.presentaciones && det.presentaciones[plu], claves = (p && p.faltantes) || [];
  if (!claves.length) return { corto: '', completo: '', n: 0 };
  const nombres = {};
  (p.componentes || []).forEach(c => { if (c && c.plu != null && c.nombre) nombres[String(c.plu)] = c.nombre; });
  const plus = claves.filter(prceEsPlu), fijas = claves.filter(k => !prceEsPlu(k)).map(k => 'Falta ' + (PRCE_FALTA_FIJA[k] || k));
  const costo = fn => (plus.length ? ['Falta costo: ' + plus.map(fn).join(', ')] : []);
  return { corto: [...fijas, ...costo(String)].join(' · '), completo: [...fijas, ...costo(k => (nombres[k] ? nombres[k] + ' (' + k + ')' : k))].join(' · '), n: claves.length };
}
// Conteos por estado y primer índice de cada uno (las filas editadas sin guardar no tienen estado de costeo; los errores salen de f.err).
function prceResumen(filas, det) {
  const r = { total: filas.length, sinValidar: 0, faltantes: 0, error: 0, sinSiga: 0, primero: {} };
  filas.forEach((f, i) => {
    const marca = k => { r[k]++; if (r.primero[k] === undefined) r.primero[k] = i; };
    if (Object.values(f.err || {}).some(Boolean)) marca('error');
    if (f.sinSiga) { marca('sinSiga'); return; }
    if (f.editada) return;
    const t = prceEstado({ plu: f.plu, sinSiga: false, validado: f.validado }, det).t;
    if (t === 'faltantes') marca('faltantes'); else if (t === 'sin-validar' || t === 'cambio') marca('sinValidar');
  });
  return r;
}
// Partes del texto del resumen: [{ k, n, txt }] (k = 'total' | 'sinValidar' | 'faltantes' | 'error' | 'sinSiga').
function prceTextoResumen(r) {
  const cod = n => n + (n === 1 ? ' código' : ' códigos');
  return [{ k: 'total', n: r.total, txt: cod(r.total) }, { k: 'sinValidar', n: r.sinValidar, txt: r.sinValidar + ' sin validar' },
    { k: 'faltantes', n: r.faltantes, txt: r.faltantes + ' con faltantes' }, { k: 'error', n: r.error, txt: r.error ? cod(r.error) + ' con error' : '0 con error' },
    ...(r.sinSiga ? [{ k: 'sinSiga', n: r.sinSiga, txt: r.sinSiga + ' sin SIGA' }] : [])];
}
if (typeof module === 'object' && module.exports) module.exports = { prceEstado, prceValidable, prceParaValidar, prcePedidoCodigo, prcePedidoTodos, prceInterpretar, prceTextoOmitidos, prceFaltantes, prceResumen, prceTextoResumen };

// ── UI (solo navegador) ─────────────────────────────────────────────────────────
// ocupado = clave en curso ('todos' o plu); error = { clave, msg } último fallo (se limpia al reintentar).
const prceEst = { ocupado: null, error: null };
const PRCE_ICONO = { faltantes: 'err', cambio: 'warn', 'sin-validar': 'chk', ok: 'ok', 'sin-siga': 'off' };

// Etiqueta unificada: ícono + texto + color; con faltantes, segunda línea con QUÉ falta (plu/det opcionales).
function prceHtmlEstado(est, plu = null, det = null) {
  const f = est.t === 'faltantes' && plu != null ? prceFaltantes(plu, det) : null;
  const ico = typeof prrIcono === 'function' ? prrIcono(PRCE_ICONO[est.t] || 'chk', 13) : '';
  return `<span class="prr-badge ${est.t}"${f && f.completo ? ` title="${esc(f.completo)}"` : ''}>${ico}${esc(est.m)}</span>${f && f.corto ? `<span class="prr-est-det" title="${esc(f.completo)}">${esc(f.corto)}</span>` : ''}`;
}
// Botón Validar de una fila (solo si es validable) con su error inline reintentable.
function prceHtmlValidar(plu, est) {
  const err = prceEst.error && prceEst.error.clave === String(plu) ? `<div class="text-crit text-xs" role="alert">${esc(prceEst.error.msg)}</div>` : '';
  if (prceEst.ocupado === String(plu)) return '<span class="text-gris text-xs"><span class="spin"></span> Validando…</span>';
  if (!prceValidable(est)) return err;
  return `<button type="button" class="prr-btn2" data-prce="validar" data-plu="${esc(plu)}" aria-label="Validar el costo de ${esc(plu)}"${prceEst.ocupado ? ' disabled' : ''}>${prceEst.error && prceEst.error.clave === String(plu) ? 'Reintentar' : 'Validar'}</button>${err}`;
}
// Botón "Validar todos (n)" de la variedad; n = cantidad que se puede validar.
function prceHtmlValidarTodos(n) {
  const err = prceEst.error && prceEst.error.clave === 'todos' ? `<span class="text-crit text-xs" role="alert">${esc(prceEst.error.msg)}</span>` : '';
  if (prceEst.ocupado === 'todos') return '<span class="text-gris text-sm"><span class="spin"></span> Validando…</span>';
  return `<button type="button" class="cfg-btn2" data-prce="todos"${n && !prceEst.ocupado ? '' : ' disabled'} title="Guarda el costo actual de los códigos sin validar o con cambios">${prceEst.error && prceEst.error.clave === 'todos' ? 'Reintentar: ' : ''}Validar todos (${n})</button> ${err}`;
}

async function prceEjecutar(ctx, clave, pedido) {
  if (prceEst.ocupado) return;
  prceEst.ocupado = clave; prceEst.error = null; ctx.repintar();
  const x = prceInterpretar(await prrPedir('POST', urlProd(ctx.productoId, '/validar'), pedido));
  prceEst.ocupado = null;
  if (x.tipo !== 'ok') { prceEst.error = { clave, msg: x.msg }; ctx.repintar(); return; }
  try { await ctx.alValidar({ omitidos: x.omitidos }); }
  catch (e) { prceEst.error = { clave, msg: `Se validó, pero no se pudo recargar el costo (${e && e.message ? e.message : 'error desconocido'}).` }; }
  ctx.repintar();
}
// Conecta los botones dentro de `raiz` (delegación). Llamar tras cada pintado.
function prceConectar(raiz, ctx) {
  if (!raiz) return;
  raiz._prceCtx = ctx; // el listener se agrega una sola vez por raíz (conviven con el de los otros módulos de Códigos)
  if (raiz._prceOk) return;
  raiz._prceOk = true;
  raiz.addEventListener('click', e => {
    const ctx = raiz._prceCtx, b = e.target.closest && e.target.closest('[data-prce]');
    if (!b || !raiz.contains(b) || b.disabled) return;
    if (b.dataset.prce === 'validar') prceEjecutar(ctx, b.dataset.plu, prcePedidoCodigo(b.dataset.plu));
    else if (b.dataset.prce === 'todos') prceEjecutar(ctx, 'todos', ctx.pedidoTodos || prcePedidoTodos(null));
  });
}
