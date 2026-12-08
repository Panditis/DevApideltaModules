'use strict';
// Control físico — pestaña Historial (central): días cerrados por sucursal en un rango de fechas.
// Click en una fila → onAbrir(sucursalId, fecha) (la pestaña Panel abre el detalle).
const CFHistorial = (() => {
  const { $, esc, api, toast, fmtFecha, fmtHora } = CF;
  const URL_HIST = '/api/control-fisico/historial';
  const DIAS_DEFAULT = 15;
  const MAX_DIAS = 93; // mismo tope que el backend
  let cont, sucursales, onAbrir;

  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const hace = n => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
  const dias = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);

  const chipDia = e => e === 'cerrado' ? '<span class="cf-chip cf-chip--ok">Aprobado</span>'
    : e === 'error_operativo' ? '<span class="cf-chip cf-chip--crit">Error operativo</span>'
    : `<span class="cf-chip cf-chip--neutro">${esc(e || '—')}</span>`;

  function fila(d) {
    const suc = d.sucursal || {};
    return `<tr class="cursor-pointer" data-suc="${esc(suc.id)}" data-fecha="${esc(d.fecha)}">
      <td><button type="button" class="cf-btn-exp" style="font-size:13px" aria-label="Ver detalle de ${esc(suc.nombre)} del ${esc(fmtFecha(d.fecha))}">${esc(fmtFecha(d.fecha))}</button></td>
      <td>${esc(suc.nombre)}</td><td>${chipDia(d.estado)}</td><td>${esc(d.cerradoPor || '—')}</td>
      <td>${d.cerradoEn ? esc(fmtHora(d.cerradoEn)) : '—'}</td>
      <td class="num">${esc(d.total)}</td><td class="num">${esc(d.ok)}</td><td class="num">${esc(d.conDiferencia)}</td><td class="num">${esc(d.revisadas)}</td></tr>`;
  }

  function pintarTabla(lista) {
    const r = $('hist-resultado');
    if (!lista.length) { r.className = 'cf-vacio'; r.textContent = 'No hay días cerrados en ese rango.'; return; }
    r.className = 'cf-card shadow-fluent';
    r.style.cssText = 'padding:0;overflow-x:auto';
    r.innerHTML = `<table class="cf-tabla"><thead><tr><th>Fecha</th><th>Sucursal</th><th>Estado</th><th>Cerrado por</th><th>Hora</th>
      <th class="num">Productos</th><th class="num">OK</th><th class="num">Con diferencia</th><th class="num">Revisadas</th></tr></thead>
      <tbody>${lista.map(fila).join('')}</tbody></table>`;
  }

  async function buscar() {
    const desde = $('hist-desde').value, hasta = $('hist-hasta').value, suc = $('hist-suc').value;
    const r = $('hist-resultado');
    const falla = msg => { r.className = 'cf-aviso cf-aviso--crit'; r.style.cssText = ''; r.setAttribute('role', 'alert'); r.textContent = msg; };
    if (!desde || !hasta) return toast('Elegí desde y hasta', true);
    if (desde > hasta) return toast('"Desde" no puede ser posterior a "Hasta"', true);
    if (dias(desde, hasta) > MAX_DIAS) return toast(`El rango máximo es de ${MAX_DIAS} días`, true);
    r.className = 'cf-vacio'; r.style.cssText = ''; r.removeAttribute('role'); r.textContent = 'Cargando…';
    try {
      const q = `sucursal=${encodeURIComponent(suc)}&desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`;
      const data = await api(`${URL_HIST}?${q}`);
      pintarTabla(Array.isArray(data && data.dias) ? data.dias : []);
    } catch (e) { falla(e.message); toast(e.message, true); }
  }

  function formulario() {
    cont.innerHTML = `
      <div class="cf-card shadow-fluent"><div class="flex items-end gap-3 flex-wrap">
        <div><label for="hist-suc" class="text-sm text-gris block">Sucursal</label><select id="hist-suc" class="cf-input" style="width:auto">
          <option value="">Todas</option>${sucursales.map(s => `<option value="${esc(s.id)}">${esc(s.nombre)}</option>`).join('')}</select></div>
        <div><label for="hist-desde" class="text-sm text-gris block">Desde</label><input id="hist-desde" type="date" class="cf-input" style="width:auto" value="${hace(DIAS_DEFAULT - 1)}"></div>
        <div><label for="hist-hasta" class="text-sm text-gris block">Hasta</label><input id="hist-hasta" type="date" class="cf-input" style="width:auto" value="${hace(0)}"></div>
        <button type="button" class="cf-btn cf-btn--pri" id="hist-buscar">Buscar</button>
      </div></div>
      <div id="hist-resultado" class="cf-vacio" aria-live="polite"></div>`;
  }

  function abrir(contenedor, listaSucursales, alAbrir) {
    onAbrir = alAbrir; sucursales = listaSucursales;
    if (cont !== contenedor || !$('hist-buscar')) {
      cont = contenedor; formulario();
      cont.addEventListener('click', e => {
        if (e.target.closest('#hist-buscar')) return buscar();
        const tr = e.target.closest('tr[data-suc]');
        if (tr) onAbrir(tr.dataset.suc, tr.dataset.fecha);
      });
    }
    buscar();
  }

  return { abrir, buscar };
})();
