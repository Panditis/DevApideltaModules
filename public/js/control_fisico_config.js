'use strict';
// Control físico — pestaña Configuración (global): cantidad de productos, días de control, fechas
// sin control y preguntas del checklist. Edita una copia local y guarda todo con POST config.
const CFConfig = (() => {
  const { esc, api, toast, fmtFecha } = CF;
  const URL_CONFIG = '/api/control-fisico/config';
  // Lun..Dom → índice de día. Supuesto: 0 = domingo (Date.getDay()).
  const DIAS = [['Lun', 1], ['Mar', 2], ['Mié', 3], ['Jue', 4], ['Vie', 5], ['Sáb', 6], ['Dom', 0]];
  const TODOS_DIAS = [0, 1, 2, 3, 4, 5, 6];
  let cont, sucursales, cfg;

  function html() {
    const dias = Array.isArray(cfg.diasSemana) ? cfg.diasSemana : TODOS_DIAS;
    const sc = (cfg.sinControl || []).map((x, i) => {
      const nom = x.sucursal == null ? 'Todas' : ((sucursales.find(s => String(s.id) === String(x.sucursal)) || {}).nombre || x.sucursal);
      return `<li class="flex items-center gap-3 py-1 border-b border-borde"><span class="tabular-nums">${esc(fmtFecha(x.fecha))}</span><span class="flex-1">${esc(nom)}</span>
        <button type="button" class="cf-btn cf-btn--peligro" data-sc-quitar="${i}">Quitar</button></li>`;
    }).join('') || '<li class="cf-vacio">No hay fechas cargadas.</li>';
    const pr = (cfg.preguntas || []).map((p, i) => `<li class="flex items-center gap-2 py-1">
      <input class="cf-input" data-preg="${i}" value="${esc(p.texto)}" aria-label="Pregunta ${i + 1}">
      <button type="button" class="cf-btn cf-btn--peligro" data-preg-quitar="${i}">Quitar</button></li>`).join('') || '<li class="cf-vacio">No hay preguntas.</li>';
    return `
      <div class="cf-card shadow-fluent"><h3 class="font-bold mb-3">Lista del día</h3>
        <div class="flex items-end gap-6 flex-wrap">
          <div><label for="cfg-cant" class="text-sm text-gris block">Cantidad de productos</label>
            <input id="cfg-cant" class="cf-input cf-input--num" type="number" min="1" max="100" step="1" value="${esc(cfg.cantidad ?? '')}"></div>
          <fieldset><legend class="text-sm text-gris">Días de control</legend>
            <div class="flex gap-3 flex-wrap mt-1">${DIAS.map(([n, v]) => `<label class="flex items-center gap-1 text-sm"><input type="checkbox" data-dia value="${v}" ${dias.includes(v) ? 'checked' : ''}>${n}</label>`).join('')}</div></fieldset>
        </div></div>
      <div class="cf-card shadow-fluent"><h3 class="font-bold mb-2">Fechas sin control (feriados)</h3><ul>${sc}</ul>
        <div class="flex items-end gap-2 flex-wrap mt-3">
          <div><label for="sc-fecha" class="text-sm text-gris block">Fecha</label><input id="sc-fecha" type="date" class="cf-input" style="width:auto"></div>
          <div><label for="sc-suc" class="text-sm text-gris block">Sucursal</label><select id="sc-suc" class="cf-input" style="width:auto"><option value="">Todas</option>
            ${sucursales.map(s => `<option value="${esc(s.id)}">${esc(s.nombre)}</option>`).join('')}</select></div>
          <button type="button" class="cf-btn" id="sc-agregar">Agregar</button></div></div>
      <div class="cf-card shadow-fluent"><h3 class="font-bold mb-2">Preguntas del checklist</h3><ul>${pr}</ul>
        <button type="button" class="cf-btn mt-2" id="preg-agregar">Agregar pregunta</button></div>
      <div><button type="button" class="cf-btn cf-btn--pri" id="cfg-guardar">Guardar configuración</button></div>`;
  }

  // Vuelca lo tipeado en los inputs al objeto local antes de re-renderizar o guardar.
  function leerForm() {
    const cant = cont.querySelector('#cfg-cant').value;
    cfg.cantidad = cant === '' ? null : Number(cant);
    cfg.diasSemana = [...cont.querySelectorAll('[data-dia]:checked')].map(i => Number(i.value));
    cont.querySelectorAll('[data-preg]').forEach(i => { cfg.preguntas[Number(i.dataset.preg)].texto = i.value; });
  }

  function pintar() { cont.innerHTML = html(); }

  async function guardar() {
    leerForm();
    if (cfg.cantidad == null || !Number.isInteger(cfg.cantidad) || cfg.cantidad < 1 || cfg.cantidad > 100) return toast('La cantidad tiene que ser un entero entre 1 y 100', true);
    if (cfg.preguntas.some(p => !p.texto.trim())) return toast('Hay preguntas vacías', true);
    try { cfg = await api(URL_CONFIG, cfg) || cfg; pintar(); toast('Configuración guardada'); }
    catch (e) { toast(e.message, true); }
  }

  function onClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'cfg-guardar') return guardar();
    leerForm();
    if (b.id === 'sc-agregar') {
      const f = document.getElementById('sc-fecha').value;
      if (!f) return toast('Elegí una fecha', true);
      const suc = document.getElementById('sc-suc').value || null;
      if (cfg.sinControl.some(x => x.fecha === f && String(x.sucursal) === String(suc))) return toast('Esa fecha ya está cargada', true);
      cfg.sinControl = [...cfg.sinControl, { fecha: f, sucursal: suc }].sort((a, c) => a.fecha.localeCompare(c.fecha));
    } else if (b.dataset.scQuitar) cfg.sinControl = cfg.sinControl.filter((_, i) => i !== Number(b.dataset.scQuitar));
    else if (b.id === 'preg-agregar') cfg.preguntas = [...cfg.preguntas, { id: 'p' + Date.now().toString(36), texto: '' }];
    else if (b.dataset.pregQuitar) cfg.preguntas = cfg.preguntas.filter((_, i) => i !== Number(b.dataset.pregQuitar));
    else return;
    pintar();
  }

  async function abrir(contenedor, listaSucursales) {
    cont = contenedor; sucursales = listaSucursales;
    cont.innerHTML = '<p class="cf-vacio">Cargando…</p>';
    if (!cont.dataset.listo) { cont.addEventListener('click', onClick); cont.dataset.listo = '1'; }
    try {
      cfg = await api(URL_CONFIG);
      cfg.sinControl = cfg.sinControl || []; cfg.preguntas = cfg.preguntas || [];
      pintar();
    } catch (e) { cont.innerHTML = `<div class="cf-aviso cf-aviso--crit">${esc(e.message)}</div>`; toast(e.message, true); }
  }

  return { abrir };
})();
