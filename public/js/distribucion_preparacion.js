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

let PREP_VENC = {};   // PREP_VENC[suc] = [{ plu, nombre, cant, ultimo }] liberados sin facturar (última semana)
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
    const j = await r.json();
    PREP_VENC[suc] = Array.isArray(j.vencidos) ? j.vencidos : [];
    return prepNormalizar(j);
  } catch (e) { return PREP[suc] || {}; }   // si falla, conserva lo último conocido
}
async function prepCargarTodas() {
  const res = await Promise.all(PREP_SUCS.map(([k]) => prepCargarSuc(k)));
  PREP = Object.fromEntries(PREP_SUCS.map(([k], i) => [k, res[i]]));
  const pill = document.getElementById('pillPrep');
  if (pill) pill.textContent = Object.values(PREP).reduce((s, m) => s + Object.values(m).filter(f => f.estado !== 'cotizado').length, 0);
  prepRenderLista();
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
// Exceso: preparado supera en más de PREP_TOPE_EXCESO lo pedido para esa sucursal (extras sin meta no cuentan).
const PREP_TOPE_EXCESO = 0.2;
const prepExcede = (f) => !!f && f.meta > 0 && f.cant > f.meta * (1 + PREP_TOPE_EXCESO);
const prepClase = (f) => prepExcede(f) ? ' exceso' : f.estado === 'parcial' ? ' parcial' : '';
function prepTxt(f) { return (f.estado === 'parcial' || prepExcede(f)) && f.meta ? `Prep ${fmt(f.cant)}/${fmt(f.meta)}` : 'Prep'; }
// Modal de alerta si el último registro dejó el PLU por encima del tope. Llamar con PREP[suc] ya recargado.
async function prepAvisarExceso(suc, plu) {
  const f = (PREP[suc] || {})[Number(plu)];
  if (!prepExcede(f)) return;
  const nom = f.nombre || prepNombre(f.plu) || f.plu;
  const pct = Math.round((f.cant / f.meta - 1) * 100);
  prepFeedback('exceso', `⚠ DE MÁS: ${nom} — preparado ${fmt(f.cant)} / pedido ${fmt(f.meta)} (+${pct}%)`);
  await prepModalExceso(suc, nom, f, pct);
}
// Modal propio (no apdAvisar): tiene que cortar el ritmo del escaneo, así que es grande, rojo y suena.
function prepModalExceso(suc, nom, f, pct) {
  const d = document.createElement('dialog');
  d.className = 'prep-exc-dlg';
  d.innerHTML = `<div class="prep-exc-head"><span class="prep-exc-ico" aria-hidden="true">⚠</span>SE ESTÁ MANDANDO DE MÁS</div>
    <div class="prep-exc-body">
      <div class="prep-exc-suc">${escHtml(prepLabel(suc))}</div>
      <div class="prep-exc-prod">${escHtml(String(nom))}</div>
      <div class="prep-exc-nums">
        <div><span>Pedido</span><b>${fmt(f.meta)}</b></div>
        <div class="mal"><span>Preparado</span><b>${fmt(f.cant)}</b></div>
        <div class="mal"><span>Exceso</span><b>+${pct}%</b></div>
      </div>
      <p>Supera el tope de +${PREP_TOPE_EXCESO * 100}% sobre lo pedido. Revisá la cantidad o usá “Deshacer último”.</p>
    </div>
    <div class="prep-exc-foot"><button type="button">Entendido</button></div>`;
  document.body.appendChild(d);
  prepBeep([[880, 220, 'square'], [440, 220, 'square'], [880, 220, 'square'], [440, 320, 'square']]);
  const btn = d.querySelector('button');
  // ponytail: 1 s bloqueado para que el Enter de una lectura en curso del lector no lo cierre sin leerlo.
  let bloqueado = true;
  btn.disabled = true;
  setTimeout(() => { bloqueado = false; btn.disabled = false; btn.focus(); }, 1000);
  return new Promise(resolve => {
    btn.onclick = () => d.close();
    d.addEventListener('cancel', (e) => { if (bloqueado) e.preventDefault(); });
    d.addEventListener('close', () => { d.remove(); resolve(); });
    d.showModal();
  });
}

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
  exceso: [],   // suena el modal de exceso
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
  prepRenderLista();   // lo ya conocido al instante; se repinta al terminar la carga
  await Promise.all([prepCargarTodas(), ...faltan]);
  prepRenderLista();   // nombres de datos/datosP pueden llegar después de PREP
}
async function prepRecargar(suc) {
  PREP[suc] = await prepCargarSuc(suc);
  prepRenderLista();
}
// Lista del modo preparación: lo preparado vigente de la sucursal elegida. Los cotizados no van: en las
// listas ya figuran como Fact y se limpian con el REC-SUC. Excesos arriba.
function prepRenderLista() {
  const box = document.getElementById('prep-lista');
  if (!box || !prepAbierto()) return;
  const suc = prepSucActual();
  const filas = Object.values(PREP[suc] || {}).filter(f => f.estado !== 'cotizado')
    .map(f => ({ ...f, nom: f.nombre || prepNombre(f.plu) || String(f.plu) }))
    .sort((a, b) => prepExcede(b) - prepExcede(a) || a.nom.localeCompare(b.nom));
  document.getElementById('prep-lista-tit').textContent = `En preparación · ${prepLabel(suc)} (${filas.length})`;
  box.innerHTML = filas.length ? `<table class="prep-lista-t"><tbody>${filas.map(f => `<tr${prepExcede(f) ? ' class="prep-exceso"' : ''}>
      <td class="plu">${f.plu}</td>
      <td class="l">${escHtml(f.nom)}${f.extra ? ' <span class="prep-extra">extra</span>' : ''}</td>
      <td class="r">${fmt(f.cant)}${f.meta ? ' / ' + fmt(f.meta) : ''}</td>
      <td><span class="prep-badge${prepClase(f)}">${prepExcede(f) ? 'De más' : PREP_ESTADO_TXT[f.estado] || escHtml(f.estado)}</span></td>
      <td class="r"><button onclick="prepEditar(${f.plu},'${suc}')">Editar</button> <button onclick="prepEliminar(${f.plu},'${suc}')" title="Eliminar este registro" style="color:var(--error)">🗑</button></td>
    </tr>`).join('')}</tbody></table>`
    : '<div class="prep-vacio">Todavía no hay nada preparado para esta sucursal.</div>';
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
    if (typeof v === 'number' && v > 0) m.set(r.plu, { plu: r.plu, nombre: r.nombre, tipo, pedido: v });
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

async function prepProcesarCodigo(codigo) {
  const suc = prepSucActual();
  let r = await prepPost('escanear', { suc, codigo });
  if (r.pedirCantidad) {
    // PLU o código de barras: se pide la cantidad (la etiqueta de balanza ya trae el peso).
    const v = await apdPedir(`Cantidad de "${r.nombre || r.plu}" (PLU ${r.plu}) para ${prepLabel(suc)}:`, r.sugerida || 1, { titulo: 'Cantidad', tipo: 'number' });
    if (v === null) { prepFeedback('desc', 'Cancelado, no se registró'); return; }
    const cant = parseFloat(String(v).replace(',', '.'));
    if (!isFinite(cant) || cant <= 0) { prepFeedback('err', 'Cantidad inválida, no se registró'); return; }
    r = await prepPost('agregar', { suc, plu: r.plu, cant, extra: false });
  }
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
  await prepRecargar(suc);
  const pluReg = (r.fila && r.fila.plu) ?? r.plu;
  if (pluReg != null) await prepAvisarExceso(suc, pluReg);
}
function prepEscanear(codigo) {
  prepCola = prepCola.then(() => prepProcesarCodigo(codigo)).catch(e => prepFeedback('err', e.message)).then(() => { if (prepAbierto()) prepFoco(); });
}

async function prepDeshacer() {
  const suc = prepSucActual();
  const r = await prepPost('deshacer', { suc });
  r._ok ? prepFeedback('ok', 'Deshecho el último registro') : prepFeedback('err', r.error || 'Nada para deshacer');
  await prepRecargar(suc);
  prepRenderTab();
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
  await prepRecargar(suc);
  await prepAvisarExceso(suc, plu);
  prepRenderTab();
}

// Eliminar = editar a 0: queda un evento 'ajuste' auditado y la fila sale de la lista (totales omite cant ≤ 0).
async function prepEliminar(plu, suc) {
  const f = (PREP[suc] || {})[plu];
  const nom = (f && f.nombre) || prepNombre(plu) || plu;
  const ok = await apdConfirmar(`¿Eliminar el preparado de "${nom}" (${fmt(f ? f.cant : 0)}) para ${prepLabel(suc)}?`,
    { titulo: 'Eliminar registro', aceptar: 'Eliminar', peligro: true });
  if (!ok) return;
  const r = await prepPost('editar', { suc, plu, cant: 0 });
  if (!r._ok) return apdAvisar(r.error || 'No se pudo eliminar el registro.', { titulo: 'Error' });
  await prepRecargar(suc);
  prepRenderTab();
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
  const plu = prepSel.plu;
  prepCerrarManual();
  await prepRecargar(suc);
  await prepAvisarExceso(suc, plu);
  if (prepAbierto()) prepFoco();
}

// ── Tab "Preparados" ────────────────────────────────────────────────────────
const PREP_ESTADO_TXT = { parcial: 'Parcial', completo: 'Completo', cotizado: 'Cotizado', vencido: 'Vencido' };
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
    // Vencidos: preparados sin facturar liberados (hubo facturación + recepción y este producto quedó afuera).
    for (const v of PREP_VENC[suc] || []) {
      const nom = v.nombre || prepNombre(v.plu);
      if (ef && ef !== 'vencido') continue;
      if (q && !(String(v.plu).includes(q) || nom.toLowerCase().includes(q))) continue;
      filas.push({ plu: v.plu, cant: v.cant, meta: null, estado: 'vencido', ultimo: v.ultimo, suc, nom });
    }
  }
  filas.sort((a, b) => prepLabel(a.suc).localeCompare(prepLabel(b.suc)) || a.nom.localeCompare(b.nom));
  document.getElementById('prepT-deshacer').disabled = !sf;
  document.getElementById('prepT-deshacer').title = sf ? `Anula el último registro tuyo en ${prepLabel(sf)}` : 'Elegí una sucursal para deshacer su último registro';
  st.style.display = filas.length ? 'none' : 'flex';
  if (!filas.length) { st.className = 'state'; st.textContent = 'No hay preparados con estos filtros.'; }
  body.innerHTML = filas.map(f => `<tr${prepExcede(f) ? ' class="prep-exceso" title="Se está mandando más del 20% sobre lo pedido"' : ''}>
    <td class="l">${escHtml(prepLabel(f.suc))}</td>
    <td class="l plu">${f.plu}</td>
    <td class="l">${escHtml(f.nom)}${f.extra ? ' <span class="prep-extra">extra</span>' : ''}</td>
    <td>${fmt(f.cant)}${f.meta ? ' / ' + fmt(f.meta) : ''}</td>
    <td><span class="prep-badge${prepExcede(f) ? ' exceso' : f.estado === 'completo' ? '' : ' parcial'}${f.estado === 'cotizado' ? ' cot' : ''}${f.estado === 'vencido' ? ' venc' : ''}"${f.estado === 'vencido' ? ` title="Liberado: se facturó y recibió un envío sin este producto. Último escaneo ${escHtml(String(f.ultimo || '').replace('T', ' ').slice(0, 16))}"` : ''}>${PREP_ESTADO_TXT[f.estado] || escHtml(f.estado)}</span></td>
    <td>${f.estado === 'cotizado' || f.estado === 'vencido' ? '' : `<button onclick="prepEditar(${f.plu},'${f.suc}')">Editar</button> <button onclick="prepEliminar(${f.plu},'${f.suc}')" title="Eliminar este registro" style="color:var(--error)">🗑 Eliminar</button>`}</td>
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
});
