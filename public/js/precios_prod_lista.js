// ── Precios · Producción › Recetas: lista en árbol (producto base › variantes) ──────────────────────────────────
// Izquierda del master-detail (precios_prod_recetas.js). La lista sale de GET /productos (una fila por producto); las
// variantes de un producto se conocen al abrirlo (GET productos/:id), así que el árbol sólo expande el elegido.
// ⚠ = variedad sin códigos o receta incompleta (producto no abierto: sin presentaciones o con faltantes del costeo).

// Filtro del buscador (sin tildes ni mayúsculas) y marca de advertencia por producto. Puros.
function filtrarProductosRecetas(lista, q, norm = s => String(s || '').toLowerCase()) {
  const t = norm(q).trim();
  return (lista || []).filter(p => !t || norm(p.nombre).includes(t));
}
function motivoAdvertenciaProducto(p, est = null) {
  if (est) {
    const sin = est.variantes.filter(v => v.sinCodigos).length, inc = est.variantes.filter(v => v.recetaIncompleta).length + (est.baseIncompleta ? 1 : 0);
    const partes = [sin ? `${sin} variedad${sin === 1 ? '' : 'es'} sin códigos` : '', inc ? `${inc} receta${inc === 1 ? '' : 's'} incompleta${inc === 1 ? '' : 's'}` : ''].filter(Boolean);
    return partes.join(' · ');
  }
  if (p.faltantes > 0) return 'Receta o presentación incompleta (faltan datos)';
  if (!p.presentaciones) return 'Sin códigos cargados';
  return '';
}

// Punto ● de "le falta algo" (motivos de motivosFalta); sin motivos no pinta nada. El texto va para lectores de pantalla y tooltip.
const htmlPuntoFalta = motivos => (motivos && motivos.length ? `<span class="prr-punto" title="${esc(motivos.join(' · '))}" aria-hidden="false"><span aria-hidden="true">●</span><span class="sr-only">Falta algo: ${esc(motivos.join(', '))}</span></span>` : '');

function htmlNodoProducto(p, abierto) {
  const est = abierto && prr.det ? estructuraProducto(prr.det) : null;
  const motivo = motivoAdvertenciaProducto(p, est);
  const marca = motivo ? `<span class="prr-warn" title="${esc(motivo)}">${prrIcono('warn')}<span class="sr-only">${esc(motivo)}</span></span>` : '';
  const hijos = est ? `<div role="group">${[{ id: est.baseId, nombre: 'Base', motivos: est.baseIncompleta ? ['Receta incompleta'] : [], n: null }, ...est.variantes.map(v => ({ id: v.id, nombre: v.nombre, motivos: v.motivos, n: v.codigos }))]
    .filter(h => h.id).map(h => `<button type="button" role="treeitem" class="prr-nodo prr-var" data-id="${esc(p.id)}" data-tab="${esc(h.id)}" aria-current="${prr.tab === h.id}">
      ${esc(h.nombre)}${htmlPuntoFalta(h.motivos)}${h.n != null ? `<span class="n" title="Códigos">${h.n}</span>` : ''}</button>`).join('')}</div>` : '';
  return `<div role="none"><button type="button" role="treeitem" class="prr-nodo" data-id="${esc(p.id)}" aria-expanded="${abierto}" aria-current="${abierto && !est}">
    <span class="${abierto ? 'font-bold' : ''}">${esc(p.nombre)}</span>${marca}<span class="n" title="Presentaciones">${p.presentaciones || 0}</span></button>${hijos}</div>`;
}

function prrPintarLista() {
  const cont = $prr('prrLista');
  if (!cont) return;
  const foco = document.activeElement && cont.contains(document.activeElement) ? document.activeElement.dataset : null;
  let cuerpo;
  if (prr.errorLista) cuerpo = `<div class="prr-vacio"><p class="text-crit mb-2">No se pudo cargar: ${esc(prr.errorLista)}</p><button type="button" class="${btnCls}" id="prrListaReint">Reintentar</button></div>`;
  else if (!prr.lista) cuerpo = '<div class="prr-vacio"><span class="spin"></span> Cargando…</div>';
  else {
    const filas = filtrarProductosRecetas(prr.lista, prr.q, normTxt);
    cuerpo = !prr.lista.length ? '<div class="prr-vacio">Todavía no hay productos con receta. Creá el primero con “+ Nuevo”.</div>'
      : !filas.length ? '<div class="prr-vacio">Ningún producto coincide.</div>'
      : `<div role="tree" aria-label="Productos">${filas.map(p => htmlNodoProducto(p, p.id === prr.id)).join('')}</div>`;
  }
  const buscador = cont.querySelector('#prrBuscar');
  if (!buscador) {
    cont.innerHTML = `<div class="prr-lista-cab"><input id="prrBuscar" type="search" class="prr-in" style="height:30px" placeholder="Buscar producto…" aria-label="Buscar producto" value="${esc(prr.q)}" autocomplete="off">
      <button type="button" class="${btnPrim} whitespace-nowrap" id="prrNuevoProd">+ Nuevo</button></div><div id="prrArbol"></div>`;
    $prr('prrBuscar').addEventListener('input', e => { prr.q = e.target.value; prrPintarLista(); });
    $prr('prrNuevoProd').onclick = prrNuevoProducto;
    $prr('prrArbol').addEventListener('click', e => {
      const b = e.target.closest('[data-id]');
      if (b) prrElegirProducto(b.dataset.id, b.dataset.tab ? { id: b.dataset.tab } : null);
    });
    $prr('prrArbol').addEventListener('keydown', teclasArbolProd);
  }
  $prr('prrArbol').innerHTML = cuerpo;
  const re = $prr('prrListaReint');
  if (re) re.onclick = prrCargarLista;
  if (foco && foco.id) { // repintar no pierde la posición del teclado
    const sel = `[data-id="${CSS.escape(foco.id)}"]${foco.tab ? `[data-tab="${CSS.escape(foco.tab)}"]` : ':not([data-tab])'}`;
    const b = $prr('prrArbol').querySelector(sel);
    if (b) b.focus();
  }
}
// ↑↓ mueven el foco entre nodos visibles, Home/End a los extremos; Enter/Espacio abren (click nativo del botón).
function teclasArbolProd(e) {
  const nodos = [...$prr('prrArbol').querySelectorAll('.prr-nodo')], i = nodos.indexOf(document.activeElement);
  if (i < 0) return;
  const destino = { ArrowDown: nodos[i + 1], ArrowUp: nodos[i - 1], Home: nodos[0], End: nodos[nodos.length - 1] }[e.key];
  if (destino) { e.preventDefault(); destino.focus(); }
  if (e.key === 'Escape') { e.preventDefault(); $prr('prrBuscar').focus(); }
}

async function prrNuevoProducto() {
  const v = await pedirCampos('Nuevo producto', [{ name: 'nombre', label: 'Nombre (ej. Granola, Pepas)', required: true }], 'Crear'); // precios_produccion.js
  if (!v) return;
  const r = await prrPedir('POST', API_PROD + '/productos', { nombre: v.nombre });
  if (!r.ok) { avisar(r.datos.error || 'No se pudo crear el producto'); return; }
  await prrCargarLista();
  await prrElegirProducto(r.datos.id);
}

if (typeof module === 'object' && module.exports) module.exports = { filtrarProductosRecetas, motivoAdvertenciaProducto };
