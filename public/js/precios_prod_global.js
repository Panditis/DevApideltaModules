// ── Precios · Producción › Presentaciones (vista global, rediseño 2026-11-20, F3): shell ───────────────────────────
// Script clásico, después de precios_prod_recetas.js y precios_prod_global_datos.js. Reusa del editor de F1/F2: estado `prr`,
// CSS_PRR (prrEstilos), prrPedir (status 0/409/503), prrIcono, y de precios_produccion.js: panelProd, urlProd, esc, avisar,
// confirmar, avisoExito, btnCls/btnPrim. Reparto: este archivo = estado, estilos, toolbar, carga, costeo por producto y
// sub-pestañas ARIA; precios_prod_global_grilla.js = grilla; _acciones.js = barra masiva y Validar; _pack.js = Pack/Bulto.
// Hash propio: #produccion/presentaciones (ambas clases). Entrada: rutearProduccion() → montarGlobalProd().

const prg = {
  filas: null, actualizados: {}, error: null, cargando: false,
  clase: 'todas', modo: 'todas', q: '', agrupar: true, sub: 'codigos',
  sel: new Set(), plegados: new Set(), det: {}, foco: null, recuperarFoco: null,
  erroresLote: new Map(), erroresCelda: new Map(), pegar: false, ocupado: false, token: 0,
};
const $prg = id => document.getElementById(id);
const PRG_DETS_PARALELOS = 4;
const PRG_FILTROS = [['todas', 'Todas'], ['sinReceta', 'Sin receta'], ['sinCodigo', 'Sin código']];
const PRG_SUBS = [['codigos', 'Códigos'], ['pack', 'Pack / Bulto']];

const CSS_PRG = `
.prg-barra2{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid rgba(26,28,24,.1)}
.prg-barra2 .seg-opt{min-height:28px;padding:2px 10px;font-size:12.5px}
.prg-q{height:30px;width:15rem;padding:0 8px;border:1px solid rgba(26,28,24,.16);border-radius:6px;font-size:13px;background:#fff}
.prg-q:focus-visible,.prg-sel:focus-visible{outline:2px solid #405936;outline-offset:-1px}
.prg-sel{height:30px;padding:0 6px;border:1px solid rgba(26,28,24,.16);border-radius:6px;font-size:13px;background:#fff}
.prg-masiva{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 12px;background:#f5f8f1;border-bottom:1px solid rgba(26,28,24,.1);font-size:12.5px;color:#242423}
.prg-t tr.prg-grupo td{background:#eef1ea;padding:4px 8px;border-top:1px solid rgba(26,28,24,.12);font-size:13px}
.prg-plegar{display:inline-flex;align-items:center;gap:6px;min-height:28px;font-size:13px;color:#242423;border-radius:6px;padding:0 6px}
.prg-plegar:hover{background:rgba(64,89,54,.1)}
.prg-plegar .caret{transition:transform 120ms ease}
.prg-plegar[aria-expanded="true"] .caret{transform:rotate(90deg)}
.prg-n{font-size:11.5px;color:#5c5f52;font-weight:400}
.prg-t tr[data-k]:hover td{background:rgba(64,89,54,.05)}
.prg-t tr[data-k].marcada td{background:rgba(64,89,54,.11)}
.prg-t tr:focus-visible{outline:2px solid #405936;outline-offset:-2px}
.prg-t td{vertical-align:top}
.prg-t.prg-agr .c-prod,.prg-t.prg-agr .c-clase{display:none}
.prg-clase{display:inline-block;padding:0 6px;border-radius:999px;font-size:10.5px;font-weight:600;background:rgba(92,95,82,.14);color:#3d4136;white-space:nowrap}
.prg-clase.env{background:rgba(255,204,0,.28);color:#5c3f00}
.prr-est.sv{color:#5c5f52}.prr-est.cambio{color:#8a5d00}.prr-est.falta{color:#a4262c}.prr-est.sinCodigo{color:#8a5d00}
.prg-chk{width:16px;height:16px;accent-color:#405936;margin-top:6px}
.prg-pegado{padding:8px 12px;border-bottom:1px solid rgba(26,28,24,.1);background:#f5f8f1}
.prg-pb-grupo td{background:#eef1ea;font-size:13px}
@media (prefers-reduced-motion:reduce){.prg-plegar .caret{transition:none}}
`;
function prgEstilos() {
  if ($prg('prgEstilos')) return;
  document.head.insertAdjacentHTML('beforeend', `<style id="prgEstilos">${CSS_PRG}</style>`);
}

// ── Datos derivados del estado ──────────────────────────────────────────────────
const prgDetDe = id => (prg.det[id] && prg.det[id].definicion ? prg.det[id] : null);
const prgFiltradas = () => prgFiltrar(prg.filas || [], prg);
const prgSeleccionadas = () => (prg.filas || []).filter(f => prg.sel.has(prgClaveFila(f)));
const prgNombreDe = id => { const f = (prg.filas || []).find(x => x.productoId === id); return f ? `${prgNombreProducto(f)} › ${f.variante}` : id; };

// ── Montaje ─────────────────────────────────────────────────────────────────────
async function montarGlobalProd() {
  prrEstilos(); prgEstilos();
  panelProd().innerHTML = `<div class="prr-caja" id="prgRaiz">
    <div class="prg-barra2">
      <label class="sr-only" for="prgQ">Buscar presentaciones</label>
      <input type="search" id="prgQ" class="prg-q" placeholder="Buscar código, producto, variante…" autocomplete="off" value="${esc(prg.q)}">
      <div class="seg seg-sub" role="group" aria-label="Filtro de presentaciones" id="prgFiltros"></div>
      <label class="sr-only" for="prgClase">Clase</label>
      <select id="prgClase" class="prg-sel"><option value="todas">Ambas clases</option><option value="receta">Con receta</option><option value="envasado">Envasado</option></select>
      <label class="text-xs flex items-center gap-1"><input type="checkbox" id="prgAgrupar" class="prg-chk" style="margin-top:0"> Agrupar por producto</label>
      <span class="ml-auto flex gap-2"><button type="button" class="${btnCls}" id="prgPegar" aria-expanded="false" aria-controls="prgPegado">Pegar de Excel</button>
        <button type="button" class="${btnCls}" id="prgRecargar">Recargar</button></span></div>
    <div id="prgMasiva" role="region" aria-label="Acciones masivas"></div>
    <div id="prgPegado" class="hidden prg-pegado"></div>
    <div id="prgAviso" role="status" aria-live="polite"></div>
    <div class="prr-tabs" role="tablist" aria-label="Vista de las presentaciones" id="prgSubs" style="margin:6px 12px 0"></div>
    <div id="prgCuerpo" role="tabpanel" aria-labelledby="prgS-${prg.sub}"></div></div>`;
  $prg('prgClase').value = prg.clase; $prg('prgAgrupar').checked = prg.agrupar;
  conectarToolbarGlobal();
  prgPintarSubs();
  prgPintarFiltros();
  prgPintarCuerpo();
  await prgCargar();
}
async function prgCargar({ silencioso = false } = {}) {
  const mio = ++prg.token;
  prg.error = null;
  if (!silencioso) { prg.cargando = true; prgPintarCuerpo(); }
  const r = await prrPedir('GET', API_PROD + '/presentaciones');
  if (mio !== prg.token) return;
  prg.cargando = false;
  if (!r.ok) { prg.error = r.datos.error || 'No se pudo cargar las presentaciones'; prg.filas = silencioso ? prg.filas : null; if (silencioso && prg.filas) prgAvisoDesactualizado(); }
  else {
    prg.filas = r.datos.filas || []; prg.actualizados = r.datos.actualizados || {};
    const claves = new Set(prg.filas.map(prgClaveFila));
    prg.sel = new Set([...prg.sel].filter(k => claves.has(k)));
    prg.erroresCelda = new Map();
  }
  prgPintarTodo();
  if (prg.filas) prgCargarDets();
}
// Costeo por producto (estado de cada código y Pack/Bulto): GET productos/:id con caché; pocos productos, en tandas.
// Los que fallaron quedan como { error } (la fila muestra su snapshot y Pack / Bulto avisa); Reintentar los vuelve a pedir.
async function prgCargarDets() {
  const mio = prg.tokenDets = (prg.tokenDets || 0) + 1; // Recargar o una carga nueva descartan respuestas viejas
  const pend = prgProductosDe(prg.filas).filter(id => !(prg.det[id] && prg.det[id].definicion)); // pendientes, fallidos o de una carga descartada
  for (let i = 0; i < pend.length; i += PRG_DETS_PARALELOS) {
    await Promise.all(pend.slice(i, i + PRG_DETS_PARALELOS).map(async id => {
      prg.det[id] = { cargando: true };
      const r = await prrPedir('GET', urlProd(id));
      if (mio !== prg.tokenDets) return;
      prg.det[id] = r.ok ? r.datos : { error: r.datos.error || 'No se pudo calcular el costo' };
    }));
    if (mio !== prg.tokenDets || !$prg('prgCuerpo')) return; // otra carga o salió de la vista
    prgRefrescarEstados();
  }
}
// La recarga posterior a un guardado falló: se ven datos viejos y se dice.
function prgAvisoDesactualizado() {
  prgAviso(`<div class="prr-aviso crit" role="alert">Lo último se guardó, pero no se pudo actualizar la lista (${esc(prg.error)}): los datos pueden estar desactualizados. <button type="button" class="prr-lk" id="prgReintAviso">Reintentar</button></div>`);
  $prg('prgReintAviso').onclick = () => { prgAviso(''); prgCargar({ silencioso: true }); };
}
function prgInvalidarDets(ids) { (ids || []).forEach(id => { delete prg.det[id]; }); }

// ── Pintado ─────────────────────────────────────────────────────────────────────
function prgPintarTodo() {
  prgPintarFiltros();
  prgPintarCuerpo();
  prgPintarMasiva(); // precios_prod_global_acciones.js
}
function prgPintarFiltros() {
  const caja = $prg('prgFiltros');
  if (!caja) return;
  const n = prgConteos(prg.filas || []);
  caja.innerHTML = PRG_FILTROS.map(([k, t]) => `<button type="button" class="seg-opt" data-modo="${k}" aria-pressed="${prg.modo === k}">${t} <span class="prg-n">${prg.filas ? n[k] : ''}</span></button>`).join('');
}
function prgPintarSubs() {
  const caja = $prg('prgSubs');
  caja.innerHTML = PRG_SUBS.map(([k, t]) => `<button type="button" role="tab" class="cfg-tab" id="prgS-${k}" data-sub="${k}" aria-selected="${prg.sub === k}" tabindex="${prg.sub === k ? 0 : -1}">${t}</button>`).join('');
}
function prgPintarCuerpo() {
  const c = $prg('prgCuerpo');
  if (!c) return;
  c.setAttribute('aria-labelledby', 'prgS-' + prg.sub);
  if (prg.cargando && !prg.filas) { c.innerHTML = '<div class="prr-vacio"><span class="spin"></span> Cargando presentaciones…</div>'; return; }
  if (prg.error && !prg.filas) { c.innerHTML = `<div class="prr-vacio"><p class="text-crit mb-2">${esc(prg.error)}</p><button type="button" class="${btnCls}" id="prgReintentar">Reintentar</button></div>`; $prg('prgReintentar').onclick = () => prgCargar(); return; }
  if (!prg.filas) { c.innerHTML = ''; return; }
  if (prg.sub === 'pack') { c.innerHTML = htmlPackBulto(); conectarPackBulto(); } // precios_prod_global_pack.js
  else { c.innerHTML = htmlGrillaGlobal(); conectarGrillaGlobal(); } // precios_prod_global_grilla.js
  prgRestaurarFoco();
}
// Después de repintar: el foco vuelve a la fila (y celda) donde estaba el usuario.
function prgRestaurarFoco() {
  const p = prg.recuperarFoco;
  if (!p) return;
  prg.recuperarFoco = null;
  const tr = document.querySelector(`#prgCuerpo tr[data-k="${CSS.escape(p.k)}"]`);
  const el = tr && ((p.c && tr.querySelector(`[data-c="${p.c}"]`)) || tr);
  if (el) el.focus();
}
function prgAviso(html) { const a = $prg('prgAviso'); if (a) a.innerHTML = html; }
const prgAvisoCrit = msg => prgAviso(msg ? `<div class="prr-aviso crit" role="alert">${esc(msg)}</div>` : '');
const prgAvisoInfo = msg => prgAviso(msg ? `<div class="prr-aviso">${esc(msg)}</div>` : '');

// ── Toolbar y sub-pestañas ──────────────────────────────────────────────────────
function conectarToolbarGlobal() {
  let t = null;
  $prg('prgQ').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { prg.q = e.target.value; prgPintarTodo(); }, 200); });
  $prg('prgFiltros').addEventListener('click', e => { const b = e.target.closest('[data-modo]'); if (b) { prg.modo = b.dataset.modo; prgPintarTodo(); } });
  $prg('prgClase').addEventListener('change', e => { prg.clase = e.target.value; prgPintarTodo(); });
  $prg('prgAgrupar').addEventListener('change', e => { prg.agrupar = e.target.checked; prgPintarCuerpo(); });
  $prg('prgRecargar').onclick = () => { prgInvalidarDets(Object.keys(prg.det)); prgCargar(); };
  $prg('prgPegar').onclick = () => prgAlternarPegado(); // precios_prod_global_grilla.js
  const subs = $prg('prgSubs'), ks = PRG_SUBS.map(([k]) => k);
  const ir = k => { prg.sub = k; prgPintarSubs(); prgPintarCuerpo(); $prg('prgS-' + k).focus(); };
  subs.addEventListener('click', e => { const b = e.target.closest('[role=tab]'); if (b) ir(b.dataset.sub); });
  subs.addEventListener('keydown', e => {
    const b = e.target.closest('[role=tab]');
    if (!b || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    ir(e.key === 'Home' ? ks[0] : e.key === 'End' ? ks[1] : claveSiguiente(ks, b.dataset.sub, e.key === 'ArrowRight' ? 1 : -1));
  });
}

// ── Ir al editor (Recetas / Envasado) en la variedad de la fila ─────────────────
// Con receta: abre el producto y la pestaña de su variedad (sin variedad asignada: la base). Envasado: abre la variedad en Granel.
function prgAbrirEditor(f) {
  if (f.clase === 'envasado') {
    pre.abrirVariedad = f.productoId; // precios_prod_envasado.js
    prrGuardarSub('receta'); // distinto de 'codigos' → abre en Granel
    location.hash = '#produccion/envasado';
  } else {
    prr.abrir = { id: f.productoId, tab: f.receta != null ? f.recetaId : null }; // precios_prod_recetas.js lo consume al montar
    location.hash = '#produccion/recetas';
  }
}

