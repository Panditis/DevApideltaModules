'use strict';
// Control físico — sección "Lista del día" del centro: una lista única para todas las sucursales.
// Borrador editable (agregar/quitar/regenerar) hasta "Enviar a todas las sucursales".
const CFLista = (() => {
  const { $, esc, api, toast, fmtFecha, fmtHora } = CF;
  const BASE = '/api/control-fisico';
  const BUSQUEDA_MIN = 2, DEBOUNCE_MS = 300;
  let cont, getFecha, onCambio, lista = null, debounce;

  const borrador = () => !!lista && lista.estado === 'borrador';

  function estadoHtml(l) {
    if (l.estado === 'enviada') return `<span class="cf-chip cf-chip--ok">Enviada a las ${esc(fmtHora(l.enviadaEn))} por ${esc(l.enviadaPor)}</span>`;
    if (l.estado === 'borrador') return '<span class="cf-chip cf-chip--warn">Borrador</span>';
    const why = l.sinControl ? 'Fecha sin control' : (!l.esDiaControl ? 'No es día de control' : 'Sin control');
    return `<span class="cf-chip cf-chip--neutro">${why}</span>`;
  }

  function motivo(p) {
    if (p.origen === 'negativo') return `Negativo en ${esc(p.sucursalesNegativas)} sucursal${p.sucursalesNegativas === 1 ? '' : 'es'} (total ${esc(CF.fmtCant(p.negativoTotal, p.pesable))})`;
    return p.origen === 'azar' ? 'Azar' : 'Asignado';
  }

  function tabla(l) {
    if (!l.productos.length) return '<p class="cf-vacio">La lista no tiene productos.</p>';
    const cols = l.columnasStock || [];
    const filas = l.productos.map(p => `<tr><td><span class="plu">${esc(p.plu)}</span></td>
      <td>${esc(p.nombre)}${p.pesable ? ' <span class="cf-chip cf-chip--neutro">kg</span>' : ''}</td>
      ${cols.map(c => CF.celdaStock(p, c)).join('')}<td>${motivo(p)}</td>
      ${borrador() ? `<td><button type="button" class="cf-btn cf-btn--peligro" data-quitar="${esc(p.idProducto)}" aria-label="Quitar ${esc(p.nombre)} de la lista">Quitar</button></td>` : ''}</tr>`).join('');
    const ths = cols.map(c => `<th class="num" title="Stock actual en Siga">${esc(c.nombre)}</th>`).join('');
    return `<div style="overflow-x:auto"><table class="cf-tabla"><thead><tr><th>PLU</th><th>Nombre</th>${ths}<th>Motivo</th>${borrador() ? '<th><span class="sr-only">Acción</span></th>' : ''}</tr></thead><tbody>${filas}</tbody></table></div>
      ${cols.length ? '' : '<p class="text-xs text-gris mt-2">No se pudo leer el stock de Siga.</p>'}`;
  }

  function render() {
    const l = lista;
    cont.innerHTML = `
      <div class="cf-card shadow-fluent">
        <div class="flex items-center gap-3 flex-wrap">
          <h2 class="text-lg font-bold">Lista del día · ${esc(fmtFecha(l.fecha))}</h2>${estadoHtml(l)}
          <span class="text-sm text-gris">${l.productos.length} de ${esc(l.cantidad)} productos</span>
          <div class="ml-auto flex items-center gap-2 flex-wrap">
            ${borrador() ? '<button type="button" class="cf-btn" id="lst-regenerar">Regenerar propuesta</button>' : ''}
            ${l.estado === 'borrador' ? `<button type="button" class="cf-btn cf-btn--pri" id="lst-enviar"${l.puedeEnviar ? '' : ' disabled'}>Enviar a todas las sucursales</button>` : ''}
          </div>
        </div>
        ${l.estado === 'borrador' && !l.puedeEnviar && l.motivoNoEnvio ? `<p class="cf-aviso cf-aviso--warn mt-3" role="status">${esc(l.motivoNoEnvio)}</p>` : ''}
        ${l.estado === 'enviada' ? '<p class="text-sm text-gris mt-2">Las sucursales controlan hasta las 13:00. La lista ya no se puede modificar.</p>' : ''}
      </div>
      <div class="cf-card shadow-fluent" style="padding:0;overflow-x:auto">${tabla(l)}</div>
      ${borrador() ? `<div class="cf-card shadow-fluent"><h3 class="font-bold mb-2">Agregar productos</h3>
        <label for="lst-buscar" class="text-sm text-gris block">Buscar por PLU o nombre</label>
        <input id="lst-buscar" type="search" class="cf-input" autocomplete="off" style="max-width:420px">
        <div id="lst-resultados" class="mt-2" aria-live="polite"></div></div>` : ''}`;
  }

  function setLista(l, silencioso) { lista = l; render(); if (!silencioso) onCambio(l); }

  async function cargar() {
    cont.className = 'cf-vacio'; cont.textContent = 'Cargando…';
    try { cont.className = 'grid gap-4'; setLista(await api(`${BASE}/lista?fecha=${encodeURIComponent(getFecha())}`)); }
    catch (e) { cont.className = 'cf-aviso cf-aviso--crit'; cont.textContent = e.message; toast(e.message, true); }
  }

  async function postLista(ruta, body, ok) {
    try { setLista(await api(`${BASE}/${ruta}`, { fecha: getFecha(), ...body })); if (ok) toast(ok); return true; }
    catch (e) { toast(e.message, true); return false; }
  }

  function buscar(q) {
    clearTimeout(debounce);
    const res = $('lst-resultados');
    if (q.trim().length < BUSQUEDA_MIN) { res.innerHTML = ''; return; }
    debounce = setTimeout(async () => {
      res.innerHTML = '<p class="cf-vacio">Buscando…</p>';
      try {
        const r = await api(`${BASE}/buscar-producto?q=${encodeURIComponent(q.trim())}`);
        const estan = new Set(lista.productos.map(p => String(p.idProducto)));
        res.innerHTML = r.length ? `<ul>${r.map(p => `<li class="flex items-center gap-3 py-1 border-b border-borde">
          <span style="min-width:70px;font:12.5px ui-monospace,Consolas,monospace;color:#5c5f52">${esc(p.plu)}</span><span class="flex-1">${esc(p.nombre)}</span>
          ${estan.has(String(p.idProducto)) ? '<span class="cf-chip cf-chip--neutro">En la lista</span>'
            : `<button type="button" class="cf-btn" data-agregar="${esc(p.idProducto)}" aria-label="Agregar ${esc(p.nombre)}">Agregar</button>`}</li>`).join('')}</ul>`
          : '<p class="cf-vacio">Sin resultados.</p>';
      } catch (e) { res.innerHTML = ''; toast(e.message, true); }
    }, DEBOUNCE_MS);
  }

  async function agregar(id) {
    const q = $('lst-buscar').value;
    if (await postLista('asignar', { idProducto: id }, 'Producto agregado')) { $('lst-buscar').value = q; buscar(q); $('lst-buscar').focus(); }
  }

  async function quitar(id) {
    const p = lista.productos.find(x => String(x.idProducto) === id);
    if (await apdConfirmar(`¿Quitar "${p ? p.nombre : ''}" de la lista?`, { titulo: 'Quitar producto', aceptar: 'Quitar', peligro: true })) postLista('quitar', { idProducto: id }, 'Producto quitado');
  }

  async function regenerar() {
    if (await apdConfirmar('Se descarta la lista actual (incluidos los productos agregados a mano) y se arma una propuesta nueva. ¿Regenerar?', { titulo: 'Regenerar propuesta', aceptar: 'Regenerar' })) postLista('lista/regenerar', {}, 'Propuesta regenerada');
  }

  async function enviar() {
    const n = lista.productos.length;
    if (!await apdConfirmar(`Se enviará la lista de ${n} producto${n === 1 ? '' : 's'} a todas las sucursales y arranca el horario de control (cierra a las 13:00). Después no se puede modificar. ¿Enviar?`, { titulo: 'Enviar a todas las sucursales', aceptar: 'Enviar' })) return;
    await postLista('lista/enviar', {}, 'Lista enviada a todas las sucursales');
  }

  function iniciar(contenedor, fechaFn, cambioFn) {
    cont = contenedor; getFecha = fechaFn; onCambio = cambioFn;
    cont.addEventListener('input', e => { if (e.target.id === 'lst-buscar') buscar(e.target.value); });
    cont.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'lst-regenerar') regenerar();
      else if (b.id === 'lst-enviar') enviar();
      else if (b.dataset.agregar) agregar(b.dataset.agregar);
      else if (b.dataset.quitar) quitar(b.dataset.quitar);
    });
  }

  return { iniciar, cargar };
})();
