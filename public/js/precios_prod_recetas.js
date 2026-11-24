// ── Precios · Producción › Recetas (rediseño 2026-11-20, F1): master-detail ──────────────────────────────────────
// Script clásico, cargado después de precios_produccion.js (reusa esc, fmtMoney, fmtNum, getJson, urlProd, panelProd,
// avisar, confirmar, avisoExito, btnCls/btnPrim, normTxt). Reparto: este archivo = estado, estilos, pestañas ARIA y
// ruteo; precios_prod_lista.js = árbol; precios_prod_receta_editor.js = pestaña Receta; precios_prod_codigos_grilla.js =
// pestaña Códigos. Los costos SIEMPRE salen del server (GET productos/:id); sólo la vista previa en vivo recalcula.
// Entrada: rutearProduccion() → montarRecetasProd() para #produccion/recetas.

const prr = {
  lista: null, errorLista: null, q: '', id: null, det: null, cargandoDet: false, errorDet: null,
  tab: null, sub: 'receta', eds: {}, grids: {}, clase: 'receta', abrir: null, // clase 'envasado': lo maneja precios_prod_envasado.js con este mismo estado
};
const CLAVE_SUB_RECETAS = 'precios.produccion.recetas.sub';
const $prr = id => document.getElementById(id);

// ── Helpers puros ───────────────────────────────────────────────────────────────
// Códigos de un producto (los de una receta si se pasa recetaId; en Envasado, todos) con lo que hace falta para el punto ● del árbol.
function codigosDeDetalle(det, recetaId) {
  const pres = ((det && det.definicion) || {}).presentaciones || {}, costeadas = (det && det.presentaciones) || {};
  return Object.entries(pres).filter(([, p]) => recetaId === undefined || p.recetaId === recetaId).map(([plu, p]) => ({
    plu, sinSiga: /^n-/.test(plu), faltantes: ((costeadas[plu] || {}).faltantes || []).length, sinInsumos: Array.isArray(p.insumos) && p.insumos.length === 0,
  }));
}
// Regla del punto ●: motivos por los que a una variedad le falta algo ([] = completa). Pura.
function motivosFalta(codigos, recetaIncompleta = false) {
  const cuenta = (k, txt) => { const n = codigos.filter(k).length; return n ? `${n} código${n === 1 ? '' : 's'} ${txt}` : ''; };
  return [codigos.length ? '' : 'Sin códigos', cuenta(c => c.sinSiga, 'sin SIGA'), cuenta(c => c.sinInsumos, 'sin insumos'),
    cuenta(c => c.faltantes > 0, 'con costo incompleto'), recetaIncompleta ? 'Receta incompleta' : ''].filter(Boolean);
}
// Estructura del producto abierto: base, variedades con su cantidad de códigos y marca de "falta algo".
function estructuraProducto(det) {
  const def = (det && det.definicion) || {};
  const rs = def.recetas || {}, costeadas = (det && det.recetas) || {};
  const faltan = id => ((costeadas[id] || {}).faltantes || []).length > 0;
  const baseId = Object.keys(rs).find(id => !rs[id].varianteDe) || null;
  const variantes = Object.keys(rs).filter(id => rs[id].varianteDe).map(id => {
    const cods = codigosDeDetalle(det, id), motivos = motivosFalta(cods, faltan(id));
    return { id, nombre: rs[id].nombre || id, codigos: cods.length, motivos, falta: motivos.length > 0, sinCodigos: cods.length === 0, recetaIncompleta: faltan(id) };
  });
  return { baseId, baseTab: baseId || 'base', baseNombre: baseId ? rs[baseId].nombre : null, baseIncompleta: baseId ? faltan(baseId) : false, variantes };
}
// Cantidad de presentaciones que usan una receta (la base suma las de todas sus variedades).
function presentacionesQueUsan(det, recetaId) {
  const def = (det && det.definicion) || {}, rs = def.recetas || {};
  const ids = new Set([recetaId, ...Object.keys(rs).filter(k => rs[k].varianteDe === recetaId)]);
  return Object.values(def.presentaciones || {}).filter(p => ids.has(p.recetaId)).length;
}
// Mapa plu → { nombre, costoUnit } con todas las líneas costeadas que trajo el server.
function costosDeDetalle(det) {
  const m = new Map();
  Object.values((det && det.recetas) || {}).forEach(r => (r.componentes || []).forEach(c => {
    if (!m.has(String(c.plu)) || c.costoUnit != null) m.set(String(c.plu), { nombre: c.nombre || null, costoUnit: c.costoUnit ?? null });
  }));
  return m;
}
// Sub-pestañas: Con receta → base: Receta | Variedades | Insumos y MO; variedad: Receta | Códigos | Insumos. Una sub guardada que no
// aplica al nodo abierto cae a 'receta'.
const subsDe = esVar => (esVar ? ['receta', 'codigos', 'insumos'] : ['receta', 'variedades', 'insumos']);
const subValida = (sub, esVar) => (subsDe(esVar).includes(sub) ? sub : 'receta');
const claveSiguiente = (claves, actual, paso) => claves[(claves.indexOf(actual) + paso + claves.length) % claves.length];

// ── Estilos (propios del master-detail; los tokens de color son los del theme) ───────
const CSS_PRR = `
.prr{display:grid;grid-template-columns:minmax(250px,25%) minmax(0,1fr);gap:16px;align-items:start}
.prr-lista{position:sticky;top:calc(var(--pr-top) + 56px);max-height:calc(100vh - var(--pr-top) - 72px);overflow:auto;background:#fff;border:1px solid rgba(26,28,24,.16);border-radius:12px;box-shadow:0 .3px .9px rgba(26,28,24,.1)}
.prr-lista-cab{position:sticky;top:0;z-index:2;background:#fff;padding:8px;border-bottom:1px solid rgba(26,28,24,.1);display:flex;gap:6px}
.prr-nodo{display:flex;width:100%;align-items:center;gap:6px;padding:5px 10px;min-height:32px;font-size:13.5px;text-align:left;color:#242423;border-left:3px solid transparent}
.prr-nodo:hover{background:rgba(64,89,54,.07)}
.prr-nodo[aria-current="true"]{background:rgba(64,89,54,.12);border-left-color:#405936;color:#405936;font-weight:700}
.prr-nodo.prr-var{padding-left:26px;font-size:13px;font-weight:400}
.prr-nodo.prr-var[aria-current="true"]{font-weight:700}
.prr-nodo .n{margin-left:auto;font-size:11.5px;color:#5c5f52;font-variant-numeric:tabular-nums}
.prr-punto{color:#8a5d00;font-size:11px;line-height:1;margin-left:2px}
.prr-warn{display:inline-flex;align-items:center;gap:3px;color:#8a5d00;font-size:11.5px;font-weight:600;white-space:nowrap}
.prr .cfg-tab{padding:6px 14px;font-size:13.5px;gap:6px}
.prr-tabs{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px}
.prr-sub .cfg-tab{padding:4px 12px;font-size:13px}
.prr-der-cab{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px}
.prr-der-cab h2{font-size:18px;font-weight:700;color:#242423}
.prr-caja{background:#fff;border:1px solid rgba(26,28,24,.16);border-radius:12px;box-shadow:0 1.6px 3.6px rgba(26,28,24,.13),0 .3px .9px rgba(26,28,24,.1)}
.prr-campos{display:flex;flex-wrap:wrap;gap:8px 20px;align-items:flex-end;padding:10px 12px;border-bottom:1px solid rgba(26,28,24,.1)}
.prr-campos label{display:flex;flex-direction:column;gap:2px;font-size:11.5px;color:#5c5f52}
.prr-vivo{margin-left:auto;text-align:right;font-size:12px;color:#5c5f52}
.prr-vivo b{display:block;font-size:20px;color:#405936;font-variant-numeric:tabular-nums;line-height:1.1}
.prr-t{width:100%;border-collapse:separate;border-spacing:0;font-size:13px}
.prr-t th{position:sticky;top:calc(var(--pr-top) + 52px);z-index:2;background:#f5f8f1;color:#405936;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;padding:6px 8px;border-bottom:1px solid rgba(26,28,24,.16);white-space:nowrap;text-align:left}
.prr-t td{padding:3px 8px;border-top:1px solid rgba(26,28,24,.07);vertical-align:top;min-height:32px}
.prr-t .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.prr-t td.num{padding-top:8px}
.prr-t td.acc{padding-top:3px;white-space:nowrap;text-align:right}
.prr-in{width:100%;height:28px;padding:0 6px;border:1px solid rgba(26,28,24,.16);border-radius:6px;background:#fff;font-size:13px;font-variant-numeric:tabular-nums}
.prr-in.num{text-align:right}
.prr-in:hover{border-color:rgba(26,28,24,.32)}
.prr-in:focus-visible{outline:2px solid #405936;outline-offset:-1px}
.prr-in[aria-invalid="true"]{border-color:#a4262c;background:#fdf3f4}
.prr-in[readonly]{background:transparent;border-color:transparent;color:#5c5f52}
.prr-err{font-size:11px;line-height:1.3;color:#a4262c;margin-top:1px}
.prr-nom{font-size:11px;line-height:1.3;color:#5c5f52;margin-top:1px;overflow-wrap:anywhere}
.prr-heredado td{color:#5c5f52;background:rgba(92,95,82,.05)}
.prr-quitada td{color:#8a8d80}
.prr-quitada .prr-nombre-t{text-decoration:line-through}
.prr-tag{display:inline-block;margin-left:6px;padding:0 6px;border-radius:999px;font-size:10.5px;font-weight:600;background:rgba(92,95,82,.14);color:#3d4136}
.prr-tag.s{background:rgba(255,204,0,.28);color:#5c3f00}
.prr-lk{font-size:12px;color:#405936;font-weight:600;padding:2px 6px;border-radius:6px}
.prr-lk:hover{background:rgba(64,89,54,.1);text-decoration:underline;text-underline-offset:2px}
.prr-lk.peligro{color:#a4262c}
.prr-lk:focus-visible,.prr-nodo:focus-visible,.prr button:focus-visible,.prr a:focus-visible{outline:2px solid #405936;outline-offset:2px}
.prr-pie{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 12px;border-top:1px solid rgba(26,28,24,.1);font-size:12.5px;color:#5c5f52}
.prr-oh{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:#405936;cursor:pointer;padding:6px 12px}.prr-oh input{accent-color:#405936}.prr-oh:focus-within{outline:2px solid #405936;outline-offset:1px;border-radius:6px}.prr-oh-resumen td{font-size:12px;color:#5b6155;font-style:italic;background:#f6f8f3}
.prr-barra{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid rgba(26,28,24,.1)}
.prr-aviso{margin:8px 12px;padding:8px 10px;border-radius:8px;font-size:12.5px;background:#fff4ce;color:#5c3f00;border:1px solid #f0dc99}
.prr-aviso.crit{background:#fde7e9;color:#a4262c;border-color:#f6c6c2}
.prr-est{display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:600;white-space:nowrap;padding-top:6px}
.prr-est.ok{color:#0e700e}.prr-est.err{color:#a4262c}.prr-est.chk{color:#5c5f52}.prr-est.sin{color:#8a5d00}
.prr-vacio{padding:40px 16px;text-align:center;color:#5c5f52;font-size:14px}
`;
function prrEstilos() {
  if ($prr('prrEstilos')) return;
  document.head.insertAdjacentHTML('beforeend', `<style id="prrEstilos">${CSS_PRR}</style>`);
}

// Íconos SVG (estado con forma además del color).
const PRR_ICONOS = {
  ok: '<path d="M5 12.5l4.5 4.5L19 7.5" />', err: '<path d="M6 6l12 12M18 6L6 18" />',
  sin: '<path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.5" />', chk: '<circle cx="12" cy="12" r="8" stroke-dasharray="4 3" />',
  warn: '<path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.5" />',
};
const prrIcono = (t, px = 14) => `<svg width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PRR_ICONOS[t]}</svg>`;

// ── API ─────────────────────────────────────────────────────────────────────────
// A diferencia de pedirJson, devuelve también el status y el cuerpo del error (409 con variantes, 200 con errores de lote).
const PRR_MSG_RED = 'No se pudo conectar con el servidor, reintentá';
async function prrPedir(method, url, body) {
  let r;
  try { r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch (e) { return { status: 0, ok: false, datos: { error: PRR_MSG_RED } }; } // sin red / server caído: nunca lanza, status 0
  let datos = {};
  try { datos = (await r.json()) || {}; } catch { datos = {}; }
  return { status: r.status, ok: r.ok && !datos.error, datos };
}
const prrActualizado = () => (prr.det && prr.det.definicion && prr.det.definicion.actualizado) || '';
const prrHaySucio = () => Object.values(prr.eds).some(e => e.sucio) || Object.values(prr.grids).some(g => g.sucio);
const prrSubDe = esVar => subValida(prr.sub, esVar);
const prrSucioTab = id => !!((prr.eds[id] && prr.eds[id].sucio) || (prr.grids[id] && prr.grids[id].sucio) || (prr.eds['ins:' + id] && prr.eds['ins:' + id].sucio));
const prrLeerSub = () => { try { const s = sessionStorage.getItem(CLAVE_SUB_RECETAS); return ['codigos', 'variedades', 'insumos'].includes(s) ? s : 'receta'; } catch { return 'receta'; } };
const prrGuardarSub = s => { try { sessionStorage.setItem(CLAVE_SUB_RECETAS, s); } catch { /* sin storage: no recuerda */ } };

// ── Montaje ─────────────────────────────────────────────────────────────────────
async function montarRecetasProd() {
  prrEstilos();
  if (prr.clase !== 'receta') { prr.id = null; prr.det = null; prr.eds = {}; prr.grids = {}; prr.tab = null; }
  prr.clase = 'receta';
  prr.sub = prrLeerSub();
  panelProd().innerHTML = `<div class="prr"><nav class="prr-lista" aria-label="Productos con receta" id="prrLista"></nav>
    <section id="prrDer" aria-live="polite"></section></div>`;
  prrPintarLista();
  prrPintarDerecha();
  await prrCargarLista();
  if (prr.id && !(prr.lista || []).some(p => p.id === prr.id)) { prr.id = null; prr.det = null; }
  const abrir = prr.abrir; prr.abrir = null; // pedido desde el listado (precios_listado_variedades.js): producto y pestaña de variedad
  if (abrir && (prr.lista || []).some(p => p.id === abrir.id)) { await prrElegirProducto(abrir.id, abrir.tab ? { id: abrir.tab, sub: 'receta' } : null); return; }
  if (prr.id) prrPintarLista();
  prrPintarDerecha();
}
async function prrCargarLista() {
  prr.lista = null; prr.errorLista = null;
  prrPintarLista();
  try { prr.lista = await getJson(API_PROD + '/productos'); } catch (e) { prr.errorLista = e.message; }
  prrPintarLista();
}

// Elegir producto (y opcionalmente pestaña). Con cambios sin guardar de otro producto pregunta antes de descartarlos.
async function prrElegirProducto(id, tab = null) {
  if (id !== prr.id) {
    if (prrHaySucio() && !(await confirmar('Hay cambios sin guardar en este producto. ¿Descartarlos y abrir otro?', { textoOk: 'Descartar' }))) return;
    prr.id = id; prr.det = null; prr.eds = {}; prr.grids = {}; prr.tab = null;
  }
  if (!prr.det) await prrCargarDetalle();
  if (tab) { prr.tab = tab.id; prr.sub = tab.sub || prr.sub; }
  prrPintarLista();
  prrPintarDerecha();
}
async function prrCargarDetalle() {
  prr.cargandoDet = true; prr.errorDet = null;
  prrPintarDerecha();
  try {
    prr.det = await getJson(urlProd(prr.id));
    if (prr.det.definicion && prr.det.definicion.tipo === 'envasado') throw new Error('Este producto es de Envasado Apidelta: se edita en su pestaña.');
    const est = estructuraProducto(prr.det);
    const ids = [est.baseTab, ...est.variantes.map(v => v.id)];
    if (!prr.tab || !ids.includes(prr.tab)) prr.tab = est.baseTab;
  } catch (e) { prr.errorDet = e.message; prr.det = null; }
  prr.cargandoDet = false;
}
// Re-GET después de un guardado: costos y estados del server; las ediciones sucias de otras pestañas se conservan.
async function prrRecargarProducto() {
  if (prr.clase === 'envasado') { await preRecargar(); return; } // precios_prod_envasado.js
  await prrCargarDetalle();
  try { prr.lista = await getJson(API_PROD + '/productos'); } catch { /* la lista queda como estaba */ }
  prrPintarLista();
  prrPintarDerecha();
  if (typeof refrescarAlertasProduccion === 'function') refrescarAlertasProduccion();
}

// ── Panel derecho: encabezado, pestañas de variante, sub-pestañas ────────────────
function prrPintarDerecha() {
  const der = $prr('prrDer');
  if (!der) return;
  if (!prr.id) { der.innerHTML = '<div class="prr-caja prr-vacio">Elegí un producto de la lista para ver su receta y sus códigos.</div>'; return; }
  if (prr.cargandoDet && !prr.det) { der.innerHTML = '<div class="prr-caja prr-vacio"><span class="spin"></span> Cargando producto…</div>'; return; }
  if (prr.errorDet) { der.innerHTML = `<div class="prr-caja prr-vacio"><p class="text-crit mb-2">No se pudo cargar: ${esc(prr.errorDet)}</p><button type="button" class="${btnCls}" id="prrReintentar">Reintentar</button></div>`; $prr('prrReintentar').onclick = async () => { await prrCargarDetalle(); prrPintarDerecha(); }; return; }
  if (!prr.det) return;
  const est = estructuraProducto(prr.det), esVar = prr.tab !== est.baseTab;
  const costoBase = est.baseId && prr.det.recetas[est.baseId] ? prr.det.recetas[est.baseId].costoKg : null;
  der.innerHTML = `
    <div class="prr-der-cab"><h2>${esc(prr.det.definicion.nombre)}</h2>
      <span class="text-sm text-gris">Costo/kg base: <b class="tabular-nums text-ink">${costoBase != null ? '$ ' + fmtMoney(costoBase) : '—'}</b></span>
      <a class="prr-lk ml-auto" href="#produccion/${esc(encodeURIComponent(prr.id))}" title="Presentaciones, precios y validación del producto">Detalle completo ›</a></div>
    ${htmlTabsProd(est)}
    ${htmlSubTabs(est, esVar)}
    <div id="prrPanel" role="tabpanel" aria-labelledby="prrS-${prrSubDe(esVar)}"></div>`;
  conectarTabsProd(est);
  prrPintarPanel();
}
function htmlTabsProd(est) {
  const tab = (id, txt) => { const v = est.variantes.find(x => x.id === id && x.falta); return `<button type="button" role="tab" class="cfg-tab" id="prrT-${esc(id)}" data-tab="${esc(id)}" aria-selected="${id === prr.tab}" tabindex="${id === prr.tab ? 0 : -1}"${prrSucioTab(id) ? ' data-sucio title="Cambios sin guardar"' : ''}>${esc(txt)}${v ? `<span class="prr-warn" title="${esc(v.motivos.join(' · '))}">${prrIcono('warn')}</span>` : ''}</button>`; };
  return `<div class="prr-tabs" role="tablist" aria-label="Variantes del producto" id="prrTabs">
    ${tab(est.baseTab, 'Base')}${est.variantes.map(v => tab(v.id, v.nombre)).join('')}
    <button type="button" class="cfg-tab" id="prrNuevaVar" ${est.baseId ? '' : 'disabled'}>+ Variante</button></div>`;
}
function htmlSubTabs(est, esVar) {
  const v = est.variantes.find(x => x.id === prr.tab) || { codigos: 0 };
  const g = prr.grids[prr.tab], n = g && g.filas ? g.filas.length : v.codigos, actual = prrSubDe(esVar);
  const sub = (k, txt) => `<button type="button" role="tab" class="cfg-tab" id="prrS-${k}" data-sub="${k}" aria-selected="${k === actual}" tabindex="${k === actual ? 0 : -1}">${txt}</button>`;
  const botones = esVar ? [sub('receta', 'Receta'), sub('codigos', `Códigos (<span id="prrNCod">${n}</span>)`), sub('insumos', 'Insumos')]
    : [sub('receta', 'Receta'), sub('variedades', `Variedades (${est.variantes.length})`), sub('insumos', 'Insumos y MO')];
  return `<div class="prr-tabs prr-sub" role="tablist" aria-label="${esVar ? 'Receta, códigos o insumos de la variedad' : 'Receta, variedades o insumos del producto'}" id="prrSubs">${botones.join('')}</div>`;
}
// Flechas/Home/End entre pestañas (activación automática); el foco queda en la pestaña elegida.
function conectarTabsProd(est) {
  const lista = $prr('prrTabs'), subs = $prr('prrSubs');
  const claves = [est.baseTab, ...est.variantes.map(v => v.id)];
  lista.addEventListener('click', e => {
    const b = e.target.closest('[role=tab]');
    if (b) { prr.tab = b.dataset.tab; prrPintarDerecha(); $prr('prrT-' + prr.tab).focus(); }
  });
  lista.addEventListener('keydown', e => {
    const b = e.target.closest('[role=tab]');
    const paso = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!b || (!paso && e.key !== 'Home' && e.key !== 'End')) return;
    e.preventDefault();
    prr.tab = e.key === 'Home' ? claves[0] : e.key === 'End' ? claves[claves.length - 1] : claveSiguiente(claves, b.dataset.tab, paso);
    prrPintarDerecha(); $prr('prrT-' + prr.tab).focus();
  });
  $prr('prrNuevaVar').onclick = prrNuevaVariante;
  const ks = subsDe(prr.tab !== est.baseTab);
  const ir = k => { prr.sub = k; prrGuardarSub(k); prrPintarDerecha(); $prr('prrS-' + k).focus(); };
  subs.addEventListener('click', e => { const b = e.target.closest('[role=tab]'); if (b) ir(b.dataset.sub); });
  subs.addEventListener('keydown', e => {
    const b = e.target.closest('[role=tab]');
    if (!b || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    ir(e.key === 'Home' ? ks[0] : e.key === 'End' ? ks[1] : claveSiguiente(ks, b.dataset.sub, e.key === 'ArrowRight' ? 1 : -1));
  });
}
// Marca/desmarca "cambios sin guardar" en las pestañas sin repintar (no pierde el foco del campo).
function prrMarcarSucio() {
  if (prr.clase === 'envasado') { preMarcarSucio(); return; }
  document.querySelectorAll('#prrTabs [role=tab]').forEach(b => {
    if (prrSucioTab(b.dataset.tab)) b.setAttribute('data-sucio', ''); else b.removeAttribute('data-sucio');
  });
  const t = prr.tab, sucioSub = { receta: prr.eds[t] && prr.eds[t].sucio, codigos: prr.grids[t] && prr.grids[t].sucio, insumos: prr.eds['ins:' + t] && prr.eds['ins:' + t].sucio };
  document.querySelectorAll('#prrSubs [role=tab]').forEach(b => {
    if (sucioSub[b.dataset.sub]) { b.setAttribute('data-sucio', ''); b.title = 'Cambios sin guardar'; } else { b.removeAttribute('data-sucio'); b.removeAttribute('title'); }
  });
}
function prrPintarPanel() {
  if (prr.clase === 'envasado') { prePintarPanel(); return; }
  const panel = $prr('prrPanel');
  if (!panel || !prr.det) return;
  const est = estructuraProducto(prr.det);
  const sub = prrSubDe(prr.tab !== est.baseTab);
  if (sub === 'receta') { panel.innerHTML = htmlEditorReceta(prr.tab); conectarEditorReceta(prr.tab); } // precios_prod_receta_editor.js
  else if (sub === 'variedades') { panel.innerHTML = htmlVariedadesTabla(); conectarVariedadesTabla(); } // precios_prod_variedades_tabla.js
  else if (sub === 'insumos') { const ctx = piCtxActual(); panel.innerHTML = htmlInsumos(ctx); conectarInsumos(ctx); } // precios_prod_insumos.js
  else { panel.innerHTML = htmlGrillaCodigos(prr.tab); conectarGrillaCodigos(prr.tab); } // precios_prod_codigos_grilla.js
}

// + Variante: nombre → PUT receta con varianteDe (sin extras: hereda todo de la base). Después se abre su pestaña.
async function prrNuevaVariante() {
  const est = estructuraProducto(prr.det);
  const v = await pedirCampos('Nueva variante', [{ name: 'nombre', label: 'Nombre (ej. Pepas de membrillo)', required: true }], 'Crear'); // precios_produccion.js
  if (!v) return;
  const id = idRecetaNueva(v.nombre, Object.keys(prr.det.definicion.recetas)); // precios_produccion.js
  const r = await prrPedir('PUT', urlProd(prr.id, '/recetas/' + encodeURIComponent(id)), { nombre: v.nombre, varianteDe: est.baseId, extras: [], actualizado: prrActualizado() });
  if (!r.ok) { await avisar(r.datos.error || 'No se pudo crear la variante'); if (r.status === 409) await prrRecargarProducto(); return; }
  prr.tab = id; prr.sub = 'receta';
  await prrRecargarProducto();
  avisoExito('Variante creada');
}

if (typeof module === 'object' && module.exports) {
  module.exports = { codigosDeDetalle, motivosFalta, subsDe, subValida, estructuraProducto, presentacionesQueUsan, costosDeDetalle, claveSiguiente, prrPedir, PRR_MSG_RED };
}
