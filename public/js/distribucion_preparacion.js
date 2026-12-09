'use strict';

// Distribución — control de preparación (E1): estado de preparados por sucursal, modo escaneo,
// badge Prep en la lista y tab "Preparados". Se carga ANTES del script inline de distribucion.html;
// usa sus globals (datos, datosP, fmt, escHtml, SUC_P, activarTab...) solo en tiempo de ejecución.
// Contrato: GET /api/distribucion/preparado?suc=  y  POST /api/distribucion/preparado/{escanear,agregar,deshacer,editar}.
// Keys de sucursal = las de distribucion_config.json (las de Pesables); Almacén usa alias.

const PREP_SUCS = [['riv','Rivadavia'],['urq','Urquiza'],['nacion','Nación'],['chaca','Chacabuco'],['pergamino','Pergamino'],['sanpedro','San Pedro'],['ramallo','Villa Ramallo']];
const PREP_ALIAS = { sanPedro: 'sanpedro', sucursal9: 'ramallo' };   // keys de SUC_A → config
const prepKey = (k) => PREP_ALIAS[k] || k;
const prepLabel = (k) => (PREP_SUCS.find(([s]) => s === k) || [k, k])[1];
const PREP_SUC_LS = 'prepSucursal';

let PREP = {};   // PREP[suc][plu] = { plu, nombre, cant, meta, estado: parcial|completo|cotizado, extra }

// ── Datos ──────────────────────────────────────────────────────────────────
// Acepta array, {filas|totales|items:[...]} u objeto keyed por plu.
function prepNormalizar(j) {
  const arr = (j && j.filas) || [];
  const out = {};
  for (const f of arr) if (f && f.plu != null) out[Number(f.plu)] = { ...f, plu: Number(f.plu), cant: +f.cant || 0, meta: +f.meta || 0 };
  return out;
}
async function prepCargarSuc(suc) {
  try {
    const r = await fetch('/api/distribucion/preparado?suc=' + encodeURIComponent(suc));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return prepNormalizar(await r.json());
  } catch (e) { return PREP[suc] || {}; }   // si falla, conserva lo último conocido
}
async function prepCargarTodas() {
  const res = await Promise.all(PREP_SUCS.map(([k]) => prepCargarSuc(k)));
  PREP = Object.fromEntries(PREP_SUCS.map(([k], i) => [k, res[i]]));
  const pill = document.getElementById('pillPrep');
  if (pill) pill.textContent = Object.values(PREP).reduce((s, m) => s + Object.values(m).filter(f => f.estado !== 'cotizado').length, 0);
}
async function prepPost(accion, body) {
  try {
    const r = await fetch('/api/distribucion/preparado/' + accion, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return { ...j, _status: r.status, _ok: r.ok && j.ok !== false };
  } catch (e) { return { _ok: false, _status: 0, error: 'Sin conexión con el servidor' }; }
}
const prepNombre = (plu) => {
  const r = (typeof datos !== 'undefined' && datos.find(x => x.plu == plu)) || (typeof datosP !== 'undefined' && datosP.find(x => x.plu == plu));
  return r ? r.nombre : '';
};

// ── Badge en la lista ───────────────────────────────────────────────────────
// Prep vigente (no cotizado) para suc+plu, o null. `v` = valor de enviar (el backend puede marcarlo 'Prep').
function prepVigente(suc, plu, v) {
  const f = (PREP[suc] || {})[plu];
  if (f && f.estado !== 'cotizado') return f;
  return v === 'Prep' ? { estado: 'completo', cant: 0, meta: 0 } : null;
}
const prepCompleta = (suc, plu, v) => { const f = prepVigente(suc, plu, v); return !!f && f.estado === 'completo'; };
function prepTxt(f) { return f.estado === 'parcial' && f.meta ? `Prep ${fmt(f.cant)}/${fmt(f.meta)}` : 'Prep'; }
// ¿Alguna de las sucursales visibles tiene Prep (parcial o completo) para la fila?
const prepTieneAlguna = (r, sucs, vis) => sucs.some(([k]) => vis.has(k) && !!prepVigente(prepKey(k), r.plu, r.enviar[k]));

// ── Aviso "cotizado sin preparar" (campo cotSinPrep:{k:cant} de la fila; k = clave de enviar) ──
// Prep gana: si la celda tiene Prep vigente no se muestra el aviso. `suc` = clave de PREP, `k` = clave de enviar.
function cotAviso(r, k, suc, v) {
  const n = r.cotSinPrep && r.cotSinPrep[k];
  if (!(n > 0) || prepVigente(suc, r.plu, v)) return '';
  const tip = `Cotizado sin preparar: ${fmt(n)}`;
  return `<span class="cot-aviso" title="${tip}" aria-label="${tip}">⚠ ${fmt(n)}</span>`;
}
const cotTieneAlguna = (r, sucs, vis, aKey) => sucs.some(([k]) => vis.has(k) && !!cotAviso(r, k, aKey(k), r.enviar[k]));

// ── Sonido (Web Audio, sin archivos) ────────────────────────────────────────
let prepAudio = null;
function prepBeep(notas) {   // notas: [[freq, ms, tipo]]
  if (!document.getElementById('prep-sonido')?.checked) return;
  try {
    prepAudio = prepAudio || new (window.AudioContext || window.webkitAudioContext)();
    let t = prepAudio.currentTime;
    for (const [f, ms, tipo] of notas) {
      const o = prepAudio.createOscillator(), g = prepAudio.createGain();
      o.type = tipo || 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + ms / 1000);
      o.connect(g); g.connect(prepAudio.destination); o.start(t); o.stop(t + ms / 1000);
      t += ms / 1000 + 0.03;
    }
  } catch (e) { /* sin audio: el feedback visual alcanza */ }
}
const PREP_SONIDO = {
  ok: [[880, 90]],
  completo: [[660, 90], [990, 160]],
  nopedido: [[420, 110, 'square'], [420, 110, 'square']],
  desc: [[180, 380, 'sawtooth']],
  err: [[180, 380, 'sawtooth']],
};
function prepFeedback(tipo, texto) {
  const el = document.getElementById('prep-feedback');
  el.className = 'prep-fb ' + tipo; el.textContent = texto;
  prepBeep(PREP_SONIDO[tipo]);
}

// ── Modo preparación ───────────────────────────────────────────────────────
let prepCola = Promise.resolve();   // serializa lecturas rápidas del lector
const prepSucActual = () => document.getElementById('prep-suc').value;
const prepAbierto = () => document.getElementById('prep-modo').classList.contains('open');
const prepFoco = () => document.getElementById('prep-input').focus();

async function prepAbrirModo() {
  const sel = document.getElementById('prep-suc');
  if (!sel.options.length) {
    sel.innerHTML = PREP_SUCS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
    sel.value = localStorage.getItem(PREP_SUC_LS) || PREP_SUCS[0][0];
    if (!sel.value) sel.value = PREP_SUCS[0][0];
  }
  document.getElementById('prep-modo').classList.add('open');
  document.getElementById('prep-feedback').className = 'prep-fb'; document.getElementById('prep-feedback').textContent = 'Listo para escanear';
  prepFoco();
  const faltan = [];
  if (typeof datos !== 'undefined' && !datos.length) faltan.push(cargar());
  if (typeof pCargado !== 'undefined' && !pCargado) faltan.push(cargarP());
  await Promise.all([prepCargarTodas(), ...faltan]);
  prepRenderLista();
}
function prepCerrarModo() {
  document.getElementById('prep-modo').classList.remove('open');
  if (typeof tabActual !== 'undefined') { prepRefrescarListas(); }
}
function prepRefrescarListas() {
  if (tabActual === 'almacen' && typeof render === 'function') render();
  else if (tabActual === 'pesables' && typeof renderP === 'function') renderP();
  else if (tabActual === 'preparados') prepRenderTab();
}

// Filas pendientes de la sucursal: pedidas (enviar > 0) o con avance parcial, sin las completas.
function prepFilasPendientes(suc) {
  const m = new Map();
  const sumar = (rows, key, tipo) => (rows || []).forEach(r => {
    const v = r.enviar && r.enviar[key];
    if (typeof v === 'number' && v > 0) m.set(r.plu, { plu: r.plu, nombre: r.nombre, tipo, pedido: v, cot: r.cotSinPrep && r.cotSinPrep[key] > 0 ? r.cotSinPrep[key] : 0 });
  });
  sumar(typeof datos !== 'undefined' ? datos : [], Object.keys(PREP_ALIAS).find(a => PREP_ALIAS[a] === suc) || suc, 'Almacén');
  sumar(typeof datosP !== 'undefined' ? datosP : [], suc, 'Pesable');
  const prep = PREP[suc] || {};
  for (const f of Object.values(prep)) {
    if (f.estado === 'cotizado') continue;
    if (!m.has(f.plu)) m.set(f.plu, { plu: f.plu, nombre: f.nombre || prepNombre(f.plu), tipo: f.extra ? 'Extra' : '', pedido: f.meta });
  }
  return [...m.values()].map(x => {
    const f = prep[x.plu];
    return { ...x, cant: f ? f.cant : 0, meta: f && f.meta ? f.meta : x.pedido, completo: !!f && f.estado === 'completo', extra: !!f && !!f.extra };
  }).filter(x => !x.completo).sort((a, b) => (b.cant > 0) - (a.cant > 0) || String(a.nombre).localeCompare(String(b.nombre)));
}
function prepRenderLista() {
  const suc = prepSucActual();
  const filas = prepFilasPendientes(suc);
  const body = document.getElementById('prep-body');
  document.getElementById('prep-resumen').textContent = `${filas.length} pendientes · ${prepLabel(suc)}`;
  if (!filas.length) { body.innerHTML = '<tr><td colspan="5" class="prep-vacio">Sin productos pendientes para esta sucursal.</td></tr>'; return; }
  body.innerHTML = filas.map(f => {
    const pct = f.meta > 0 ? Math.min(100, Math.round(f.cant / f.meta * 100)) : 0;
    return `<tr>
      <td class="l plu">${f.plu}</td>
      <td class="l">${escHtml(f.nombre)}${f.extra ? ' <span class="prep-extra">extra</span>' : ''}${f.cot > 0 && !f.cant ? ` <span class="cot-aviso" title="Cotizado sin preparar: ${fmt(f.cot)}">⚠ ${fmt(f.cot)}</span>` : ''}<div class="prep-sub">${escHtml(f.tipo)}</div></td>
      <td class="prep-av"><b>${fmt(f.cant) === '·' ? '0' : fmt(f.cant)}</b>/${fmt(f.meta)}<div class="prep-bar"><i style="width:${pct}%"></i></div></td>
      <td><button onclick="prepEditar(${f.plu})" aria-label="Editar cantidad de ${escHtml(f.nombre)}">Editar</button></td>
    </tr>`;
  }).join('');
}

async function prepProcesarCodigo(codigo) {
  const suc = prepSucActual();
  const r = await prepPost('escanear', { suc, codigo });
  if (r.noPedido) {
    prepFeedback('nopedido', `No pedido: ${r.nombre || r.plu}`);
    const ok = await apdConfirmar(`"${r.nombre || r.plu}" no está pedido para ${prepLabel(suc)}.\n¿Agregar ${fmt(r.cant)} como extra?`,
      { titulo: 'Producto no pedido', aceptar: 'Agregar como extra', cancelar: 'Descartar' });
    if (ok) {
      const a = await prepPost('agregar', { suc, plu: r.plu, cant: r.cant, extra: true });
      a._ok ? prepFeedback('ok', `Extra agregado: ${r.nombre || r.plu} (+${fmt(r.cant)})`) : prepFeedback('err', a.error || 'No se pudo agregar');
    } else prepFeedback('desc', 'Descartado, no se registró');
  } else if (r.desconocido || r._status === 404) {
    prepFeedback('desc', `Código desconocido: ${codigo}`);
    prepAbrirManual(codigo);
  } else if (!r._ok) {
    prepFeedback('err', r.error || 'Error al registrar la lectura');
  } else {
    const f = r.fila || {};
    const nom = f.nombre || prepNombre(f.plu) || f.plu || '';
    f.estado === 'completo'
      ? prepFeedback('completo', `Completo: ${nom} (${fmt(f.cant)}/${fmt(f.meta)})`)
      : prepFeedback('ok', `OK: ${nom} ${f.meta ? `(${fmt(f.cant)}/${fmt(f.meta)})` : ''}`);
  }
  PREP[suc] = await prepCargarSuc(suc);
  prepRenderLista();
}
function prepEscanear(codigo) {
  prepCola = prepCola.then(() => prepProcesarCodigo(codigo)).catch(e => prepFeedback('err', e.message)).then(() => { if (prepAbierto()) prepFoco(); });
}

async function prepDeshacer() {
  const suc = prepSucActual();
  const r = await prepPost('deshacer', { suc });
  r._ok ? prepFeedback('ok', 'Deshecho el último registro') : prepFeedback('err', r.error || 'Nada para deshacer');
  PREP[suc] = await prepCargarSuc(suc);
  prepRenderLista(); prepRenderTab();
}
async function prepEditar(plu, suc) {
  suc = suc || prepSucActual();
  const f = (PREP[suc] || {})[plu];
  const nom = (f && f.nombre) || prepNombre(plu) || plu;
  const v = await apdPedir(`Cantidad total preparada de "${nom}" para ${prepLabel(suc)}:`, f ? f.cant : 0, { titulo: 'Editar cantidad', tipo: 'number' });
  if (prepAbierto()) prepFoco();
  if (v === null) return;
  const cant = parseFloat(String(v).replace(',', '.'));
  if (!isFinite(cant) || cant < 0) return apdAvisar('Ingresá una cantidad válida (0 o mayor).', { titulo: 'Cantidad inválida' });
  const r = await prepPost('editar', { suc, plu, cant });
  if (!r._ok) return apdAvisar(r.error || 'No se pudo editar la cantidad.', { titulo: 'Error' });
  PREP[suc] = await prepCargarSuc(suc);
  prepRenderLista(); prepRenderTab();
}

// ── Buscador manual por nombre ──────────────────────────────────────────────
let prepSel = null, prepBuscarT = null;
function prepAbrirManual(codigo) {
  prepSel = null;
  document.getElementById('prep-m-q').value = '';
  document.getElementById('prep-m-res').innerHTML = '';
  document.getElementById('prep-m-sel').textContent = '';
  document.getElementById('prep-m-cod').textContent = codigo ? `Código leído sin coincidencia: ${codigo}` : '';
  document.getElementById('prep-m-cant').value = 1;
  document.getElementById('prep-m-ok').disabled = true;
  document.getElementById('prep-m-err').textContent = '';
  document.getElementById('prep-manual-modal').classList.add('open');
  document.getElementById('prep-m-q').focus();
}
function prepCerrarManual() {
  document.getElementById('prep-manual-modal').classList.remove('open');
  if (prepAbierto()) prepFoco();
}
async function prepBuscar() {
  const q = document.getElementById('prep-m-q').value.trim();
  const box = document.getElementById('prep-m-res');
  if (q.length < 2) { box.innerHTML = ''; return; }
  try {
    const r = await fetch('/api/distribucion/buscar?q=' + encodeURIComponent(q));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const rows = await r.json();
    box.innerHTML = rows.length
      ? rows.map(x => `<button class="prep-res" data-plu="${x.IdProducto}" data-n="${escHtml(x.NombreProducto)}"><span class="plu">${x.IdProducto}</span> ${escHtml(x.NombreProducto)}</button>`).join('')
      : '<div class="prep-vacio">Sin resultados</div>';
  } catch (e) { box.innerHTML = `<div class="prep-vacio" style="color:var(--error)">Error al buscar: ${escHtml(e.message)}</div>`; }
}
async function prepAgregarManual() {
  if (!prepSel) return;
  const cant = parseFloat(String(document.getElementById('prep-m-cant').value).replace(',', '.'));
  const err = document.getElementById('prep-m-err');
  if (!isFinite(cant) || cant <= 0) { err.textContent = 'Ingresá una cantidad mayor a 0.'; return; }
  const suc = prepSucActual();
  const pedido = prepFilasPendientes(suc).some(f => f.plu === prepSel.plu) || !!(PREP[suc] || {})[prepSel.plu];
  const r = await prepPost('agregar', { suc, plu: prepSel.plu, cant, extra: !pedido });
  if (!r._ok) { err.textContent = r.error || 'No se pudo agregar.'; return; }
  prepFeedback('ok', `Agregado: ${prepSel.nombre} (+${fmt(cant)})`);
  prepCerrarManual();
  PREP[suc] = await prepCargarSuc(suc);
  prepRenderLista();
}

// ── Tab "Preparados" ────────────────────────────────────────────────────────
const PREP_ESTADO_TXT = { parcial: 'Parcial', completo: 'Completo', cotizado: 'Cotizado' };
async function prepRenderTab() {
  const selS = document.getElementById('prepT-suc');
  if (!selS.options.length) {
    selS.innerHTML = '<option value="">Todas las sucursales</option>' + PREP_SUCS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
  }
  const body = document.getElementById('prepT-body');
  const st = document.getElementById('prepT-state');
  st.style.display = ''; st.className = 'state'; st.innerHTML = '<div class="spinner"></div><div>Cargando preparados…</div>';
  await prepCargarTodas();
  const sf = selS.value, ef = document.getElementById('prepT-estado').value, q = document.getElementById('prepT-q').value.trim().toLowerCase();
  const filas = [];
  for (const [suc] of PREP_SUCS) {
    if (sf && sf !== suc) continue;
    for (const f of Object.values(PREP[suc] || {})) {
      const nom = f.nombre || prepNombre(f.plu);
      if (ef && f.estado !== ef) continue;
      if (q && !(String(f.plu).includes(q) || nom.toLowerCase().includes(q))) continue;
      filas.push({ ...f, suc, nom });
    }
  }
  filas.sort((a, b) => prepLabel(a.suc).localeCompare(prepLabel(b.suc)) || a.nom.localeCompare(b.nom));
  document.getElementById('prepT-deshacer').disabled = !sf;
  document.getElementById('prepT-deshacer').title = sf ? `Anula el último registro tuyo en ${prepLabel(sf)}` : 'Elegí una sucursal para deshacer su último registro';
  st.style.display = filas.length ? 'none' : 'flex';
  if (!filas.length) { st.className = 'state'; st.textContent = 'No hay preparados con estos filtros.'; }
  body.innerHTML = filas.map(f => `<tr>
    <td class="l">${escHtml(prepLabel(f.suc))}</td>
    <td class="l plu">${f.plu}</td>
    <td class="l">${escHtml(f.nom)}${f.extra ? ' <span class="prep-extra">extra</span>' : ''}</td>
    <td>${fmt(f.cant)}${f.meta ? ' / ' + fmt(f.meta) : ''}</td>
    <td><span class="prep-badge${f.estado === 'completo' ? '' : ' parcial'}${f.estado === 'cotizado' ? ' cot' : ''}">${PREP_ESTADO_TXT[f.estado] || escHtml(f.estado)}</span></td>
    <td>${f.estado === 'cotizado' ? '' : `<button onclick="prepEditar(${f.plu},'${f.suc}')">Editar</button>`}</td>
  </tr>`).join('');
}

// ── Eventos ─────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  const $ = (id) => document.getElementById(id);
  $('btn-prep').onclick = prepAbrirModo;
  $('prep-cerrar').onclick = prepCerrarModo;
  $('prep-suc').onchange = () => { localStorage.setItem(PREP_SUC_LS, prepSucActual()); prepRenderLista(); prepFoco(); };
  $('prep-deshacer').onclick = async () => { await prepDeshacer(); prepFoco(); };
  $('prep-manual').onclick = () => prepAbrirManual('');
  $('prep-input').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const c = e.target.value.trim(); e.target.value = '';
    if (c) prepEscanear(c);
  });
  // Foco permanente: si el foco se pierde hacia la nada (no a un control ni a un diálogo), vuelve al input.
  $('prep-input').addEventListener('blur', () => setTimeout(() => {
    if (!prepAbierto() || document.querySelector('dialog[open]') || $('prep-manual-modal').classList.contains('open')) return;
    if (!document.activeElement || document.activeElement === document.body) prepFoco();
  }, 60));
  $('prep-modo').addEventListener('click', (e) => { if (!e.target.closest('button,select,input,label')) prepFoco(); });
  $('prep-modo').addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]') && !$('prep-manual-modal').classList.contains('open')) prepCerrarModo(); });
  $('prep-m-q').addEventListener('input', () => { clearTimeout(prepBuscarT); prepBuscarT = setTimeout(prepBuscar, 250); });
  $('prep-m-res').addEventListener('click', (e) => {
    const b = e.target.closest('.prep-res'); if (!b) return;
    prepSel = { plu: Number(b.dataset.plu), nombre: b.dataset.n };
    $('prep-m-sel').textContent = `Seleccionado: ${prepSel.plu} · ${prepSel.nombre}`;
    $('prep-m-ok').disabled = false; $('prep-m-cant').focus(); $('prep-m-cant').select();
  });
  $('prep-m-ok').onclick = prepAgregarManual;
  $('prep-m-cant').addEventListener('keydown', (e) => { if (e.key === 'Enter') prepAgregarManual(); });
  $('prep-m-cancel').onclick = prepCerrarManual;
  $('prep-manual-modal').addEventListener('keydown', (e) => { if (e.key === 'Escape') prepCerrarManual(); });
  ['prepT-suc', 'prepT-estado'].forEach(id => $(id).onchange = prepRenderTab);
  $('prepT-q').oninput = prepRenderTab;
  $('prepT-abrir').onclick = prepAbrirModo;
  $('prepT-deshacer').onclick = async () => {
    const suc = $('prepT-suc').value; if (!suc) return;
    const r = await prepPost('deshacer', { suc });
    if (!r._ok) await apdAvisar(r.error || 'No hay nada para deshacer en esta sucursal.', { titulo: 'Deshacer' });
    prepRenderTab();
  };
  $('soloPrep').onchange = () => prepRefrescarListas();
  $('soloCot').onchange = () => prepRefrescarListas();
});
