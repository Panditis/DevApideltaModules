// ── Precios · Producción › Envasado: árbol familia › variedad y acciones por nodo ───────────────────────────────
// Izquierda del editor de Envasado (precios_prod_envasado.js). Buscador, ⚠ (variedad sin códigos), menú ⋯ por nodo (alta,
// renombrar, costo/kg, eliminar) y panel de la familia elegida. Los errores del server (granel inexistente o que ya es
// PLU de venta, nombre repetido, SIGA caído 503) salen en un aviso con el texto del back; nada se escribe si falla.

// ── Puros ───────────────────────────────────────────────────────────────────────
// La familia vacía ('' = variedades sin familia) viaja como "~" en la URL (reservado por el back).
const PRE_FAMILIA_VACIA = '~';
const preUrlFamilia = (familia, resto = '') => `${API_PROD}/envasado/familias/${familia === '' ? PRE_FAMILIA_VACIA : encodeURIComponent(familia)}${resto}`;
// Ítems del menú ⋯ de cada nodo. El costo/kg no aplica al grupo "Sin familia".
function preItemsMenu(tipo, familia = '') {
  if (tipo === 'var') return [['borrarVar', 'Eliminar variedad', true]];
  return [['nueva', 'Nueva variedad', false], ['renombrar', 'Renombrar familia', false], ...(familia === '' ? [] : [['costo', 'Costo por kg de la familia', false]]), ['borrar', 'Eliminar familia', true]];
}

// ── Árbol ───────────────────────────────────────────────────────────────────────
const PRE_CARET = '<svg class="caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
const PRE_PUNTOS = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
const preMarca = motivo => (motivo ? `<span class="prr-warn" title="${esc(motivo)}">${prrIcono('warn')}<span class="sr-only">${esc(motivo)}</span></span>` : '');
const preBotonMenu = (tipo, datos, etiqueta) => `<button type="button" class="prr-mn" data-mn="${tipo}" ${datos} aria-haspopup="menu" aria-label="${esc(etiqueta)}" title="Acciones">${PRE_PUNTOS}</button>`;

function htmlNodoFamilia(f, abierta, sel) {
  const t = preTotales(f), nombre = preNombreFamilia(f.familia);
  const vars = abierta ? `<div role="group">${f.variedades.map(v => `<div class="prr-fam"><button type="button" role="treeitem" class="prr-nodo prr-var" data-id="${esc(v.id)}" aria-current="${v.id === prr.id}">
      ${esc(v.nombre)}${htmlPuntoFalta(preMotivosVariedad(v, v.id === prr.id ? prr.det : null))}<span class="n" title="Códigos">${v.plus || 0}</span></button>
      ${preBotonMenu('var', `data-id="${esc(v.id)}"`, `Acciones de la variedad ${v.nombre}`)}</div>`).join('')}</div>` : '';
  return `<div role="none"><div class="prr-fam"><button type="button" role="treeitem" class="prr-nodo" data-fam="${esc(f.familia)}" aria-expanded="${abierta}" aria-current="${sel && !prr.id}">
    ${PRE_CARET}<span class="${abierta ? 'font-bold' : ''}">${esc(nombre)}</span>${preMarca(preMotivoFamilia(f))}<span class="n" title="Variedades">${t.variedades}</span></button>
    ${preBotonMenu('fam', `data-fam="${esc(f.familia)}"`, `Acciones de la familia ${nombre}`)}</div>${vars}</div>`;
}
function prePintarLista() {
  const cont = $prr('prrLista');
  if (!cont) return;
  const foco = document.activeElement && cont.contains(document.activeElement) ? document.activeElement.dataset : null;
  let cuerpo;
  if (pre.errorArbol && !pre.arbol) cuerpo = `<div class="prr-vacio"><p class="text-crit mb-2">No se pudo cargar: ${esc(pre.errorArbol)}</p><button type="button" class="${btnCls}" id="preArbolReint">Reintentar</button></div>`;
  else if (!pre.arbol) cuerpo = '<div class="prr-vacio"><span class="spin"></span> Cargando…</div>';
  else {
    const buscando = !!pre.q.trim(), fams = preFiltrarArbol(pre.arbol, pre.q, normTxt);
    cuerpo = !pre.arbol.length ? '<div class="prr-vacio">Todavía no hay familias de Envasado. Creá la primera con “+ Familia”.</div>'
      : !fams.length ? '<div class="prr-vacio">Nada coincide con la búsqueda.</div>'
      : `<div role="tree" aria-label="Familias de Envasado">${fams.map(f => htmlNodoFamilia(f, buscando || pre.abiertas.has(preClave(f.familia)), pre.fam === preClave(f.familia))).join('')}</div>`;
  }
  if (!cont.querySelector('#preBuscar')) {
    cont.innerHTML = `<div class="prr-lista-cab"><input id="preBuscar" type="search" class="prr-in" style="height:30px" placeholder="Buscar familia o variedad…" aria-label="Buscar familia o variedad" value="${esc(pre.q)}" autocomplete="off">
      <button type="button" class="${btnPrim} whitespace-nowrap" id="preNuevaFam">+ Familia</button></div><div id="preArbol"></div>`;
    $prr('preBuscar').addEventListener('input', e => { pre.q = e.target.value; prePintarLista(); });
    $prr('preNuevaFam').onclick = preNuevaFamilia;
    $prr('preArbol').addEventListener('click', e => {
      const mn = e.target.closest('.prr-mn');
      if (mn) { preAbrirMenu(mn); return; }
      const b = e.target.closest('.prr-nodo');
      if (!b) return;
      if (b.dataset.id) preElegirVariedad(b.dataset.id); else preElegirFamilia(preClave(b.dataset.fam));
    });
    $prr('preArbol').addEventListener('keydown', teclasArbolEnv);
  }
  $prr('preArbol').innerHTML = cuerpo;
  const re = $prr('preArbolReint');
  if (re) re.onclick = async () => { await preCargarArbol(); };
  if (foco && (foco.id || foco.fam != null)) { // repintar no pierde la posición del teclado
    const sel = foco.id ? `[data-id="${CSS.escape(foco.id)}"]` : `[data-fam="${CSS.escape(foco.fam)}"]`;
    const b = $prr('preArbol').querySelector((foco.mn ? '.prr-mn' : '.prr-nodo') + sel);
    if (b) b.focus();
  }
}
function teclasArbolEnv(e) {
  const nodos = [...$prr('preArbol').querySelectorAll('.prr-nodo')], i = nodos.indexOf(document.activeElement);
  if (i < 0) return;
  const destino = { ArrowDown: nodos[i + 1], ArrowUp: nodos[i - 1], Home: nodos[0], End: nodos[nodos.length - 1] }[e.key];
  if (destino) { e.preventDefault(); destino.focus(); }
  if (e.key === 'Escape') { e.preventDefault(); $prr('preBuscar').focus(); }
}

// ── Menú ⋯ del nodo ─────────────────────────────────────────────────────────────
function preCerrarMenu(devolverFoco = false) {
  const m = document.getElementById('preMenu');
  if (!m) return;
  const origen = m._origen;
  m.remove();
  document.removeEventListener('mousedown', preClicFuera, true);
  if (devolverFoco && origen && document.contains(origen)) origen.focus();
}
function preClicFuera(e) { const m = document.getElementById('preMenu'); if (m && !m.contains(e.target)) preCerrarMenu(); }
function preAbrirMenu(btn) {
  const abierto = document.getElementById('preMenu') && document.getElementById('preMenu')._origen === btn;
  preCerrarMenu();
  if (abierto) return;
  const tipo = btn.dataset.mn, familia = btn.dataset.fam, id = btn.dataset.id;
  const items = preItemsMenu(tipo, familia);
  document.body.insertAdjacentHTML('beforeend', `<div id="preMenu" class="prr-menu" role="menu" aria-label="Acciones">${items.map(([k, txt, peligro]) =>
    `<button type="button" role="menuitem" data-k="${k}"${peligro ? ' class="peligro"' : ''}>${txt}</button>`).join('')}</div>`);
  const m = document.getElementById('preMenu'), r = btn.getBoundingClientRect();
  m._origen = btn;
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 220)) + 'px';
  m.style.top = (r.bottom + 4) + 'px';
  const botones = [...m.querySelectorAll('button')];
  botones[0].focus();
  m.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    preCerrarMenu(true);
    preEjecutar(b.dataset.k, familia, id);
  });
  m.addEventListener('keydown', e => {
    const i = botones.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); preCerrarMenu(true); }
    else if (e.key === 'Tab') preCerrarMenu();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); botones[(i + (e.key === 'ArrowDown' ? 1 : -1) + botones.length) % botones.length].focus(); }
  });
  document.addEventListener('mousedown', preClicFuera, true);
}
function preEjecutar(k, familia, id) {
  if (k === 'nueva') preNuevaVariedad(familia);
  else if (k === 'renombrar') preRenombrarFamilia(familia);
  else if (k === 'costo') preEditarCostoFamilia(familia);
  else if (k === 'borrar') preBorrarFamilia(familia);
  else if (k === 'borrarVar') preBorrarVariedad(id);
}

// ── Acciones ────────────────────────────────────────────────────────────────────
const CAMPO_GRANEL = { name: 'granelPlu', label: 'PLU del granel en SIGA (ej. 7067)', required: true };
async function preAvisarError(r, tit = 'No se pudo completar') {
  await avisar(r.datos.error || tit);
}
async function preCrearVariedad(body) {
  const r = await prrPedir('POST', API_PROD + '/envasado/variedades', body);
  if (!r.ok) { await preAvisarError(r, 'No se pudo crear la variedad'); return; }
  pre.abiertas.add(preClave(body.familia));
  await preCargarArbol();
  await preElegirVariedad(r.datos.id, { sub: 'codigos' }); // la variedad nace sin PLUs: se cargan en Códigos
  avisoExito('Variedad creada');
}
async function preNuevaFamilia() {
  const v = await pedirCampos('Nueva familia', [{ name: 'familia', label: 'Nombre de la familia (ej. Miel)', required: true },
    { name: 'nombre', label: 'Primera variedad (ej. Pradera)', required: true }, CAMPO_GRANEL], 'Crear');
  if (v) await preCrearVariedad({ familia: v.familia, nombre: v.nombre, granelPlu: v.granelPlu });
}
async function preNuevaVariedad(familia) {
  const v = await pedirCampos(`Nueva variedad de ${preNombreFamilia(familia)}`, [{ name: 'nombre', label: 'Nombre de la variedad (ej. Pradera)', required: true }, CAMPO_GRANEL], 'Crear');
  if (v) await preCrearVariedad({ familia, nombre: v.nombre, granelPlu: v.granelPlu });
}
async function preRenombrarFamilia(familia) {
  if (!(await preDescartarSiSucio())) return;
  const v = await pedirCampos(`Renombrar ${preNombreFamilia(familia)}`, [{ name: 'nombre', label: 'Nuevo nombre de la familia', value: familia, required: true }], 'Renombrar');
  if (!v || preClave(v.nombre) === preClave(familia)) return;
  const r = await prrPedir('PUT', preUrlFamilia(familia), { nombre: v.nombre });
  if (!r.ok) { await preAvisarError(r, 'No se pudo renombrar la familia'); return; }
  pre.abiertas.delete(preClave(familia)); pre.abiertas.add(preClave(r.datos.familia));
  if (pre.fam === preClave(familia)) pre.fam = preClave(r.datos.familia);
  prr.eds = {}; prr.grids = {}; // el renombrado sella `actualizado` de todas sus variedades: se re-leen
  await preRecargar();
  avisoExito('Familia renombrada');
}
async function preEditarCostoFamilia(familia) {
  const f = preFamiliaDe(pre.arbol, familia);
  const v = await pedirCampos(`Costo por kg de ${preNombreFamilia(familia)}`, [{ name: 'costo', label: '$ por kg de materia prima (vacío = cada código usa el costo de su granel)', type: 'number', value: f && f.costoKg != null ? f.costoKg : '' }], 'Guardar');
  if (v) await preGuardarCostoFamilia(familia, v.costo);
}
async function preGuardarCostoFamilia(familia, txt) {
  const p = preParseCostoFamilia(txt);
  if (p.error) { await avisar(p.error); return false; }
  const r = await prrPedir('PUT', `${API_PROD}/familias/${encodeURIComponent(familia)}/costo`, { costoKg: p.costoKg });
  if (!r.ok) { await preAvisarError(r, 'No se pudo guardar el costo'); return false; }
  await preRecargar();
  avisoExito('Costo por kg guardado');
  return true;
}
async function preBorrarFamilia(familia) {
  const f = preFamiliaDe(pre.arbol, familia);
  if (!f || !(await confirmar(preTextoBorrado('familia', preNombreFamilia(familia), preTotales(f)), { textoOk: 'Eliminar' }))) return;
  if (f.variedades.some(v => v.id === prr.id) && !(await preDescartarSiSucio())) return;
  const r = await prrPedir('DELETE', preUrlFamilia(familia));
  if (!r.ok) { await preAvisarError(r, 'No se pudo eliminar la familia'); return; }
  if ((r.datos.borrados || []).includes(prr.id)) { prr.id = null; prr.det = null; prr.eds = {}; prr.grids = {}; }
  if (pre.fam === preClave(familia)) pre.fam = null;
  await preRecargar();
  avisoExito('Familia eliminada');
}
async function preBorrarVariedad(id) {
  const ubic = preVariedadDe(pre.arbol, id);
  if (!ubic || !(await confirmar(preTextoBorrado('variedad', ubic.variedad.nombre, { plus: ubic.variedad.plus || 0 }), { textoOk: 'Eliminar' }))) return;
  if (id === prr.id && !(await preDescartarSiSucio())) return;
  const r = await prrPedir('DELETE', urlProd(id));
  if (!r.ok) { await preAvisarError(r, 'No se pudo eliminar la variedad'); return; }
  if (id === prr.id) { prr.id = null; prr.det = null; prr.eds = {}; prr.grids = {}; }
  await preRecargar();
  avisoExito('Variedad eliminada');
}

// ── Panel de la familia elegida ─────────────────────────────────────────────────
function htmlFamiliaEnv(f, conCab = true) {
  const t = preTotales(f), nombre = preNombreFamilia(f.familia);
  const costo = f.familia === '' ? '' : `<label>Costo por kg de la familia ($)<input class="prr-in num" style="width:10rem" id="preCostoFam" inputmode="decimal" value="${esc(f.costoKg != null ? prrTxt(f.costoKg) : '')}" placeholder="usa el granel"></label>
      <button type="button" class="${btnPrim}" id="preCostoFamOk">Guardar costo</button>`;
  const filas = f.variedades.map(v => `<tr><td><button type="button" class="prr-lk" data-abrir="${esc(v.id)}">${esc(v.nombre)}</button></td><td class="tabular-nums">${esc(v.granelPlu)}</td>
      <td class="num">${v.plus || 0}</td><td>${preMarca(preMotivoVariedad(v))}</td></tr>`).join('');
  return `${conCab ? `<div class="prr-der-cab"><h2>${esc(nombre)}</h2><span class="text-sm text-gris">${t.variedades} variedad${t.variedades === 1 ? '' : 'es'} · ${t.plus} código${t.plus === 1 ? '' : 's'}</span></div>` : ''}
    <div class="prr-caja" data-familia="${esc(f.familia)}">
      <div class="prr-campos">${costo}<span class="text-sm text-gris" style="max-width:26rem">${f.familia === '' ? 'Estas variedades no tienen familia: renombrá el grupo para asignarles una.' : 'Un solo $/kg de materia prima para el granel de todas las variedades. Vacío: cada código usa el costo de su granel.'}</span></div>
      <div class="prr-barra"><button type="button" class="${btnCls}" id="preFamNueva">+ Variedad</button><button type="button" class="${btnCls}" id="preFamRen">Renombrar</button>
        <button type="button" class="prr-lk peligro ml-auto" id="preFamDel">Eliminar familia</button></div>
      <table class="prr-t"><caption class="sr-only">Variedades de ${esc(nombre)}</caption>
        <thead><tr><th>Variedad</th><th>PLU granel</th><th class="num">Códigos</th><th><span class="sr-only">Estado</span></th></tr></thead>
        <tbody>${filas || '<tr><td colspan="4" class="prr-vacio">Sin variedades.</td></tr>'}</tbody></table></div>`;
}
function conectarFamiliaEnv() {
  const raiz = document.querySelector('[data-familia]');
  if (!raiz) return;
  const familia = raiz.dataset.familia;
  $prr('preFamNueva').onclick = () => preNuevaVariedad(familia);
  $prr('preFamRen').onclick = () => preRenombrarFamilia(familia);
  $prr('preFamDel').onclick = () => preBorrarFamilia(familia);
  const ok = $prr('preCostoFamOk');
  if (ok) {
    const guardar = () => preGuardarCostoFamilia(familia, $prr('preCostoFam').value);
    ok.onclick = guardar;
    $prr('preCostoFam').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); guardar(); } };
  }
  raiz.addEventListener('click', e => { const b = e.target.closest('[data-abrir]'); if (b) preElegirVariedad(b.dataset.abrir); });
}

if (typeof module === 'object' && module.exports) module.exports = { preUrlFamilia, preItemsMenu };
