// ── Precios · Producción › Envasado Apidelta en el mismo editor (rediseño 2026-11-20, F2): shell ──────────────────
// Script clásico, después de precios_prod_recetas.js (reusa su estado `prr`, estilos, prrPedir, prrIcono y la grilla de
// Códigos de precios_prod_codigos_grilla.js). Árbol familia › variedad en precios_prod_env_arbol.js; pestaña Granel y
// panel de familia en precios_prod_granel.js. Acá: estado, ruteo, encabezado y sub-pestañas ARIA Granel | Códigos (N).
// `prr.clase === 'envasado'` hace que prrPintarPanel / prrRecargarProducto / prrMarcarSucio de F1 deleguen en este archivo.
// Contrato (back F2, todo bajo /api/precios/produccion; error de input = 200 {error}; 409 = {error, actualizado}; 503 = SIGA caído):
//   GET envasado/arbol → { familias:[{familia, costoKg|null, variedades:[{id, nombre, granelPlu, plus, actualizado}]}] }
//   POST envasado/variedades · GET/PUT productos/:id/granel · PUT/DELETE envasado/familias/:f · PUT familias/:f/costo ·
//   GET/PUT productos/:id/codigos (lote de la variedad, sin recetaId) · DELETE productos/:id · GET envasado/precarga/:plu
// Entrada: rutearProduccion() → montarEnvasadoProd() para #produccion/envasado (y el detalle de una variedad envasada).

const pre = { arbol: null, errorArbol: null, q: '', abiertas: new Set(), fam: null, famSub: 'general', abrirVariedad: null };
const PRE_TAB = 'env'; // clave de la grilla de códigos en prr.grids (una sola variedad abierta a la vez)
const preClave = s => String(s || '').trim().toLowerCase(); // misma comparación que el server (claveTexto)
const PRE_MSG_SIN_FAMILIA = 'Sin familia';
const preNombreFamilia = f => f || PRE_MSG_SIN_FAMILIA;

// ── Helpers puros (test/precios_prod_envasado_ui.test.js) ────────────────────────
// Familia ⚠: alguna variedad sin códigos. Variedad ⚠: sin códigos. Devuelve el motivo ('' = sin advertencia).
const preMotivoVariedad = v => (v && !v.plus ? 'Sin códigos cargados' : '');
// Motivos del punto ● de una variedad: sin códigos (árbol) y, si es la abierta, lo que dice su detalle (motivosFalta de precios_prod_recetas.js).
function preMotivosVariedad(v, det = null) {
  if (!v || !v.plus) return ['Sin códigos'];
  return det ? motivosFalta(codigosDeDetalle(det)) : [];
}
function preMotivoFamilia(f) {
  const sin = ((f && f.variedades) || []).filter(v => !v.plus).length;
  return sin ? `${sin} variedad${sin === 1 ? '' : 'es'} sin códigos` : '';
}
// Buscador: una familia que coincide muestra todas sus variedades; si no, sólo las variedades que coinciden (por nombre o PLU granel).
function preFiltrarArbol(familias, q, norm = s => String(s || '').toLowerCase()) {
  const t = norm(q).trim();
  if (!t) return familias || [];
  return (familias || []).map(f => {
    if (norm(preNombreFamilia(f.familia)).includes(t)) return f;
    const variedades = f.variedades.filter(v => norm(v.nombre).includes(t) || norm(v.granelPlu).includes(t));
    return variedades.length ? { ...f, variedades } : null;
  }).filter(Boolean);
}
const preTotales = f => ({ variedades: f.variedades.length, plus: f.variedades.reduce((s, v) => s + (v.plus || 0), 0) });
const preFamiliaDe = (arbol, familia) => (arbol || []).find(f => preClave(f.familia) === preClave(familia)) || null;
const preVariedadDe = (arbol, id) => {
  for (const f of arbol || []) { const v = f.variedades.find(x => x.id === id); if (v) return { familia: f, variedad: v }; }
  return null;
};
// Texto del confirmar de baja: dice cuánto se pierde.
function preTextoBorrado(tipo, nombre, t) {
  const plus = `${t.plus} código${t.plus === 1 ? '' : 's'} (PLU)`;
  if (tipo === 'familia') return `¿Eliminar la familia “${nombre}”? Se pierden sus ${t.variedades} variedad${t.variedades === 1 ? '' : 'es'} y ${plus}, y su costo por kg. No se puede deshacer.`;
  return `¿Eliminar la variedad “${nombre}”? Se pierden ${plus}. No se puede deshacer.`;
}
// Costo/kg de la familia desde el campo ("" = borrar → null; coma decimal; negativo o texto = error).
function preParseCostoFamilia(txt) {
  const t = String(txt ?? '').trim();
  if (t === '') return { costoKg: null };
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? { costoKg: n } : { error: 'El costo por kg tiene que ser un número desde 0 (o vacío)' };
}

// ── Estilos propios del árbol de Envasado (hex fijos, como CSS_PRR) ─────────────────
const CSS_PRE = `
.prr-fam{display:flex;align-items:center}
.prr-fam .prr-nodo{flex:1;min-width:0}
.prr-nodo .caret{flex:none;transition:transform 120ms ease}
.prr-nodo[aria-expanded="true"] .caret{transform:rotate(90deg)}
.prr-mn{flex:none;width:28px;height:28px;margin-right:4px;display:inline-grid;place-items:center;border-radius:6px;color:#5c5f52}
.prr-mn:hover{background:rgba(64,89,54,.12);color:#405936}
.prr-mn:focus-visible{outline:2px solid #405936;outline-offset:-2px}
.prr-menu{position:fixed;z-index:70;min-width:200px;padding:4px;background:#fff;border:1px solid rgba(26,28,24,.16);border-radius:10px;box-shadow:0 6.4px 14.4px rgba(26,28,24,.18),0 1.2px 3.6px rgba(26,28,24,.12)}
.prr-menu button{display:block;width:100%;text-align:left;padding:6px 10px;border-radius:6px;font-size:13px;color:#242423}
.prr-menu button:hover,.prr-menu button:focus-visible{background:rgba(64,89,54,.1);outline:none}
.prr-menu button.peligro{color:#a4262c}
.prr-fam-lista{width:100%}
@media (prefers-reduced-motion:reduce){.prr-nodo .caret{transition:none}}
`;
function preEstilos() {
  if ($prr('preEstilos')) return;
  document.head.insertAdjacentHTML('beforeend', `<style id="preEstilos">${CSS_PRE}</style>`);
}

// ── Montaje ─────────────────────────────────────────────────────────────────────
async function montarEnvasadoProd({ nuevo = false } = {}) {
  prrEstilos(); preEstilos();
  if (prr.clase !== 'envasado') { prr.id = null; prr.det = null; prr.eds = {}; prr.grids = {}; prr.tab = null; pre.fam = null; }
  prr.clase = 'envasado'; prr.tab = PRE_TAB;
  prr.sub = ['codigos', 'insumos'].includes(prrLeerSub()) ? prrLeerSub() : 'granel';
  panelProd().innerHTML = `<div class="prr"><nav class="prr-lista" aria-label="Familias y variedades de Envasado" id="prrLista"></nav>
    <section id="prrDer" aria-live="polite"></section></div>`;
  prePintarLista();
  prePintarDer();
  await preCargarArbol();
  const pendiente = pre.abrirVariedad; pre.abrirVariedad = null;
  if (pendiente && preVariedadDe(pre.arbol, pendiente)) await preElegirVariedad(pendiente);
  else if (prr.id && !preVariedadDe(pre.arbol, prr.id)) { prr.id = null; prr.det = null; prr.eds = {}; prr.grids = {}; }
  else if (prr.id && !prr.det) await preElegirVariedad(prr.id);
  prePintarLista();
  prePintarDer();
  if (nuevo) preNuevaFamilia(); // #produccion/envasado/nuevo
}
async function preCargarArbol() {
  pre.errorArbol = null;
  prePintarLista();
  const r = await prrPedir('GET', API_PROD + '/envasado/arbol');
  if (r.ok) pre.arbol = r.datos.familias || []; else pre.errorArbol = r.datos.error || 'No se pudo cargar el árbol';
  prePintarLista();
}
// Entrada desde el detalle de una variedad envasada (#produccion/<id>[/<plu>]): abre el editor con esa variedad.
function abrirEnvasadoVariedad(id, plu = null) {
  pre.abrirVariedad = id;
  if (plu) { prr.sub = 'codigos'; prrGuardarSub('codigos'); }
  history.replaceState(null, '', '#produccion/envasado');
  marcarToggleProduccion({ vista: 'envasado' });
  montarEnvasadoProd();
}

// ── Elegir variedad / familia ───────────────────────────────────────────────────
async function preDescartarSiSucio() {
  return !prrHaySucio() || confirmar('Hay cambios sin guardar en esta variedad. ¿Descartarlos y continuar?', { textoOk: 'Descartar' });
}
async function preElegirVariedad(id, { sub = null } = {}) {
  if (id !== prr.id) {
    if (!(await preDescartarSiSucio())) return;
    prr.id = id; prr.det = null; prr.eds = {}; prr.grids = {}; prr.errorDet = null;
  }
  if (sub) { prr.sub = sub; prrGuardarSub(sub); }
  const ubic = preVariedadDe(pre.arbol, id);
  if (ubic) { pre.fam = preClave(ubic.familia.familia); pre.abiertas.add(pre.fam); }
  prePintarLista();
  if (!prr.det) await preCargarDet();
  prePintarLista();
  prePintarDer();
}
async function preElegirFamilia(clave) {
  if (prr.id || prrHaySucio()) {
    if (!(await preDescartarSiSucio())) return;
    prr.id = null; prr.det = null; prr.eds = {}; prr.grids = {};
  }
  pre.fam = clave;
  if (pre.abiertas.has(clave)) pre.abiertas.delete(clave); else pre.abiertas.add(clave);
  prePintarLista();
  prePintarDer();
}
async function preCargarDet() {
  const id = prr.id;
  prr.cargandoDet = true; prr.errorDet = null;
  prePintarDer();
  const r = await prrPedir('GET', urlProd(id));
  if (id !== prr.id) return; // eligió otra variedad mientras cargaba
  if (!r.ok) { prr.errorDet = r.datos.error || 'No se pudo cargar la variedad'; prr.det = null; }
  else if (!r.datos.definicion || r.datos.definicion.tipo !== 'envasado') { prr.errorDet = 'Esta variedad no es de Envasado Apidelta.'; prr.det = null; }
  else prr.det = r.datos;
  prr.cargandoDet = false;
}
// Re-GET después de un guardado (costos y estados del server) + árbol; lo llama prrRecargarProducto de F1.
async function preRecargar() {
  await Promise.all([prr.id ? preCargarDet() : null, preCargarArbol()]);
  prePintarLista();
  prePintarDer();
  if (typeof refrescarAlertasProduccion === 'function') refrescarAlertasProduccion();
}

// ── Panel derecho ───────────────────────────────────────────────────────────────
// Familia elegida (sin variedad abierta): pestañas Familia | Insumos y MO. Sin familia elegida, la guía.
function prePintarFamilia(der) {
  const fam = pre.fam != null ? preFamiliaDe(pre.arbol, pre.fam) : null;
  if (!fam) { der.innerHTML = '<div class="prr-caja prr-vacio">Elegí una variedad de la lista para ver su granel y sus códigos, o una familia para editar su costo por kg y sus insumos.</div>'; return; }
  const sub = pre.famSub === 'insumos' ? 'insumos' : 'general';
  const tab = (k, txt) => `<button type="button" role="tab" class="cfg-tab" id="prrF-${k}" data-fsub="${k}" aria-selected="${k === sub}" tabindex="${k === sub ? 0 : -1}">${txt}</button>`;
  der.innerHTML = `<div class="prr-der-cab"><h2>${esc(preNombreFamilia(fam.familia))}</h2></div>
    <div class="prr-tabs prr-sub" role="tablist" aria-label="Familia o insumos de la familia" id="prrFSubs">${tab('general', 'Familia')}${tab('insumos', 'Insumos y MO')}</div>
    <div id="prrPanel" role="tabpanel" aria-labelledby="prrF-${sub}"></div>`;
  const ir = k => { pre.famSub = k; prePintarDer(); $prr('prrF-' + k).focus(); };
  const subs = $prr('prrFSubs');
  subs.addEventListener('click', e => { const b = e.target.closest('[role=tab]'); if (b) ir(b.dataset.fsub); });
  subs.addEventListener('keydown', e => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    ir(e.key === 'Home' ? 'general' : e.key === 'End' ? 'insumos' : (sub === 'general' ? 'insumos' : 'general'));
  });
  const panel = $prr('prrPanel');
  if (sub === 'general') { panel.innerHTML = htmlFamiliaEnv(fam, false); conectarFamiliaEnv(); } // precios_prod_env_arbol.js
  else { const ctx = piCtxActual(); panel.innerHTML = htmlInsumos(ctx); conectarInsumos(ctx); } // precios_prod_insumos.js
}

function prePintarDer() {
  const der = $prr('prrDer');
  if (!der) return;
  if (!prr.id) { prePintarFamilia(der); return; }
  if (prr.cargandoDet && !prr.det) { der.innerHTML = '<div class="prr-caja prr-vacio"><span class="spin"></span> Cargando variedad…</div>'; return; }
  if (prr.errorDet) { der.innerHTML = `<div class="prr-caja prr-vacio"><p class="text-crit mb-2">No se pudo cargar: ${esc(prr.errorDet)}</p><button type="button" class="${btnCls}" id="prrReintentar">Reintentar</button></div>`; $prr('prrReintentar').onclick = async () => { await preCargarDet(); prePintarDer(); }; return; }
  if (!prr.det) return;
  const ubic = preVariedadDe(pre.arbol, prr.id), d = prr.det.definicion;
  const costoFam = ubic ? ubic.familia.costoKg : null;
  der.innerHTML = `
    <div class="prr-der-cab"><h2>${esc(preNombreFamilia(d.familia))} › ${esc(d.nombre)}</h2>
      <span class="text-sm text-gris">Costo/kg familia: <b class="tabular-nums text-ink">${costoFam != null ? '$ ' + fmtMoney(costoFam) : 'usa el granel'}</b></span></div>
    ${htmlSubTabsEnv(ubic ? ubic.variedad.plus : 0)}
    <div id="prrPanel" role="tabpanel" aria-labelledby="prrS-${prr.sub}"></div>`;
  conectarSubTabsEnv();
  prePintarPanel();
}
function htmlSubTabsEnv(nPlus) {
  const g = prr.grids[PRE_TAB], n = g && g.filas ? g.filas.length : nPlus;
  const sub = (k, txt) => `<button type="button" role="tab" class="cfg-tab" id="prrS-${k}" data-sub="${k}" aria-selected="${k === prr.sub}" tabindex="${k === prr.sub ? 0 : -1}">${txt}</button>`;
  return `<div class="prr-tabs prr-sub" role="tablist" aria-label="Códigos, insumos o granel de la variedad" id="prrSubs">${sub('codigos', `Códigos (<span id="prrNCod">${n}</span>)`)}${sub('insumos', 'Insumos')}${sub('granel', 'Granel')}</div>`;
}
function conectarSubTabsEnv() {
  const subs = $prr('prrSubs'), ks = ['codigos', 'insumos', 'granel'];
  const ir = k => { prr.sub = k; prrGuardarSub(k); prePintarDer(); $prr('prrS-' + k).focus(); };
  subs.addEventListener('click', e => { const b = e.target.closest('[role=tab]'); if (b) ir(b.dataset.sub); });
  subs.addEventListener('keydown', e => {
    const b = e.target.closest('[role=tab]');
    if (!b || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    ir(e.key === 'Home' ? ks[0] : e.key === 'End' ? ks[1] : claveSiguiente(ks, b.dataset.sub, e.key === 'ArrowRight' ? 1 : -1));
  });
  preMarcarSucio();
}
// "Cambios sin guardar" en las sub-pestañas sin repintar (no pierde el foco del campo).
function preMarcarSucio() {
  const sucio = { granel: prr.eds.granel && prr.eds.granel.sucio, codigos: prr.grids[PRE_TAB] && prr.grids[PRE_TAB].sucio, insumos: prr.eds['ins:env'] && prr.eds['ins:env'].sucio };
  document.querySelectorAll('#prrSubs [role=tab]').forEach(b => {
    if (sucio[b.dataset.sub]) { b.setAttribute('data-sucio', ''); b.title = 'Cambios sin guardar'; } else { b.removeAttribute('data-sucio'); b.removeAttribute('title'); }
  });
}
function prePintarPanel() {
  const panel = $prr('prrPanel');
  if (!panel || !prr.det) return;
  if (prr.sub === 'granel') { panel.innerHTML = htmlGranelEnv(); conectarGranelEnv(); } // precios_prod_granel.js
  else if (prr.sub === 'insumos') { const ctx = piCtxActual(); panel.innerHTML = htmlInsumos(ctx); conectarInsumos(ctx); } // precios_prod_insumos.js
  else { panel.innerHTML = htmlGrillaCodigos(PRE_TAB); conectarGrillaCodigos(PRE_TAB); } // precios_prod_codigos_grilla.js
}

if (typeof module === 'object' && module.exports) {
  module.exports = { preMotivosVariedad, preMotivoVariedad, preMotivoFamilia, preFiltrarArbol, preTotales, preFamiliaDe, preVariedadDe, preTextoBorrado, preParseCostoFamilia, preClave };
}
