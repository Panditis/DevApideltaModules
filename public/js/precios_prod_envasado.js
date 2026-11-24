// ── Precios · Producción › Envasado Apidelta en el mismo editor (rediseño 2026-11-20, simplificado 2026-11-24): shell ──
// Script clásico, después de precios_prod_recetas.js (reusa su estado `prr`, estilos, prrPedir, prrIcono y la grilla de
// Códigos de precios_prod_codigos_grilla.js + precios_prod_codigos_env.js). Árbol familia › variedad y acciones por nodo en
// precios_prod_env_arbol.js. Acá: estado, ruteo, encabezado y la única pestaña de la variedad (Códigos, N).
// Cada código define su materia prima, envase, tapa, extras y minutos: no hay granel por variedad, costo de familia ni insumos.
// `prr.clase === 'envasado'` hace que prrPintarPanel / prrRecargarProducto / prrMarcarSucio de F1 deleguen en este archivo.
// Contrato (todo bajo /api/precios/produccion; error de input = 200 {error}; 409 = {error, actualizado}; 503 = SIGA caído):
//   GET envasado/arbol → { familias:[{familia, variedades:[{id, nombre, plus, actualizado}]}] }
//   POST envasado/variedades {familia, nombre} · PUT envasado/variedades/:id {nombre, actualizado} · PUT/DELETE envasado/familias/:f ·
//   GET/PUT productos/:id/codigos (lote de la variedad, sin recetaId) · DELETE productos/:id · GET envasado/precarga/:plu
// Entrada: rutearProduccion() → montarEnvasadoProd() para #produccion/envasado (y el detalle de una variedad envasada).

const pre = { arbol: null, errorArbol: null, q: '', abiertas: new Set(), fam: null, abrirVariedad: null };
const PRE_TAB = 'env'; // clave de la grilla de códigos en prr.grids (una sola variedad abierta a la vez)
const preClave = s => String(s || '').trim().toLowerCase(); // misma comparación que el server (claveTexto)
const PRE_MSG_SIN_FAMILIA = 'Sin familia';
const preNombreFamilia = f => f || PRE_MSG_SIN_FAMILIA;

// ── Helpers puros (test/precios_prod_envasado_ui.test.js) ────────────────────────
// Familia ⚠: alguna variedad sin códigos. Variedad ⚠: sin códigos. Devuelve el motivo ('' = sin advertencia).
const preMotivoVariedad = v => (v && !v.plus ? 'Sin códigos cargados' : '');
// Motivos por los que a los códigos de una variedad les falta algo (detalle GET productos/:id): sin SIGA, sin materia prima, costo incompleto.
function preMotivosCodigos(det) {
  const pres = Object.entries(((det && det.definicion) || {}).presentaciones || {}), costeadas = (det && det.presentaciones) || {};
  const cuenta = (n, txt) => (n ? `${n} código${n === 1 ? '' : 's'} ${txt}` : '');
  const sinSiga = pres.filter(([plu]) => /^n-/.test(plu)).length;
  return [pres.length ? '' : 'Sin códigos', cuenta(sinSiga, 'sin SIGA'), cuenta(pres.filter(([plu, p]) => !/^n-/.test(plu) && !p.granelPlu).length, 'sin materia prima'),
    cuenta(pres.filter(([plu]) => ((costeadas[plu] || {}).faltantes || []).length > 0).length, 'con costo incompleto')].filter(Boolean);
}
// Motivos del punto ● de una variedad: sin códigos (árbol) y, si es la abierta, lo que dice su detalle.
function preMotivosVariedad(v, det = null) {
  if (!v || !v.plus) return ['Sin códigos'];
  return det ? preMotivosCodigos(det) : [];
}
function preMotivoFamilia(f) {
  const sin = ((f && f.variedades) || []).filter(v => !v.plus).length;
  return sin ? `${sin} variedad${sin === 1 ? '' : 'es'} sin códigos` : '';
}
// Buscador: una familia que coincide muestra todas sus variedades; si no, sólo las variedades que coinciden (por nombre).
function preFiltrarArbol(familias, q, norm = s => String(s || '').toLowerCase()) {
  const t = norm(q).trim();
  if (!t) return familias || [];
  return (familias || []).map(f => {
    if (norm(preNombreFamilia(f.familia)).includes(t)) return f;
    const variedades = f.variedades.filter(v => norm(v.nombre).includes(t));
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
  if (tipo === 'familia') return `¿Eliminar la familia “${nombre}”? Se pierden sus ${t.variedades} variedad${t.variedades === 1 ? '' : 'es'} y ${plus}. No se puede deshacer.`;
  return `¿Eliminar la variedad “${nombre}”? Se pierden ${plus}. No se puede deshacer.`;
}
// ── Estilos propios del árbol de Envasado (colores = variables --prr-* de CSS_PRR) ─────────────────
const CSS_PRE = `
.prr-fam{display:flex;align-items:center}
.prr-fam .prr-nodo{flex:1;min-width:0}
.prr-nodo .caret{flex:none;transition:transform 120ms ease}
.prr-nodo[aria-expanded="true"] .caret{transform:rotate(90deg)}
.prr-mn{flex:none;width:28px;height:28px;margin-right:4px;display:inline-grid;place-items:center;border-radius:6px;color:var(--prr-muted)}
.prr-mn:hover{background:var(--prr-producto-bg);color:var(--prr-verde)}
.prr-mn:focus-visible{outline:2px solid var(--prr-verde);outline-offset:-2px}
.prr-menu{position:fixed;z-index:70;min-width:200px;padding:4px;background:var(--prr-blanco);border:1px solid var(--prr-borde-fuerte);border-radius:10px;box-shadow:0 6.4px 14.4px rgba(26,28,24,.18),0 1.2px 3.6px rgba(26,28,24,.12)}
.prr-menu button{display:block;width:100%;text-align:left;padding:6px 10px;border-radius:6px;font-size:13px;color:var(--prr-ink)}
.prr-menu button:hover,.prr-menu button:focus-visible{background:var(--prr-hover);outline:none}
.prr-menu button.peligro{color:var(--prr-falta)}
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
  prr.sub = 'codigos';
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
function abrirEnvasadoVariedad(id) {
  pre.abrirVariedad = id;
  history.replaceState(null, '', '#produccion/envasado');
  marcarToggleProduccion({ vista: 'envasado' });
  montarEnvasadoProd();
}

// ── Elegir variedad / familia ───────────────────────────────────────────────────
async function preDescartarSiSucio() {
  return !prrHaySucio() || confirmar('Hay cambios sin guardar en esta variedad. ¿Descartarlos y continuar?', { textoOk: 'Descartar' });
}
async function preElegirVariedad(id) {
  if (id !== prr.id) {
    if (!(await preDescartarSiSucio())) return;
    prr.id = id; prr.det = null; prr.eds = {}; prr.grids = {}; prr.errorDet = null;
  }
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
// Familia elegida (sin variedad abierta): su panel; sin familia elegida, la guía.
function prePintarFamilia(der) {
  const fam = pre.fam != null ? preFamiliaDe(pre.arbol, pre.fam) : null;
  if (!fam) { der.innerHTML = '<div class="prr-caja prr-vacio">Elegí una variedad de la lista para ver sus códigos, o una familia para ver sus variedades.</div>'; return; }
  der.innerHTML = htmlFamiliaEnv(fam); // precios_prod_env_arbol.js
  conectarFamiliaEnv();
}

function prePintarDer() {
  const der = $prr('prrDer');
  if (!der) return;
  if (!prr.id) { prePintarFamilia(der); return; }
  if (prr.cargandoDet && !prr.det) { der.innerHTML = '<div class="prr-caja prr-vacio"><span class="spin"></span> Cargando variedad…</div>'; return; }
  if (prr.errorDet) { der.innerHTML = `<div class="prr-caja prr-vacio"><p class="text-crit mb-2">No se pudo cargar: ${esc(prr.errorDet)}</p><button type="button" class="${btnCls}" id="prrReintentar">Reintentar</button></div>`; $prr('prrReintentar').onclick = async () => { await preCargarDet(); prePintarDer(); }; return; }
  if (!prr.det) return;
  const ubic = preVariedadDe(pre.arbol, prr.id), d = prr.det.definicion;
  der.innerHTML = `
    <div class="prr-der-cab"><h2><span class="prr-h-pre">${esc(preNombreFamilia(d.familia))} › </span>${esc(d.nombre)}</h2><span class="prr-nivel">${prrNivel('envasado', true)}</span></div>
    ${htmlSubTabsEnv(d.nombre, ubic ? ubic.variedad.plus : 0)}
    <div id="prrPanel" role="tabpanel" aria-labelledby="prrS-codigos"></div>`;
  preMarcarSucio();
  prePintarPanel();
}
// Una sola pestaña (Códigos); se mantiene como tablist para el contador y la marca de "sin guardar".
function htmlSubTabsEnv(nombre, nPlus) {
  const g = prr.grids[PRE_TAB], n = g && g.filas ? g.filas.length : nPlus;
  return htmlSeccionesProd(nombre, [{ k: 'codigos', txt: 'Códigos', n }], 'codigos', prrAyudaSub('codigos', true, 'envasado')); // precios_prod_recetas.js
}
// "Cambios sin guardar" en las sub-pestañas sin repintar (no pierde el foco del campo).
function preMarcarSucio() {
  const sucio = { codigos: prr.grids[PRE_TAB] && prr.grids[PRE_TAB].sucio };
  document.querySelectorAll('#prrSubs [role=tab]').forEach(b => {
    if (sucio[b.dataset.sub]) { b.setAttribute('data-sucio', ''); b.title = 'Cambios sin guardar'; } else { b.removeAttribute('data-sucio'); b.removeAttribute('title'); }
  });
}
function prePintarPanel() {
  const panel = $prr('prrPanel');
  if (!panel || !prr.det) return;
  panel.innerHTML = htmlGrillaCodigos(PRE_TAB); conectarGrillaCodigos(PRE_TAB); // precios_prod_codigos_grilla.js
}

if (typeof module === 'object' && module.exports) {
  module.exports = { preMotivosVariedad, preMotivoVariedad, preMotivoFamilia, preFiltrarArbol, preTotales, preFamiliaDe, preVariedadDe, preTextoBorrado, preMotivosCodigos, preClave };
}
