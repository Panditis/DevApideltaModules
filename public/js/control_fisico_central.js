'use strict';
// Control físico — centro de control: lista única del día (control_fisico_lista.js), panel por
// sucursal, detalle y configuración global (control_fisico_config.js).
(() => {
  const { $, esc, api, toast, fmtFecha, fmtHora, fmtFechaHora, resumen, renderTabla, leerCantidad } = CF;
  const BASE = '/api/control-fisico';
  const REFRESCO_MS = 30000;
  let panel = null;
  let detalle = null;            // { id, data }
  const abiertos = new Set();
  let timer = null;
  let listaEstado = null;        // antes de 'enviada' las sucursales esperan la lista
  let esAdmin = true;            // si /api/session no responde, queda visible y el 403 sale en el toast
  const escritos = new Map();
  let faltantes = new Set();
  fetch('/api/session').then(r => r.json()).then(s => { if (s && s.user) { esAdmin = !!s.user.esAdmin; if (detalle) renderDetalle(); } }).catch(() => {});

  const editable = d => !!d && d.reabierto === true && d.estado === 'abierto';
  const fecha = () => $('fecha').value || CF.hoyISO();

  function chipSucursal(s) {
    if (s.sinControl) return '<span class="cf-chip cf-chip--neutro">Feriado / sin control</span>';
    if (!s.esDiaControl) return '<span class="cf-chip cf-chip--neutro">No es día de control</span>';
    if (s.estado === 'en_aprobacion') return '<span class="cf-chip cf-chip--warn">En aprobación</span>';
    if (s.estado === 'cerrado') return '<span class="cf-chip cf-chip--ok">Cerrado</span>';
    if (s.estado === 'error_operativo') return '<span class="cf-chip cf-chip--crit">Error operativo</span>';
    if (s.estado === 'esperando_lista') return '<span class="cf-chip cf-chip--neutro">Esperando lista</span>';
    if (s.estado === 'sin_lista') return '<span class="cf-chip cf-chip--neutro">Sin lista</span>';
    return '<span class="cf-chip cf-chip--warn">Abierto</span>';
  }

  // Cierre manual permitido sin conteo; la central lo ve como alerta.
  const sinConteo = s => s.estado === 'cerrado' && !s.contados && s.total > 0;

  function tarjeta(s) {
    const activa = s.esDiaControl && !s.sinControl && s.estado !== 'sin_lista' && s.estado !== 'esperando_lista';
    const dato = (v, l, cls = '') => `<div><div class="text-xl font-bold tabular-nums ${cls}">${esc(v)}</div><div class="text-[11px] uppercase text-gris">${l}</div></div>`;
    return `<button type="button" class="cf-sucursal" data-suc="${esc(s.id)}" aria-label="Ver control de ${esc(s.nombre)}">
      <div class="flex items-center gap-2 mb-2"><strong class="text-base">${esc(s.nombre)}</strong><span class="ml-auto">${chipSucursal(s)}</span></div>
      ${activa ? `<div class="grid grid-cols-4 gap-2">
        ${dato(`${s.contados}/${s.total}`, 'Contados')}${dato(s.ok, 'OK', 'text-ok')}${dato(s.pendientes, 'Pendientes', s.pendientes ? 'text-warn' : '')}
        <div><div class="cf-rev">${esc(s.revisadas)}</div><div class="text-[11px] uppercase font-semibold" style="color:#0958d9">Revisadas</div></div></div>
        <p class="text-xs text-gris mt-2">${s.estado === 'en_aprobacion' && s.enviadoAprobacionEn ? `Enviado: ${esc(fmtHora(s.enviadoAprobacionEn))}` : s.cerradoEn ? `Cierre: ${esc(fmtHora(s.cerradoEn))}` : 'Sin cierre'}</p>
        ${sinConteo(s) ? '<p class="cf-aviso cf-aviso--warn text-xs mt-2">Cerró sin contar ningún producto.</p>' : ''}` : ''}
    </button>`;
  }

  function renderPanel() {
    const cola = panel.sucursales.reduce((a, s) => a + (s.revisadas || 0), 0);
    const vacias = panel.sucursales.filter(sinConteo);
    $('panel').className = 'grid gap-4';
    const esperando = panel.sucursales.filter(s => s.estado === 'en_aprobacion');
    $('panel').innerHTML = `
      ${panel.pendientesAprobacion > 0 ? `<div class="cf-aviso cf-aviso--warn" role="status"><strong>${panel.pendientesAprobacion} sucursal${panel.pendientesAprobacion === 1 ? '' : 'es'} esperando aprobación</strong>${esperando.length ? ': ' + esperando.map(s => esc(s.nombre)).join(', ') : ''}.</div>` : ''}
      ${listaEstado && listaEstado !== 'enviada' ? '<div class="cf-aviso cf-aviso--info" role="status">La lista del día todavía no se envió: las sucursales ven “Esperando lista”. Revisala y enviala desde la pestaña Lista del día.</div>' : ''}
      ${vacias.length ? `<div class="cf-aviso cf-aviso--warn"><strong>Atención:</strong> cerraron el control sin contar ningún producto: ${vacias.map(s => esc(s.nombre)).join(', ')}.</div>` : ''}
      <div class="cf-aviso cf-aviso--info"><strong>${cola}</strong> producto${cola === 1 ? '' : 's'} revisado${cola === 1 ? '' : 's'} para corregir en Siga (cola de correcciones de Stock e Inventario) · ${esc(fmtFecha(panel.fecha))}.</div>
      <div class="grid gap-3" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">${panel.sucursales.map(tarjeta).join('') || '<p class="cf-vacio">No hay sucursales.</p>'}</div>`;
  }

  // Config necesita los nombres de sucursal del panel: lo carga si todavía no está.
  const abrirConfig = async () => { if (!panel) await cargarPanel(true); CFConfig.abrir($('vista-config'), panel ? panel.sucursales : []); };

  async function cargarPanel(silencioso) {
    if (!silencioso) { $('panel').className = 'cf-vacio'; $('panel').textContent = 'Cargando…'; }
    try { panel = await api(`${BASE}/panel?fecha=${encodeURIComponent(fecha())}`); if (panel.lista) listaEstado = panel.lista.estado; renderPanel(); }
    catch (e) { if (!silencioso) { $('panel').className = 'cf-aviso cf-aviso--crit'; $('panel').textContent = e.message; } toast(e.message, true); }
  }

  // ── Detalle de una sucursal ────────────────────────────────────────────────
  function renderDetalle() {
    const d = detalle.data;
    CF.chatContexto('central', `${d.sucursal.id}-${d.fecha}`);
    const r = resumen(d.filas);
    $('vista-detalle').innerHTML = `
      <div class="flex items-center gap-3 flex-wrap">
        <button type="button" class="cf-btn" id="det-volver">← Volver al panel</button>
        <h2 class="text-lg font-bold">${esc(d.sucursal.nombre)} · ${esc(fmtFecha(d.fecha))}</h2>
        ${chipSucursal({ ...d })}
        ${d.estado === 'en_aprobacion' ? `<span class="text-sm text-gris">Enviado por ${esc(d.enviadoAprobacionPor)} el ${esc(fmtFechaHora(d.enviadoAprobacionEn))}</span>` : ''}
        ${d.estado === 'en_aprobacion' ? '<span class="ml-auto flex gap-2"><button type="button" class="cf-btn cf-btn--pri" id="det-aprobar">Aprobar cierre</button><button type="button" class="cf-btn cf-btn--peligro" id="det-rechazar">Rechazar</button></span>' : ''}
        ${d.estado === 'cerrado' ? `<span class="text-sm text-gris">Cerrado por ${esc(d.cerradoPor)} el ${esc(fmtFechaHora(d.cerradoEn))}</span>` : ''}
        ${(d.estado === 'cerrado' || d.estado === 'error_operativo') && esAdmin ? '<button type="button" class="cf-btn ml-auto" id="det-reabrir">Reabrir día</button>' : ''}
        ${(d.columnasStock || []).length ? `<button type="button" class="cf-btn" id="det-stock" aria-pressed="${verStock}">${verStock ? 'Ocultar stocks' : 'Mostrar stocks'}</button>` : ''}
        ${editable(d) ? `<button type="button" class="cf-btn cf-btn--pri ml-auto" id="det-cerrar"${r.pendientes > 0 ? ' disabled' : ''}>Cerrar control</button>` : ''}
      </div>
      ${d.rechazo ? `<div class="cf-aviso cf-aviso--crit" role="status">Rechazo anterior: ${esc(d.rechazo.motivo)} (${esc(d.rechazo.usuario)} · ${esc(fmtFechaHora(d.rechazo.fecha))})</div>` : ''}
      <p class="text-sm font-semibold">${r.total} productos · ${r.ok} OK · ${r.pendientes} pendientes · ${r.revisadas} revisadas</p>
      <div class="cf-card shadow-fluent" style="padding:0;overflow-x:auto">${renderTabla(verStock ? d : { ...d, columnasStock: [] }, { editable: editable(d), abiertos, escritos, faltantes })}</div>`;
  }

  async function abrirSucursal(id) {
    try {
      const d = await api(`${BASE}/hoy?sucursal=${encodeURIComponent(id)}&fecha=${encodeURIComponent(fecha())}&stock=1`);
      if (!detalle || detalle.id !== id || detalle.data.fecha !== d.fecha) { escritos.clear(); CF.borradoresObs.clear(); faltantes = new Set(); }
      detalle = { id, data: d };
      renderDetalle();
      $('vista-panel').hidden = true; $('vista-detalle').hidden = false;
    } catch (e) { toast(e.message, true); }
  }

  function volver() { detalle = null; $('vista-detalle').hidden = true; $('vista-panel').hidden = false; cargarPanel(true); }

  // Ocultar/mostrar columnas de stock de central y sucursales en el detalle (se recuerda en este navegador).
  let verStock = localStorage.getItem('cf-ver-stock') !== '0';
  CF.chatEnVivo(() => (detalle && !$('vista-detalle').hidden ? `${BASE}/mensajes?sucursal=${encodeURIComponent(detalle.id)}&fecha=${encodeURIComponent(fecha())}` : null), () => detalle && detalle.data);

  async function postDia(ruta, body) {
    try { await api(`${BASE}/${ruta}`, { sucursal: detalle.id, fecha: fecha(), ...body }); await abrirSucursal(detalle.id); return true; }
    catch (e) {
      if (e.status === 409 && e.data && Array.isArray(e.data.faltantes)) { faltantes = new Set(e.data.faltantes.map(String)); renderDetalle(); }
      toast(e.message, true); return false;
    }
  }

  async function actualizar(id) {
    const f = detalle.data.filas.find(x => String(x.idProducto) === String(id));
    const txt = escritos.has(String(id)) ? escritos.get(String(id)) : f.contada;
    try {
      if (txt == null || txt === '') throw new Error(`Ingresá la cantidad contada de ${f.nombre}`);
      const contada = leerCantidad(f, txt);
      if (await postDia('actualizar', { items: [{ idProducto: f.idProducto, contada }] })) { escritos.delete(String(id)); renderDetalle(); toast('Producto actualizado'); }
    } catch (e) { toast(e.message, true); }
  }

  async function cerrarDia() {
    const ok = await apdConfirmar('Una vez cerrado, el control del día queda en solo lectura. ¿Cerrar el control del día?', { titulo: 'Cerrar control del día', aceptar: 'Cerrar control' });
    if (!ok) return;
    faltantes = new Set();
    if (await postDia('cerrar', {})) toast('Control cerrado');
  }

  async function aprobar() {
    const ok = await apdConfirmar(`¿Aprobar el cierre de ${detalle.data.sucursal.nombre} del ${fmtFecha(detalle.data.fecha)}? Queda como cierre final en el historial.`, { titulo: 'Aprobar cierre', aceptar: 'Aprobar cierre' });
    if (ok && await postDia('aprobar', {})) toast('Cierre aprobado');
  }

  async function rechazar() {
    const motivo = await apdPedir('Motivo del rechazo (la sucursal lo va a ver):', '', { titulo: 'Rechazar cierre' });
    if (motivo == null || !motivo.trim()) return;
    if (await postDia('rechazar', { motivo: motivo.trim() })) toast('Cierre rechazado: la sucursal puede corregirlo');
  }

  async function reabrir() {
    const ok = await apdConfirmar(`¿Reabrir el control de ${detalle.data.sucursal.nombre} del ${fmtFecha(detalle.data.fecha)}? Solo un administrador puede hacerlo.`, { titulo: 'Reabrir día', aceptar: 'Reabrir' });
    if (!ok) return;
    try { await api(`${BASE}/reabrir`, { sucursal: detalle.id, fecha: fecha() }); toast('Día reabierto'); await abrirSucursal(detalle.id); }
    catch (e) { toast(e.message, true); }
  }

  // ── Eventos ────────────────────────────────────────────────────────────────
  $('panel').addEventListener('click', e => { const b = e.target.closest('[data-suc]'); if (b) abrirSucursal(b.dataset.suc); });
  const det = $('vista-detalle');
  det.addEventListener('input', e => { if (e.target.dataset.cont) escritos.set(e.target.dataset.cont, e.target.value); });
  det.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.cont) { e.preventDefault(); actualizar(e.target.dataset.cont); } });
  det.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.chk) postDia('checklist', { idProducto: t.dataset.chk, preguntaId: t.dataset.preg, marcado: t.checked }).then(ok => { if (!ok) renderDetalle(); });
  });
  det.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'det-volver') volver();
    else if (b.id === 'det-reabrir') reabrir();
    else if (b.id === 'det-cerrar') cerrarDia();
    else if (b.id === 'det-aprobar') aprobar();
    else if (b.id === 'det-rechazar') rechazar();
    else if (b.id === 'det-stock') { verStock = !verStock; localStorage.setItem('cf-ver-stock', verStock ? '1' : '0'); renderDetalle(); }
    else if (b.dataset.upd) actualizar(b.dataset.upd);
    else if (b.dataset.msg) { const texto = $('msg-' + b.dataset.msg).value.trim(); if (texto) { CF.borradoresObs.delete(b.dataset.msg); postDia('mensaje', { idProducto: b.dataset.msg, texto }).then(ok => { if (!ok) CF.borradoresObs.set(b.dataset.msg, texto); }); } }
    else if (b.dataset.exp) { abiertos.has(b.dataset.exp) ? abiertos.delete(b.dataset.exp) : abiertos.add(b.dataset.exp); renderDetalle(); }
  });

  // Historial necesita los nombres de sucursal del panel; click en fila abre el detalle de ese día.
  const abrirHistorial = async () => {
    if (!panel) await cargarPanel(true);
    CFHistorial.abrir($('vista-historial'), panel ? panel.sucursales : [], async (id, f) => {
      $('fecha').value = f; panel = null; detalle = null;
      await abrirSucursal(id);
      mostrarTab('panel');
    });
  };

  const TABS = ['lista', 'panel', 'historial', 'config'];
  let tabActual = 'lista';
  function mostrarTab(cual) {
    tabActual = cual;
    TABS.forEach(t => { const on = t === cual; $('tab-' + t).classList.toggle('on', on); $('tab-' + t).setAttribute('aria-selected', String(on)); });
    $('vista-lista').hidden = cual !== 'lista';
    $('vista-config').hidden = cual !== 'config';
    $('vista-historial').hidden = cual !== 'historial';
    $('vista-panel').hidden = cual !== 'panel' || !!detalle;
    $('vista-detalle').hidden = cual !== 'panel' || !detalle;
    if (cual === 'config') abrirConfig();
    else if (cual === 'historial') abrirHistorial();
    else if (cual === 'panel' && !detalle) cargarPanel(!!panel);
  }
  TABS.forEach(t => $('tab-' + t).addEventListener('click', () => mostrarTab(t)));
  $('fecha').addEventListener('change', () => { detalle = null; panel = null; CFLista.cargar(); mostrarTab(tabActual === 'config' ? 'lista' : tabActual); });
  $('btn-recargar').addEventListener('click', () => {
    if (tabActual === 'lista') CFLista.cargar();
    else if (tabActual === 'panel') (detalle ? abrirSucursal(detalle.id) : cargarPanel());
    else if (tabActual === 'historial') CFHistorial.buscar();
    else abrirConfig();
  });

  $('fecha').value = CF.hoyISO();
  CFLista.iniciar($('lista'), fecha, l => { listaEstado = l.estado; });
  CFLista.cargar();
  // Al enviar la lista, el panel cacheado ya no vale: se recarga al entrar a la pestaña.
  timer = setInterval(() => { if (tabActual === 'panel' && !detalle && !document.hidden) cargarPanel(true); }, REFRESCO_MS);
})();
