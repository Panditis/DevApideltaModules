// ── Precios · Producción › Presentaciones (vista global): grilla, edición en celda y pegado de Excel ────────────────
// Script clásico, después de precios_prod_global.js. Reusa de la grilla de Códigos: prcFilaDeCodigo, prcNuevaFila, prcArmarLote,
// prcParsearPegado, prcCampoDeError, PRC_PLU, PRC_MSG_SIGA, y prrTxt/prrNum/prrIcono. Edición por celda (peso, código): arma el
// lote de la variedad con sus códigos hermanos y hace PUT productos/:id/codigos (todo o nada, con `actualizado`); el código se
// chequea contra SIGA (GET plu/:plu/chequeo) antes de guardar y el error queda junto al campo.
// Teclado: ↑↓ entre filas (o entre celdas de la misma columna), Space marca la fila, Enter abre el peso / pliega el grupo,
// Esc deshace la celda y vuelve a la fila.

const PRG_DEBOUNCE_MS = 400;
const PRG_ICONO_EST = { ok: 'ok', sv: 'chk', cambio: 'sin', falta: 'err', sin: 'sin', sinCodigo: 'sin' };
const prgIconoCaret = '<svg class="caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
const prgFilaDe = k => (prg.filas || []).find(f => prgClaveFila(f) === k);
const prgSeleccionable = f => f.plu != null;

// ── Render ──────────────────────────────────────────────────────────────────────
const htmlEstadoGlobal = est => `<span class="prr-est ${est.t}">${prrIcono(PRG_ICONO_EST[est.t])}${esc(est.m)}</span>`;
function htmlRecetaGlobal(f) {
  const txt = f.receta == null ? 'Sin asignar' : f.clase === 'envasado' ? `Granel ${f.receta}` : f.receta;
  const que = f.clase === 'envasado' ? 'el granel' : 'la receta';
  return f.receta == null
    ? `<button type="button" class="prr-lk prr-warn" data-a="abrir" aria-label="Sin asignar: abrir el editor para asignar ${que}">${prrIcono('warn')}${txt}</button>`
    : `<button type="button" class="prr-lk" data-a="abrir" aria-label="${esc(txt)}: abrir el editor en esta variedad"><span class="prr-est ok" style="padding:0">${prrIcono('ok')}</span> ${esc(txt)}</button>`;
}
function htmlFilaGlobal(f, n, tab0) {
  const k = prgClaveFila(f), est = prgEstadoFila(f, prgDetDe(f.productoId)), marcada = prg.sel.has(k);
  const err = c => prg.erroresCelda.get(`${k}|${c}`) || (c === 'plu' && prg.erroresLote.get(prgClaveItem(f.productoId, f.plu))) || '';
  const editable = f.plu != null && !f.sinSiga;
  const input = (c, valor, cls, etiqueta, modo) => `<input class="prr-in ${cls}" data-c="${c}" data-orig="${esc(valor)}" value="${esc(valor)}" inputmode="${modo}" autocomplete="off" aria-label="${etiqueta}, fila ${n}"${err(c) ? ` aria-invalid="true" aria-describedby="prge-${n}-${c}"` : ''}>`;
  const msg = c => `<div class="prr-err" id="prge-${n}-${c}" data-e="${c}">${esc(err(c))}</div>`;
  const codigo = f.plu == null ? `<span class="prr-warn">${prrIcono('warn')}Sin código</span>`
    : f.sinSiga ? `<span class="font-semibold tabular-nums">${esc(f.plu)}</span> <span class="text-gris text-xs">código viejo, solo lectura</span>${msg('plu')}`
    : `${input('plu', f.plu, 'font-semibold', 'Código SIGA', 'numeric')}<div class="prr-nom" data-e="nom">${esc(f.nombre || '')}</div>${msg('plu')}`;
  const peso = editable ? `${input('kg', prrTxt(f.kgPorUnidad), 'num', 'Peso en kg', 'decimal')}${msg('kg')}` : `<span class="text-gris">${f.kgPorUnidad != null ? esc(prrTxt(f.kgPorUnidad)) : '—'}</span>`;
  const chk = prgSeleccionable(f) ? `<input type="checkbox" class="prg-chk" data-sel aria-label="Seleccionar ${esc(f.plu)} (${esc(f.variante)})"${marcada ? ' checked' : ''}>` : '';
  return `<tr data-k="${esc(k)}" tabindex="${k === tab0 ? 0 : -1}" class="${marcada ? 'marcada' : ''}">
    <td>${chk}</td><td>${codigo}</td>
    <td class="c-clase"><span class="prg-clase ${f.clase === 'envasado' ? 'env' : ''}">${PRG_CLASES[f.clase]}</span></td>
    <td class="c-prod">${esc(prgNombreProducto(f))}</td><td>${esc(f.variante || '—')}</td>
    <td class="num">${peso}</td><td class="num">${f.envase ? esc(f.envase) : '<span class="text-gris">—</span>'}</td>
    <td>${htmlRecetaGlobal(f)}</td>
    <td data-e="estado">${htmlEstadoGlobal(est)}${prgValidable(est) ? ` <button type="button" class="prr-lk" data-a="validar" aria-label="Validar el costo de ${esc(f.plu)}">Validar</button>` : ''}</td></tr>`;
}
function htmlGrupoGlobal(g, tab0) {
  const plegado = prg.plegados.has(g.clave), k = 'g:' + g.clave;
  const avisos = [g.sinReceta ? `${g.sinReceta} sin receta` : '', g.sinCodigo ? `${g.sinCodigo} sin código` : ''].filter(Boolean).join(' · ');
  const sel = g.filas.filter(prgSeleccionable);
  return `<tr class="prg-grupo" data-k="${esc(k)}" data-g="${esc(g.clave)}" tabindex="${k === tab0 ? 0 : -1}">
    <td>${sel.length ? `<input type="checkbox" class="prg-chk" data-gsel aria-label="Seleccionar los códigos de ${esc(g.producto)}">` : ''}</td>
    <td colspan="8"><button type="button" class="prg-plegar" data-a="plegar" aria-expanded="${!plegado}">${prgIconoCaret}<b>${esc(g.producto)}</b>
      <span class="prg-clase ${g.clase === 'envasado' ? 'env' : ''}">${PRG_CLASES[g.clase]}</span><span class="prg-n">${prgTextoCodigos(g.codigos)}</span>
      ${avisos ? `<span class="prr-warn">${prrIcono('warn')}${avisos}</span>` : ''}</button></td></tr>`;
}
function htmlGrillaGlobal() {
  const filas = prgFiltradas();
  if (!prg.filas.length) return '<div class="prr-vacio">Todavía no hay presentaciones. Se crean desde el editor (Recetas › Códigos o Envasado › Códigos).</div>';
  if (!filas.length) return '<div class="prr-vacio">Ninguna presentación coincide con el filtro. <button type="button" class="prr-lk" data-a="limpiar" id="prgLimpiar">Quitar filtros</button></div>';
  const grupos = prgAgrupar(filas);
  const claves = prg.agrupar ? grupos.flatMap(g => ['g:' + g.clave, ...(prg.plegados.has(g.clave) ? [] : g.filas.map(prgClaveFila))]) : filas.map(prgClaveFila);
  const tab0 = claves.includes(prg.foco) ? prg.foco : claves[0];
  let n = 0;
  const cuerpo = prg.agrupar ? grupos.map(g => htmlGrupoGlobal(g, tab0) + (prg.plegados.has(g.clave) ? '' : g.filas.map(f => htmlFilaGlobal(f, ++n, tab0)).join(''))).join('')
    : filas.map(f => htmlFilaGlobal(f, ++n, tab0)).join('');
  const nSel = filas.filter(f => prg.sel.has(prgClaveFila(f))).length;
  return `<table class="prr-t prg-t ${prg.agrupar ? 'prg-agr' : ''}" id="prgTabla"><caption class="sr-only">Presentaciones de Producción: Con receta y Envasado</caption>
    <thead><tr><th style="width:2rem"><input type="checkbox" class="prg-chk" id="prgSelTodo" aria-label="Seleccionar todas las presentaciones filtradas"></th>
      <th style="width:11rem">Código</th><th class="c-clase">Clase</th><th class="c-prod">Producto / Familia</th><th>Variante</th><th class="num" style="width:6.5rem">Peso (kg)</th>
      <th class="num">Envase</th><th>Receta</th><th style="width:13rem">Estado</th></tr></thead><tbody>${cuerpo}</tbody></table>
    <div class="prr-pie"><span><b class="tabular-nums text-ink">${prgTextoCodigos(filas.filter(f => f.plu != null).length)}</b> · ${nSel} seleccionado${nSel === 1 ? '' : 's'}</span>
      <span class="ml-auto">↑↓ entre filas · Espacio marca · Enter edita el peso · Esc deshace</span></div>`;
}

// Estado (columna Estado) sin repintar, cuando llegan los costeos de los productos.
function prgRefrescarEstados() {
  if (prg.sub === 'pack') { prgPintarCuerpo(); return; }
  document.querySelectorAll('#prgCuerpo tr[data-k] [data-e=estado]').forEach(td => {
    const f = prgFilaDe(td.closest('tr').dataset.k);
    if (!f) return;
    const est = prgEstadoFila(f, prgDetDe(f.productoId));
    td.innerHTML = htmlEstadoGlobal(est) + (prgValidable(est) ? ` <button type="button" class="prr-lk" data-a="validar" aria-label="Validar el costo de ${esc(f.plu)}">Validar</button>` : '');
  });
  prgPintarMasiva();
}
// Marcas de selección sin repintar (no pierde el foco).
function prgActualizarSeleccion() {
  document.querySelectorAll('#prgCuerpo tr[data-k]:not([data-g])').forEach(tr => {
    const m = prg.sel.has(tr.dataset.k);
    tr.classList.toggle('marcada', m);
    const c = tr.querySelector('[data-sel]'); if (c) c.checked = m;
  });
  const estadoDe = filas => { const s = filas.filter(prgSeleccionable), n = s.filter(f => prg.sel.has(prgClaveFila(f))).length; return [n === s.length && n > 0, n > 0 && n < s.length]; };
  document.querySelectorAll('#prgCuerpo tr[data-g]').forEach(tr => {
    const g = prgAgrupar(prgFiltradas()).find(x => x.clave === tr.dataset.g), c = tr.querySelector('[data-gsel]');
    if (g && c) [c.checked, c.indeterminate] = estadoDe(g.filas);
  });
  const todo = document.getElementById('prgSelTodo');
  if (todo) [todo.checked, todo.indeterminate] = estadoDe(prgFiltradas());
  const pie = document.querySelector('#prgCuerpo .prr-pie span');
  if (pie) { const f = prgFiltradas(), n = f.filter(x => prg.sel.has(prgClaveFila(x))).length; pie.innerHTML = `<b class="tabular-nums text-ink">${prgTextoCodigos(f.filter(x => x.plu != null).length)}</b> · ${n} seleccionado${n === 1 ? '' : 's'}`; }
  prgPintarMasiva();
}
function prgMarcarCelda(k, campo, msg) {
  const tr = document.querySelector(`#prgCuerpo tr[data-k="${CSS.escape(k)}"]`);
  if (!tr) return;
  const inp = tr.querySelector(`[data-c="${campo}"]`), e = tr.querySelector(`[data-e="${campo}"]`);
  if (e) e.textContent = msg || '';
  if (inp) { if (msg) { inp.setAttribute('aria-invalid', 'true'); if (e) inp.setAttribute('aria-describedby', e.id); } else { inp.removeAttribute('aria-invalid'); inp.removeAttribute('aria-describedby'); } }
}

// ── Eventos ─────────────────────────────────────────────────────────────────────
function conectarGrillaGlobal() {
  const lim = document.getElementById('prgLimpiar');
  if (lim) lim.onclick = () => { prg.modo = 'todas'; prg.clase = 'todas'; prg.q = ''; $prg('prgQ').value = ''; $prg('prgClase').value = 'todas'; prgPintarTodo(); };
  const t = document.getElementById('prgTabla');
  if (!t) return;
  t.addEventListener('focusin', e => { const tr = e.target.closest('tr[data-k]'); if (tr) prg.foco = tr.dataset.k; });
  t.addEventListener('click', e => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const tr = b.closest('tr'), f = prgFilaDe(tr.dataset.k);
    if (b.dataset.a === 'plegar') { prgPlegarGrupo(tr.dataset.g); return; }
    if (!f) return;
    if (b.dataset.a === 'abrir') prgAbrirEditor(f);
    else if (b.dataset.a === 'validar') prgEjecutar('validar', [f]); // precios_prod_global_acciones.js
  });
  t.addEventListener('change', e => {
    const el = e.target;
    if (el.matches('[data-sel]')) { const k = el.closest('tr').dataset.k; if (el.checked) prg.sel.add(k); else prg.sel.delete(k); prgActualizarSeleccion(); }
    else if (el.matches('[data-gsel]')) { prgMarcarFilas(prgAgrupar(prgFiltradas()).find(g => g.clave === el.closest('tr').dataset.g), el.checked); }
    else if (el.id === 'prgSelTodo') prgMarcarFilas({ filas: prgFiltradas() }, el.checked);
    else if (el.matches('[data-c]')) prgGuardarCelda(prgFilaDe(el.closest('tr').dataset.k), el.dataset.c, el);
  });
  t.addEventListener('input', e => { if (e.target.matches('[data-c=plu]')) prgChequearEnVivo(e.target); else if (e.target.matches('[data-c]')) prgMarcarCelda(e.target.closest('tr').dataset.k, e.target.dataset.c, ''); });
  t.addEventListener('keydown', prgTeclas);
}
function prgMarcarFilas(g, marcar) {
  (g ? g.filas : []).filter(prgSeleccionable).forEach(f => { if (marcar) prg.sel.add(prgClaveFila(f)); else prg.sel.delete(prgClaveFila(f)); });
  prgActualizarSeleccion();
}
function prgPlegarGrupo(clave) {
  if (prg.plegados.has(clave)) prg.plegados.delete(clave); else prg.plegados.add(clave);
  prg.recuperarFoco = { k: 'g:' + clave };
  prgPintarCuerpo();
}
function prgTeclas(e) {
  const el = e.target, tr = el.closest('tr[data-k]');
  if (!tr) return;
  const filas = [...document.querySelectorAll('#prgTabla tbody tr[data-k]')], i = filas.indexOf(tr);
  if (el.matches('[data-c]')) { // dentro de una celda editable
    const c = el.dataset.c;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); el.value = el.dataset.orig; prgMarcarCelda(tr.dataset.k, c, ''); tr.focus(); }
    else if (e.key === 'Enter') { e.preventDefault(); prg.recuperarFoco = { k: tr.dataset.k, c }; el.blur(); const s = filas.slice(i + 1).find(x => x.querySelector(`[data-c="${c}"]`)); if (s) s.querySelector(`[data-c="${c}"]`).focus(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const s = (e.key === 'ArrowDown' ? filas.slice(i + 1) : filas.slice(0, i).reverse()).find(x => x.querySelector(`[data-c="${c}"]`));
      if (s) { e.preventDefault(); const n = s.querySelector(`[data-c="${c}"]`); n.focus(); n.select(); }
    }
    return;
  }
  if (el !== tr) return; // botones y casillas: su comportamiento nativo
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const s = filas[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (s) s.focus(); }
  else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); filas[e.key === 'Home' ? 0 : filas.length - 1].focus(); }
  else if (e.key === ' ') {
    e.preventDefault();
    const c = tr.querySelector('[data-sel],[data-gsel]');
    if (c) { c.checked = !c.checked; c.dispatchEvent(new Event('change', { bubbles: true })); }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (tr.dataset.g) prgPlegarGrupo(tr.dataset.g);
    else { const p = tr.querySelector('[data-c=kg]'); if (p) { p.focus(); p.select(); } }
  }
}

// ── Chequeo SIGA del código y guardado por celda ────────────────────────────────
const prgHermanas = f => (prg.filas || []).filter(x => x.productoId === f.productoId && (x.recetaId ?? null) === (f.recetaId ?? null) && x.plu != null);
async function prgChequear(f, plu) {
  if (!PRC_PLU.test(plu)) return { ok: false, msg: 'Código numérico de SIGA' };
  const qs = `?productoId=${encodeURIComponent(f.productoId)}${f.clase === 'receta' && f.recetaId ? `&recetaId=${encodeURIComponent(f.recetaId)}` : ''}`;
  const r = await prrPedir('GET', `${API_PROD}/plu/${plu}/chequeo${qs}`);
  if (r.status === 0 || r.status >= 500) return { ok: false, caido: true, msg: PRC_MSG_SIGA };
  if (!r.ok) return { ok: false, msg: r.datos.error || 'No se pudo verificar el código' };
  const d = r.datos;
  if (!d.existe) return { ok: false, msg: `El código ${plu} no existe en SIGA` };
  if (d.duenio) return { ok: false, msg: `Ya es de “${d.duenio.producto}”`, nombre: d.nombre };
  if (prgHermanas(f).some(x => x !== f && x.plu === plu)) return { ok: false, msg: 'Repetido en esta variedad', nombre: d.nombre };
  return { ok: true, nombre: d.nombre };
}
// Mientras escribe el código (debounce): nombre de SIGA o el error junto al campo.
function prgChequearEnVivo(inp) {
  const tr = inp.closest('tr'), f = prgFilaDe(tr.dataset.k), plu = inp.value.trim();
  clearTimeout(inp._t);
  prgMarcarCelda(tr.dataset.k, 'plu', '');
  if (!plu || plu === f.plu) { inp._chk = null; return; }
  inp._t = setTimeout(async () => {
    const nom = tr.querySelector('[data-e=nom]');
    if (nom) nom.textContent = 'Verificando…';
    const res = await prgChequear(f, plu);
    if (inp.value.trim() !== plu) return;
    inp._chk = { plu, res };
    if (nom) nom.textContent = res.nombre || '';
    prgMarcarCelda(tr.dataset.k, 'plu', res.ok ? '' : res.msg);
  }, PRG_DEBOUNCE_MS);
}
// Filas de la grilla de Códigos (prc*) de la variedad de `f`, con la celda `campo` cambiada a `valor`.
function prgFilasGrilla(f, cambio) {
  return prgHermanas(f).map(x => {
    const g = prcFilaDeCodigo({ plu: x.plu, kgPorUnidad: x.kgPorUnidad, minutosPorUnidad: x.minutosPorUnidad, insumos: x.insumos, sinSiga: x.sinSiga });
    return x === f && cambio ? { ...g, ...cambio } : g;
  });
}
// PUT del lote de una variedad. → { ok } | { tipo, msg, errores:[{ i (índice en el lote), campo, error }] }
async function prgPutVariedad(f, codigos) {
  const r = await prrPedir('PUT', urlProd(f.productoId, '/codigos'), { actualizado: prg.actualizados[f.productoId] ?? '', ...(f.clase === 'receta' && f.recetaId ? { recetaId: f.recetaId } : {}), codigos });
  if (r.ok) { prgInvalidarDets([f.productoId]); return { ok: true, datos: r.datos }; }
  if (r.status === 0) return { tipo: 'red', msg: r.datos.error };
  if (r.status === 503) return { tipo: 'siga', msg: PRC_MSG_SIGA + ': no se guardó nada' };
  if (r.status === 409) return { tipo: 'conflicto', msg: 'Otro usuario cambió este producto mientras editabas: se recargó, repetí el cambio.' };
  return { tipo: 'errores', msg: r.datos.error || 'No se pudo guardar', errores: (r.datos.errores || []).map(x => ({ i: x.fila, campo: prcCampoDeError(x.error), error: x.error })) };
}
async function prgGuardarCelda(f, c, inp) {
  if (!f) return;
  const k = prgClaveFila(f), valor = inp.value.trim(), orig = c === 'kg' ? prrTxt(f.kgPorUnidad) : f.plu;
  if (valor === String(orig)) return;
  prg.erroresCelda.delete(`${k}|${c}`);
  const { codigos, indices, errores } = prcArmarLote(prgFilasGrilla(f, { [c]: valor }));
  const propio = errores.find(x => prgHermanas(f)[x.i] === f && x.campo === c);
  if (propio) { prg.erroresCelda.set(`${k}|${c}`, propio.error); prgMarcarCelda(k, c, propio.error); return; }
  if (c === 'plu') {
    const res = inp._chk && inp._chk.plu === valor ? inp._chk.res : await prgChequear(f, valor);
    if (!res.ok) { prg.erroresCelda.set(`${k}|plu`, res.msg); prgMarcarCelda(k, 'plu', res.msg); return; }
  }
  if (errores.length) { avisar(`No se puede guardar: otra fila de esta variedad tiene un error (${errores[0].error}). Corregila en el editor.`); return; }
  const res = await prgPutVariedad(f, codigos);
  if (res.ok) {
    prg.recuperarFoco = { k: c === 'plu' ? prgClaveFila({ ...f, plu: valor }) : k, c };
    await prgCargar({ silencioso: true });
    avisoExito(c === 'plu' ? 'Código guardado' : 'Peso guardado');
    return;
  }
  const mia = (res.errores || []).find(x => indices[x.i] === prgHermanas(f).indexOf(f));
  const msg = mia ? mia.error : res.msg;
  prg.erroresCelda.set(`${k}|${mia ? mia.campo : c}`, msg);
  prgMarcarCelda(k, mia ? mia.campo : c, msg);
  if (res.tipo === 'conflicto') await prgCargar({ silencioso: true });
}

// ── Pegar desde Excel ───────────────────────────────────────────────────────────
function prgAlternarPegado(forzar) {
  prg.pegar = forzar ?? !prg.pegar;
  const caja = $prg('prgPegado');
  $prg('prgPegar').setAttribute('aria-expanded', String(prg.pegar));
  caja.classList.toggle('hidden', !prg.pegar);
  if (!prg.pegar) { $prg('prgPegar').focus(); return; }
  const vs = prgVariedades(prg.filas || []);
  caja.innerHTML = `<label class="block text-xs mb-1" for="prgVar">Agregar a la variedad</label>
    <select id="prgVar" class="prg-sel mb-2" style="max-width:100%">${vs.map((v, i) => `<option value="${i}">${esc(v.label)} (${esc(PRG_CLASES[v.clase])})</option>`).join('')}</select>
    <label class="block text-xs mb-1" for="prgTxt">Pegá columnas de Excel: Código, Peso (kg), Envase, Tapa, Etiqueta, Otros. Una fila por línea.</label>
    <textarea id="prgTxt" class="prr-in" style="height:90px;padding:6px" spellcheck="false"></textarea>
    <div class="flex gap-2 mt-2"><button type="button" class="${btnPrim}" id="prgPegarOk">Agregar y guardar</button><button type="button" class="${btnCls}" id="prgPegarX">Cancelar</button></div>
    <div id="prgRechazos" role="alert" class="prr-err mt-1"></div>`;
  $prg('prgPegarX').onclick = () => prgAlternarPegado(false);
  $prg('prgPegarOk').onclick = () => prgPegarOk(vs);
  $prg('prgVar').focus();
}
async function prgPegarOk(vs) {
  const v = vs[$prg('prgVar').selectedIndex], salida = $prg('prgRechazos'), boton = $prg('prgPegarOk');
  if (!v) { salida.textContent = 'No hay variedades donde agregar.'; return; }
  const { filas: nuevas, rechazos } = prcParsearPegado($prg('prgTxt').value);
  if (rechazos.length) { salida.innerHTML = 'No se guardó nada. Corregí y pegá de nuevo:<br>' + rechazos.map(r => `Línea ${r.linea}: ${esc(r.motivo)}`).join('<br>'); return; }
  if (!nuevas.length) { salida.textContent = 'No hay nada para agregar.'; return; }
  const ref = { productoId: v.productoId, recetaId: v.recetaId, clase: v.clase };
  const base = prgFilasGrilla(ref).length, filasG = [...prgFilasGrilla(ref), ...nuevas.map(x => prcNuevaFila({ ...x, editada: true }))];
  const { codigos, indices, errores } = prcArmarLote(filasG);
  if (errores.length) { salida.innerHTML = errores.map(x => `${x.i >= base ? `Línea ${x.i - base + 1}` : 'Fila existente'}: ${esc(x.error)}`).join('<br>'); return; }
  boton.disabled = true; salida.textContent = 'Guardando…';
  const res = await prgPutVariedad(ref, codigos);
  boton.disabled = false;
  if (res.ok) { prgAlternarPegado(false); await prgCargar({ silencioso: true }); avisoExito(`${nuevas.length} código${nuevas.length === 1 ? '' : 's'} agregado${nuevas.length === 1 ? '' : 's'}`); return; }
  const linea = x => { const j = indices[x.i]; return j >= base ? `Línea ${j - base + 1}` : 'Fila existente'; };
  salida.innerHTML = res.errores && res.errores.length ? 'No se guardó nada:<br>' + res.errores.map(x => `${linea(x)}: ${esc(x.error)}`).join('<br>') : esc(res.msg);
  if (res.tipo === 'conflicto') await prgCargar({ silencioso: true });
}
