// ── Precios · Producción › Códigos: Pack / Bulto por fila (mudado de precios_prod_global_datos/_pack/_pack_asignar) ──
// Script clásico, sin dependencias de prg*. Puras (testeables con node --test, test/precios_prod_codigos_pack.test.js):
//   prcpFilas, prcpTipoSugerido, prcpChequear. UI de celda: prcpHtmlCelda + prcpConectar (usan esc, prrPedir, urlProd,
//   htmlBuscadorSiga, conectarBuscadorSiga, campoCls de precios_produccion.js / precios_prod_recetas.js).
// Contrato: GET productos/:id → presentaciones[plu].esquema.mayoristas[{plu,nombre,tipo,origen,unidades,vigente}] + esquema.sugeridos.sistema;
//   GET /api/precios/pack-bulto/vinculos → { vinculos:[{plu,basePlu,baseNombre}] };
//   PUT /api/precios/pack-bulto/vinculo/:packPlu { basePlu, tipo } y DELETE igual (el pack/bulto es :plu, el código es basePlu).
// Uso del host: pintar cada celda con prcpHtmlCelda(plu, productoId, prcpFilas(det, plu), 'pack'|'bulto') y, tras cada pintado de la
// grilla, llamar prcpConectar(raiz, { repintar, alGuardar }). repintar() repinta la grilla (y vuelve a llamar prcpConectar);
// alGuardar(productoId) → Promise: el host vuelve a pedir el detalle del producto (si falla, que lance Error con mensaje).

const PRCP_API = '/api/precios/pack-bulto';
const PRCP_TIPOS = { pack: 'Pack', bulto: 'Bulto' };
const prcpUrlVinculo = plu => `${PRCP_API}/vinculo/${encodeURIComponent(plu)}`;

// ── Puras ───────────────────────────────────────────────────────────────────────
// Filas de pack/bulto de UN código a partir del detalle del producto (GET productos/:id): vínculos con el sugerido sin y con IVA
// (motor, esquema del código), vigente, Δ% y margen total. → null si el código no tiene costeo/esquema todavía.
// origen: 'manual' | 'siga' (ausente = 'siga').
function prcpFilas(det, plu) {
  const p = det && det.presentaciones && det.presentaciones[plu];
  const e = p && p.esquema;
  if (!e) return null;
  const s = (e.sugeridos || {}).sistema, ok = s && !s.error ? s : null;
  return (e.mayoristas || []).map(m => {
    const x = (ok && (ok.mayoristas || []).find(y => y.plu === m.plu)) || {};
    return { plu: m.plu, nombre: m.nombre, tipo: m.tipo, origen: m.origen === 'manual' ? 'manual' : 'siga', unidades: m.unidades ?? null, vigente: m.vigente ?? null,
      neto: x.neto ?? null, conIva: x.conIva ?? null, deltaPct: x.deltaPct ?? null, estado: x.estado ?? null,
      margenNetoPct: x.margenTotalNetoPct ?? null, margenIvaPct: x.margenTotalIvaPct ?? null, faltante: x.faltante ?? null };
  });
}
// Tipo sugerido para un pack/bulto por su nombre (igual que Configuración › Pack / Bulto).
const prcpTipoSugerido = nombre => (/\bpack\b/i.test(nombre || '') ? 'pack' : 'bulto');
// Valida asignar `packPlu` como pack/bulto de `codigo`. vinculos = GET pack-bulto/vinculos.vinculos.
// → { ok:false, motivo } | { ok:true, mueveDe: null | { basePlu, baseNombre } } (mueveDe = hoy es pack/bulto de OTRO código).
function prcpChequear(codigo, packPlu, vinculos) {
  if (!packPlu) return { ok: false, motivo: 'Elegí el código del pack o bulto.' };
  if (String(packPlu) === String(codigo)) return { ok: false, motivo: 'Un código no puede ser su propio pack o bulto.' };
  const v = (vinculos || []).find(x => String(x.plu) === String(packPlu));
  if (v && String(v.basePlu) !== String(codigo)) return { ok: true, mueveDe: { basePlu: v.basePlu, baseNombre: v.baseNombre || '' } };
  return { ok: true, mueveDe: null };
}

if (typeof module === 'object' && module.exports) module.exports = { prcpFilas, prcpTipoSugerido, prcpChequear };

// ── UI de celda (solo navegador) ────────────────────────────────────────────────
// Estado único (un editor / una confirmación a la vez): ed = { plu, prod, tipo, base, confirmado }, quitar = { plu, prod, pack },
// ocupado, error (aviso con el último fallo, se limpia al abrir otra acción).
const prcpEst = { ed: null, quitar: null, ocupado: false, error: '', vinc: null };
const prcpMismo = (x, plu) => !!x && x.plu === String(plu);
const prcpPesos = n => (n == null ? '' : '$ ' + (typeof fmtMoney === 'function' ? fmtMoney(n) : n));

// Celda de un tipo ('pack' | 'bulto') para el código `plu`. filas = prcpFilas(...) (null = sin costeo: celda vacía).
function prcpHtmlCelda(plu, productoId, filas, tipo) {
  if (filas == null) return '<span class="text-gris" title="Todavía no hay costo calculado">—</span>';
  const propias = filas.filter(r => r.tipo === tipo);
  const lineas = propias.map(r => {
    const sug = r.conIva != null ? ` <span class="text-gris text-xs" title="Sugerido con IVA">sug. ${esc(prcpPesos(r.conIva))}</span>` : '';
    return `<div class="flex flex-wrap items-center gap-1"><b class="tabular-nums">${esc(r.plu)}</b>${sug} ${prcpHtmlAccion(plu, productoId, r)}</div>`;
  }).join('');
  const abierto = prcpMismo(prcpEst.ed, plu) && prcpEst.ed.tipo === tipo;
  const asignar = propias.length || abierto ? '' : `<button type="button" class="prr-lk" data-prcp="asignar" data-plu="${esc(plu)}" data-prod="${esc(productoId)}" data-tipo="${tipo}"${prcpEst.ocupado ? ' disabled' : ''}>+ asignar</button>`;
  const err = prcpEst.error && (prcpMismo(prcpEst.ed, plu) || prcpMismo(prcpEst.quitar, plu) || prcpEst.errPlu === String(plu)) && tipo === 'pack'
    ? `<div class="prr-aviso crit" role="alert">${esc(prcpEst.error)}</div>` : '';
  return lineas + asignar + (abierto ? prcpHtmlEditor() : '') + err;
}
// Acción de un vínculo: Quitar (solo manual, con confirmación inline) o etiqueta "de SIGA".
function prcpHtmlAccion(plu, productoId, r) {
  if (r.origen !== 'manual') return '<span class="text-gris text-xs" title="Este vínculo sale de SIGA: se administra allá">de SIGA</span>';
  const q = prcpEst.quitar;
  if (prcpMismo(q, plu) && q.pack === String(r.plu)) {
    if (prcpEst.ocupado) return '<span class="text-gris text-xs"><span class="spin"></span> Guardando…</span>';
    return '<span class="text-xs">¿Quitar? <button type="button" class="prr-lk text-crit" data-prcp="quitar-si">Sí, quitar</button> <button type="button" class="prr-lk" data-prcp="quitar-no">No</button></span>';
  }
  return `<button type="button" class="prr-lk" data-prcp="quitar" data-plu="${esc(plu)}" data-prod="${esc(productoId)}" data-pack="${esc(r.plu)}" aria-label="Quitar ${esc(PRCP_TIPOS[r.tipo] || r.tipo)} ${esc(r.plu)}"${prcpEst.ocupado ? ' disabled' : ''}>Quitar</button>`;
}
function prcpHtmlEditor() {
  const opt = t => `<option value="${t}"${prcpEst.ed.tipo === t ? ' selected' : ''}>${PRCP_TIPOS[t]}</option>`;
  return `<div class="flex flex-wrap items-center gap-2 mt-1" id="prcpEditor">
    ${htmlBuscadorSiga('prcpBusca', 'Código del pack o bulto (PLU o nombre)…')}
    <span id="prcpElegido" class="text-sm text-gris">sin elegir</span>
    <select id="prcpTipo" class="${campoCls}" aria-label="Tipo">${opt('pack')}${opt('bulto')}</select>
    <button type="button" id="prcpOk" class="px-3 py-1 rounded-lg bg-verde text-white text-sm hover:bg-verdeHover disabled:opacity-40" disabled>Asignar</button>
    <button type="button" id="prcpNo" class="px-2 py-1 text-sm text-gris hover:text-ink">Cancelar</button>
    <span id="prcpMsg" class="text-sm w-full" role="status" aria-live="polite"></span></div>`;
}

async function prcpVinculos() {
  if (prcpEst.vinc) return null;
  const r = await prrPedir('GET', `${PRCP_API}/vinculos`);
  if (!r.ok) return r.datos.error || 'No se pudo consultar los vínculos actuales';
  prcpEst.vinc = r.datos.vinculos || [];
  return null;
}
// Tras guardar: el host vuelve a pedir el detalle; si falla, el cambio ya está hecho y se avisa.
async function prcpTrasGuardar(ctx, productoId, plu) {
  prcpEst.vinc = null; prcpEst.ed = null; prcpEst.quitar = null; prcpEst.error = ''; prcpEst.errPlu = null;
  try { await ctx.alGuardar(productoId); }
  catch (e) { prcpEst.error = `El cambio se guardó, pero no se pudo recalcular el costo (${e && e.message ? e.message : 'error desconocido'}).`; prcpEst.errPlu = String(plu); }
  prcpEst.ocupado = false;
  ctx.repintar();
}
async function prcpQuitar(ctx) {
  const q = prcpEst.quitar;
  prcpEst.ocupado = true; ctx.repintar();
  const r = await prrPedir('DELETE', prcpUrlVinculo(q.pack));
  if (!r.ok) { prcpEst.ocupado = false; prcpEst.quitar = null; prcpEst.error = `No se pudo quitar el vínculo: ${r.datos.error || 'error desconocido'}`; prcpEst.errPlu = q.plu; ctx.repintar(); return; }
  await prcpTrasGuardar(ctx, q.prod, q.plu);
}

function prcpConectarEditor(ctx) {
  const ed = prcpEst.ed;
  const msg = (t, crit) => { const m = document.getElementById('prcpMsg'); if (m) { m.textContent = t; m.className = `text-sm w-full ${crit ? 'text-crit' : 'text-gris'}`; } };
  const $ = id => document.getElementById(id);
  const ok = $('prcpOk'), tipo = $('prcpTipo'), cerrar = () => { prcpEst.ed = null; ctx.repintar(); };
  const bloquear = b => { ok.disabled = b; tipo.disabled = b; $('prcpNo').disabled = b; $('prcpBusca').disabled = b; };
  conectarBuscadorSiga('prcpBusca', el => {
    ed.base = el; ed.confirmado = false;
    $('prcpElegido').textContent = `${el.plu} · ${el.nombre}`;
    tipo.value = prcpTipoSugerido(el.nombre);
    ok.disabled = false; ok.textContent = 'Asignar'; msg('');
    tipo.focus();
  }, { deshabilitado: plu => (String(plu) === ed.plu ? 'es este mismo código' : null) });
  $('prcpNo').onclick = cerrar;
  $('prcpEditor').onkeydown = e => {
    if (e.key === 'Escape') { if (!tipo.disabled) { e.preventDefault(); cerrar(); } }
    else if (e.key === 'Enter' && e.target === tipo && !ok.disabled) { e.preventDefault(); ok.click(); }
  };
  ok.onclick = async () => {
    bloquear(true); msg('Verificando…');
    const falla = await prcpVinculos();
    if (falla) { bloquear(false); msg(falla, true); return; }
    const chk = prcpChequear(ed.plu, ed.base && ed.base.plu, prcpEst.vinc);
    if (!chk.ok) { bloquear(false); msg(chk.motivo, true); return; }
    if (chk.mueveDe && !ed.confirmado) {
      ed.confirmado = true; bloquear(false); ok.textContent = 'Sí, mover';
      msg(`Ya es pack/bulto de ${chk.mueveDe.basePlu} (${chk.mueveDe.baseNombre}): al asignarlo se mueve a este código.`, true);
      return;
    }
    ok.textContent = 'Guardando…'; msg('Guardando…');
    const r = await prrPedir('PUT', prcpUrlVinculo(ed.base.plu), { basePlu: ed.plu, tipo: tipo.value });
    if (!r.ok) { bloquear(false); ok.textContent = ed.confirmado ? 'Sí, mover' : 'Asignar'; msg(r.datos.error || 'No se pudo asignar', true); return; }
    prcpEst.ocupado = true;
    await prcpTrasGuardar(ctx, ed.prod, ed.plu);
  };
  $('prcpBusca').focus();
}

// Conecta los botones de las celdas dentro de `raiz` (delegación) y el editor abierto. Llamar tras cada pintado.
function prcpConectar(raiz, ctx) {
  if (!raiz) return;
  raiz._prcpCtx = ctx; // el listener se agrega una sola vez por raíz (conviven con el de los otros módulos de Códigos)
  if (!raiz._prcpOk) raiz._prcpOk = true; else { if (prcpEst.ed && document.getElementById('prcpEditor')) prcpConectarEditor(ctx); return; }
  raiz.addEventListener('click', e => {
    const ctx = raiz._prcpCtx, b = e.target.closest && e.target.closest('[data-prcp]');
    if (!b || !raiz.contains(b) || b.disabled) return;
    const a = b.dataset.prcp;
    if (a === 'asignar') { prcpEst.ed = { plu: b.dataset.plu, prod: b.dataset.prod, tipo: b.dataset.tipo || 'pack', base: null, confirmado: false }; prcpEst.quitar = null; prcpEst.error = ''; ctx.repintar(); }
    else if (a === 'quitar') { prcpEst.quitar = { plu: b.dataset.plu, prod: b.dataset.prod, pack: b.dataset.pack }; prcpEst.ed = null; prcpEst.error = ''; ctx.repintar(); }
    else if (a === 'quitar-si') prcpQuitar(ctx);
    else if (a === 'quitar-no') { prcpEst.quitar = null; ctx.repintar(); }
  });
  if (prcpEst.ed && document.getElementById('prcpEditor')) prcpConectarEditor(ctx);
}
