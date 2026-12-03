// Pestaña "Producción Laura" del módulo de Análisis de Ventas: tabla de ventas mensuales por
// Grupo > Categoría > Producto y editor de esa agrupación.
//
// Se carga antes que analisis_front.js, que registra la pestaña en PANELES apuntando a
// lauUrl / lauInit / lauPintar. Reusa los helpers globales del front ($, escHtml, fmtMoney,
// fmtCant, consultar, cargado) y los diálogos de analisis_familias_manuales.js
// (famPedirTexto, famConfirmar).

const MESES_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const LAU_MESES_VISIBLES = 3;
const LAU_BUSQUEDA_MIN = 2;
const LAU_BUSQUEDA_DEBOUNCE_MS = 300;

let lauListo = false;
let lauMes = '';
let lauDatos = null;
let lauDef = [];
let lauDefCargada = false;
let lauSucio = false;
// Plegado de la tabla: los grupos arrancan abiertos (se ven categorías) y las categorías
// cerradas (no se ven productos). Se guarda lo que el usuario cambió.
const lauGrupoCerrado = new Set();
const lauCatAbierta = new Set();

// Último mes cerrado = el mes anterior al actual.
function lauMesPorDefecto(){
  const d = new Date();
  const ant = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${ant.getFullYear()}-${String(ant.getMonth() + 1).padStart(2, '0')}`;
}

const lauEtiquetaMes = ym => {
  const [a, m] = ym.split('-');
  return `${MESES_ES[Number(m) - 1]} ${a}`;
};

function lauUrl(){
  if (!lauMes) lauMes = lauMesPorDefecto();
  return `/api/produccion-laura/ventas?hasta=${encodeURIComponent(lauMes)}`;
}

// ── Sub-pestañas ─────────────────────────────────────────────────────────────

function lauMostrarSub(cual){
  const ventas = cual === 'ventas';
  $('lauPaneVentas').hidden = !ventas;
  $('lauPaneProductos').hidden = ventas;
  $('lauTabVentas').classList.toggle('activa', ventas);
  $('lauTabProductos').classList.toggle('activa', !ventas);
  $('lauTabVentas').setAttribute('aria-selected', ventas);
  $('lauTabProductos').setAttribute('aria-selected', !ventas);
  if (!ventas && !lauDefCargada) lauCargarDef();
}

function lauInit(){
  if (lauListo) return;
  lauListo = true;
  if (!lauMes) lauMes = lauMesPorDefecto();
  $('lauMes').value = lauMes;
  $('lauMes').onchange = e => {
    if (!e.target.value) return;
    lauMes = e.target.value;
    cargado.produccionLaura = '';
    consultar();
  };
  $('lauTabVentas').onclick = () => lauMostrarSub('ventas');
  $('lauTabProductos').onclick = () => lauMostrarSub('productos');
  $('lauCrearGrupo').onclick = lauCrearGrupo;
  $('lauNuevoGrupo').onkeydown = e => { if (e.key === 'Enter') lauCrearGrupo(); };
  $('lauGuardar').onclick = lauGuardar;
  $('lauTabla').onclick = lauClickTabla;
  $('lauEditor').onclick = lauClickEditor;
  lauMostrarSub('ventas');
}

// ── Ventas ───────────────────────────────────────────────────────────────────

const lauSuma = (arr, i, k) => Number(((arr || [])[i] || {})[k] || 0);

function lauVar(actual, previo){
  if (!previo) return '<span class="sin-dato">—</span>';
  const pct = (actual - previo) / previo * 100;
  const cls = pct > 0 ? 'lau-up' : pct < 0 ? 'lau-down' : '';
  const signo = pct > 0 ? '+' : '';
  return `<span class="${cls}">${signo}${pct.toFixed(1).replace('.', ',')}%</span>`;
}

// Celdas de importe de un nodo para los meses visibles. El índice 0 de d.meses es solo el
// mes previo al primero visible: sirve para la variación del primero.
function lauCeldas(meses = [], desde){
  let html = '';
  for (let i = desde; i < meses.length && i < desde + LAU_MESES_VISIBLES; i++){
    html += `<td class="num">${fmtMoney(lauSuma(meses, i, 'facturacion'))}</td>`;
  }
  return html;
}

// Variación % del importe de cada mes visible contra el mes anterior.
function lauCeldasVar(meses = [], desde){
  let html = '';
  for (let i = desde; i < meses.length && i < desde + LAU_MESES_VISIBLES; i++){
    html += `<td class="num">${lauVar(lauSuma(meses, i, 'facturacion'), lauSuma(meses, i - 1, 'facturacion'))}</td>`;
  }
  return html;
}

function lauFilaProducto(p, desde){
  return `<tr class="lau-p"><td><span class="fam-cod">${escHtml(p.id)}</span> ${escHtml(p.nombre)}</td>${lauCeldas(p.meses, desde)}</tr>`;
}

function lauFilaCategoria(g, c, desde){
  const clave = `${g.nombre}\u0001${c.nombre}`;
  const abierta = lauCatAbierta.has(clave);
  const tiene = (c.productos || []).length > 0;
  const nombre = tiene
    ? `<button type="button" class="lau-tog" data-cat="${escHtml(clave)}" aria-expanded="${abierta}">`
      + `<span class="caret">${abierta ? '▼' : '▶'}</span>${escHtml(c.nombre)}</button>`
    : `<span class="caret"></span>${escHtml(c.nombre)}`;
  const fila = `<tr class="lau-c"><td>${nombre}</td>${lauCeldas(c.meses, desde)}</tr>`;
  return fila + (abierta ? (c.productos || []).map(p => lauFilaProducto(p, desde)).join('') : '');
}

// Encabezado del grupo (sin importes), sus categorías y una fila de cierre con el total de
// todas las categorías del grupo.
function lauFilaGrupo(g, desde, cols){
  const cerrado = lauGrupoCerrado.has(g.nombre);
  const cab = `<tr class="lau-g"><td colspan="${cols + 1}"><button type="button" class="lau-tog" data-grupo="${escHtml(g.nombre)}" aria-expanded="${!cerrado}">`
    + `<span class="caret">${cerrado ? '▶' : '▼'}</span>${escHtml(g.nombre)}</button></td></tr>`;
  const cats = cerrado ? '' : (g.categorias || []).map(c => lauFilaCategoria(g, c, desde)).join('');
  const tot = `<tr class="lau-gt"><td>Total ${escHtml(g.nombre)}</td>${lauCeldas(g.meses, desde)}</tr>`;
  return cab + cats + tot;
}

function lauPintar(d){
  lauDatos = d;
  const cont = $('lauTabla');
  const grupos = (d && d.grupos) || [];
  if (!grupos.length){
    cont.innerHTML = '<div class="empty">No hay productos definidos — configurarlos en Productos.</div>';
    return;
  }
  const meses = d.meses || [];
  // Con 4 meses se muestran los últimos 3; si llegaran menos, todos los disponibles.
  const desde = Math.max(0, meses.length - LAU_MESES_VISIBLES);
  const visibles = meses.slice(desde);
  const cols = visibles.length;
  const head = '<tr><th>Grupo / Categoría / Producto</th>'
    + visibles.map(m => `<th class="num">${lauEtiquetaMes(m)}</th>`).join('') + '</tr>';
  const totales = (d.totales || {}).meses;
  const total = `<tr class="lau-t"><td>Total general</td>${lauCeldas(totales, desde)}</tr>`;
  // Variación mes a mes al pie: una fila por grupo y otra del total general.
  const varHead = `<tr class="lau-vh"><td colspan="${cols + 1}">Variación % vs mes anterior</td></tr>`;
  const varFilas = grupos.map(g => `<tr class="lau-v"><td>${escHtml(g.nombre)}</td>${lauCeldasVar(g.meses, desde)}</tr>`).join('')
    + `<tr class="lau-v lau-vt"><td>Total general</td>${lauCeldasVar(totales, desde)}</tr>`;
  cont.innerHTML = `<div class="lau-wrap"><table class="lau-tabla"><thead>${head}</thead><tbody>`
    + grupos.map(g => lauFilaGrupo(g, desde, cols)).join('') + total + varHead + varFilas + '</tbody></table></div>';
}

function lauClickTabla(e){
  const b = e.target.closest('.lau-tog');
  if (!b) return;
  const conmutar = (set, k) => (set.has(k) ? set.delete(k) : set.add(k));
  if (b.dataset.grupo !== undefined) conmutar(lauGrupoCerrado, b.dataset.grupo);
  else conmutar(lauCatAbierta, b.dataset.cat);
  lauPintar(lauDatos);
}

// ── Editor ───────────────────────────────────────────────────────────────────

function lauAviso(txt){
  $('lauAviso').innerHTML = txt ? `<div class="error">${escHtml(txt)}</div>` : '';
}

function lauMarcarSucio(){ lauSucio = true; lauPintarEditor(); }

function lauPintarEditor(){
  const cont = $('lauEditor');
  const aviso = lauSucio ? '<div class="lau-sucio">Hay cambios sin guardar.</div>' : '';
  if (!lauDef.length){
    cont.innerHTML = aviso + '<div class="empty">Todavía no hay grupos. Creá el primero arriba.</div>';
    return;
  }
  cont.innerHTML = aviso + lauDef.map((g, gi) => `
    <div class="fam-item">
      <div class="fam-item-head">
        <strong>${escHtml(g.nombre)}</strong>
        <span class="mini">${g.categorias.length} categoría${g.categorias.length === 1 ? '' : 's'}</span>
        <span style="margin-left:auto" class="flex gap-2">
          <button type="button" class="btn-mini" data-ac="cat-nueva" data-g="${gi}">Nueva categoría</button>
          <button type="button" class="btn-mini" data-ac="g-ren" data-g="${gi}">Renombrar</button>
          <button type="button" class="btn-mini danger" data-ac="g-del" data-g="${gi}">Eliminar</button>
        </span>
      </div>
      ${g.categorias.map((c, ci) => lauHtmlCategoria(c, gi, ci)).join('')
        || '<div class="mini">Sin categorías.</div>'}
    </div>`).join('');
}

function lauHtmlCategoria(c, gi, ci){
  const ref = `data-g="${gi}" data-c="${ci}"`;
  const lista = c.productos.length
    ? `<ul class="fam-lista">${c.productos.map((p, pi) => `
        <li><span class="fam-cod">${escHtml(p.id)}</span><span class="fam-nom">${escHtml(p.nombre || '')}</span>
          <button type="button" class="fam-x" title="Quitar de la categoría" aria-label="Quitar ${escHtml(p.id)}"
            data-ac="p-del" ${ref} data-p="${pi}" style="background:none;border:0">×</button></li>`).join('')}</ul>`
    : '';
  return `<div class="lau-cat">
    <div class="fam-item-head">
      <strong>${escHtml(c.nombre)}</strong>
      <span class="mini">${c.productos.length} producto${c.productos.length === 1 ? '' : 's'}</span>
      <span style="margin-left:auto" class="flex gap-2">
        <button type="button" class="btn-mini" data-ac="p-add" ${ref}>Agregar productos</button>
        <button type="button" class="btn-mini" data-ac="c-ren" ${ref}>Renombrar</button>
        <button type="button" class="btn-mini danger" data-ac="c-del" ${ref}>Eliminar</button>
      </span>
    </div>${lista}</div>`;
}

function lauClickEditor(e){
  const b = e.target.closest('[data-ac]');
  if (!b) return;
  const gi = Number(b.dataset.g), ci = Number(b.dataset.c), pi = Number(b.dataset.p);
  const acciones = {
    'cat-nueva': () => lauNuevaCategoria(gi),
    'g-ren': () => lauRenombrarGrupo(gi),
    'g-del': () => lauBorrarGrupo(gi),
    'c-ren': () => lauRenombrarCategoria(gi, ci),
    'c-del': () => lauBorrarCategoria(gi, ci),
    'p-add': () => lauAbrirBuscador(gi, ci),
    'p-del': () => lauQuitarProducto(gi, ci, pi),
  };
  if (acciones[b.dataset.ac]) acciones[b.dataset.ac]();
}

// Actualiza inmutablemente un grupo / una categoría de lauDef.
const lauMapGrupo = (gi, fn) => { lauDef = lauDef.map((g, k) => (k === gi ? fn(g) : g)); lauMarcarSucio(); };
const lauMapCat = (gi, ci, fn) => lauMapGrupo(gi, g => ({ ...g, categorias: g.categorias.map((c, k) => (k === ci ? fn(c) : c)) }));
const lauIgual = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

async function lauCrearGrupo(){
  const input = $('lauNuevoGrupo');
  const nombre = input.value.trim();
  if (!nombre) return;
  if (lauDef.some(g => lauIgual(g.nombre, nombre))) return lauAviso('Ya existe un grupo con ese nombre.');
  lauAviso('');
  input.value = '';
  lauDef = [...lauDef, { nombre, categorias: [] }];
  lauMarcarSucio();
}

async function lauRenombrarGrupo(gi){
  const nombre = await famPedirTexto('Nuevo nombre del grupo', lauDef[gi].nombre, 'Renombrar');
  if (!nombre) return;
  if (lauDef.some((g, k) => k !== gi && lauIgual(g.nombre, nombre))) return lauAviso('Ya existe un grupo con ese nombre.');
  lauAviso('');
  lauMapGrupo(gi, g => ({ ...g, nombre }));
}

async function lauBorrarGrupo(gi){
  const g = lauDef[gi];
  const n = g.categorias.reduce((a, c) => a + c.productos.length, 0);
  const detalle = n ? ` (${g.categorias.length} categorías, ${n} productos)` : '';
  if (!await famConfirmar(`¿Eliminar el grupo "${g.nombre}"${detalle}?`, 'Eliminar')) return;
  lauDef = lauDef.filter((_g, k) => k !== gi);
  lauMarcarSucio();
}

async function lauNuevaCategoria(gi){
  const nombre = await famPedirTexto('Nombre de la categoría nueva', '', 'Crear');
  if (!nombre) return;
  if (lauDef[gi].categorias.some(c => lauIgual(c.nombre, nombre))) return lauAviso('Ya existe una categoría con ese nombre en el grupo.');
  lauAviso('');
  lauMapGrupo(gi, g => ({ ...g, categorias: [...g.categorias, { nombre, productos: [] }] }));
}

async function lauRenombrarCategoria(gi, ci){
  const nombre = await famPedirTexto('Nuevo nombre de la categoría', lauDef[gi].categorias[ci].nombre, 'Renombrar');
  if (!nombre) return;
  if (lauDef[gi].categorias.some((c, k) => k !== ci && lauIgual(c.nombre, nombre))) return lauAviso('Ya existe una categoría con ese nombre en el grupo.');
  lauAviso('');
  lauMapCat(gi, ci, c => ({ ...c, nombre }));
}

async function lauBorrarCategoria(gi, ci){
  const c = lauDef[gi].categorias[ci];
  const detalle = c.productos.length ? ` (${c.productos.length} productos)` : '';
  if (!await famConfirmar(`¿Eliminar la categoría "${c.nombre}"${detalle}?`, 'Eliminar')) return;
  lauMapGrupo(gi, g => ({ ...g, categorias: g.categorias.filter((_c, k) => k !== ci) }));
}

function lauQuitarProducto(gi, ci, pi){
  lauMapCat(gi, ci, c => ({ ...c, productos: c.productos.filter((_p, k) => k !== pi) }));
}

// ── Buscador con selección múltiple ──────────────────────────────────────────

// Diálogo propio: se arma al vuelo y se destruye al cerrar. El estado de la búsqueda vive
// en el closure, así que repintar el editor de fondo no lo toca.
function lauAbrirBuscador(gi, ci){
  const cat = lauDef[gi].categorias[ci];
  let resultados = [];
  let seq = 0;
  let timer = null;
  const dlg = document.createElement('dialog');
  dlg.className = 'fam-modal';
  dlg.innerHTML = `
    <div class="fam-modal-head"><strong>Agregar productos a "${escHtml(cat.nombre)}"</strong>
      <button type="button" class="btn-mini" data-x="cerrar">Cerrar</button></div>
    <input type="search" class="fam-modal-input" placeholder="Buscar por código o nombre..." autocomplete="off" aria-label="Buscar producto">
    <div class="lau-sel-head">
      <button type="button" class="btn-mini" data-x="todos">Seleccionar todos</button>
      <button type="button" class="btn" data-x="agregar" disabled>Agregar seleccionados</button>
      <span class="mini" data-x="estado" style="margin:0"></span>
    </div>
    <div class="fam-resultados" data-x="res"></div>`;
  const q = sel => dlg.querySelector(sel);
  const yaEsta = id => lauDef[gi].categorias[ci].productos.some(p => p.id === id);
  const marcados = () => [...dlg.querySelectorAll('input[type=checkbox]:checked')];

  const actualizar = () => {
    const n = marcados().length;
    q('[data-x=agregar]').disabled = n === 0;
    q('[data-x=agregar]').textContent = n ? `Agregar seleccionados (${n})` : 'Agregar seleccionados';
  };
  const pintar = () => {
    q('[data-x=res]').innerHTML = resultados.map((p, i) => {
      const ya = yaEsta(p.id);
      return `<label class="lau-res${ya ? ' ya' : ''}"><input type="checkbox" data-i="${i}" ${ya ? 'checked disabled' : ''}>`
        + `<span class="fam-cod">${escHtml(p.id)}</span><span class="fam-nom">${escHtml(p.nombre)}</span>`
        + `${ya ? '<span class="mini" style="margin:0">ya está</span>' : ''}</label>`;
    }).join('');
    actualizar();
  };
  const buscar = async texto => {
    const mi = ++seq;
    const estado = q('[data-x=estado]');
    if (texto.trim().length < LAU_BUSQUEDA_MIN){ resultados = []; estado.textContent = ''; return pintar(); }
    estado.textContent = 'Buscando...';
    try {
      const r = await fetch(`/api/productos/buscar?q=${encodeURIComponent(texto.trim())}`);
      const prods = await r.json();
      if (mi !== seq) return;
      if (!Array.isArray(prods)) throw new Error((prods && prods.error) || 'respuesta inválida');
      resultados = prods.map(p => ({ id: String(p.codigo), nombre: p.nombre || '' }));
      estado.textContent = resultados.length ? `${resultados.length} resultado${resultados.length === 1 ? '' : 's'}` : 'Sin resultados.';
      pintar();
    } catch(err){
      if (mi === seq) estado.textContent = `Error buscando: ${err.message}`;
    }
  };

  dlg.addEventListener('click', e => {
    const x = e.target.closest('[data-x]');
    if (!x) return;
    if (x.dataset.x === 'cerrar') dlg.close();
    if (x.dataset.x === 'todos'){
      dlg.querySelectorAll('input[type=checkbox]:not(:disabled)').forEach(c => { c.checked = true; });
      actualizar();
    }
    if (x.dataset.x === 'agregar'){
      const nuevos = marcados().map(c => resultados[Number(c.dataset.i)]).filter(p => p && !yaEsta(p.id));
      if (nuevos.length) lauMapCat(gi, ci, c => ({ ...c, productos: [...c.productos, ...nuevos] }));
      dlg.close();
    }
  });
  dlg.addEventListener('change', actualizar);
  q('input[type=search]').addEventListener('input', e => {
    clearTimeout(timer);
    timer = setTimeout(() => buscar(e.target.value), LAU_BUSQUEDA_DEBOUNCE_MS);
  });
  dlg.addEventListener('close', () => { clearTimeout(timer); dlg.remove(); });
  document.body.appendChild(dlg);
  dlg.showModal();
  q('input[type=search]').focus();
}

// ── Carga y guardado ─────────────────────────────────────────────────────────

async function lauCargarDef(){
  $('lauEditor').innerHTML = '<div class="loading">Cargando...</div>';
  try {
    const r = await fetch('/api/produccion-laura/grupos');
    const d = await r.json();
    if (!r.ok || !Array.isArray(d)) throw new Error((d && d.error) || `HTTP ${r.status}`);
    lauDef = d;
    lauDefCargada = true;
    lauSucio = false;
    lauAviso('');
  } catch(e){
    lauDef = [];
    lauAviso(`No se pudieron leer los grupos: ${e.message}`);
  }
  lauPintarEditor();
}

async function lauGuardar(){
  const btn = $('lauGuardar');
  btn.disabled = true; btn.textContent = 'Guardando...';
  try {
    const r = await fetch('/api/produccion-laura/grupos', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(lauDef),
    });
    const d = await r.json();
    if (!r.ok || !Array.isArray(d)) throw new Error((d && d.error) || `HTTP ${r.status}`);
    lauDef = d;
    lauSucio = false;
    lauAviso('');
    lauPintarEditor();
    // La tabla de Ventas dejó de corresponder a la agrupación: recarga al volver a verla.
    cargado.produccionLaura = '';
    lauDatos = null;
    $('lauTabla').innerHTML = '<div class="loading">Los productos cambiaron. Volvé a Ventas para ver la tabla actualizada.</div>';
  } catch(e){
    lauAviso(`No se pudo guardar: ${e.message}`);
  } finally {
    btn.disabled = false; btn.textContent = 'Guardar';
  }
}
