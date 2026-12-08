'use strict';
// Control físico — página de sucursal. El server usa la sucursal del usuario (sin selector).
(() => {
  const { $, esc, api, toast, fmtFecha, fmtHora, fmtFechaHora, resumen, renderTabla, leerCantidad } = CF;
  const BASE = '/api/control-fisico';
  let data = null;
  const abiertos = new Set();
  const escritos = new Map();
  let faltantes = new Set();

  const editable = d => !!d && d.estado === 'abierto' && d.enHorario;
  const porId = id => data.filas.find(f => String(f.idProducto) === String(id));

  function avisos(d) {
    const a = [];
    const add = (tipo, txt) => a.push(`<div class="cf-aviso cf-aviso--${tipo}" role="${tipo === 'crit' ? 'alert' : 'status'}">${txt}</div>`);
    if (d.sinControl) add('info', 'Hoy no hay control (feriado o día sin control).');
    else if (!d.esDiaControl) add('info', `Hoy no es día de control para esta sucursal.${d.proximoDiaControl ? ` Próximo día de control: <strong>${esc(fmtFecha(d.proximoDiaControl))}</strong>.` : ''}`);
    else if (d.estado === 'en_aprobacion') add('info', `Enviado a aprobación por <strong>${esc(d.enviadoAprobacionPor)}</strong> a las ${esc(fmtHora(d.enviadoAprobacionEn))}. Stock e Inventario lo está revisando.`);
    else if (d.estado === 'cerrado') add('info', `Aprobado por <strong>${esc(d.cerradoPor)}</strong> el ${esc(fmtFechaHora(d.cerradoEn))}. Solo lectura.`);
    else if (d.estado === 'error_operativo') add('crit', 'Error operativo: falta de control. El día se cerró sin control realizado.');
    else if (d.estado === 'esperando_lista') add('warn', 'Stock e Inventario todavía no envió la lista de hoy. Cuando la envíe vas a poder cargar el control.');
    else if (d.estado === 'sin_lista') add('warn', 'Todavía no hay lista de productos para hoy.');
    else if (!d.enHorario) add('warn', 'Fuera de horario: la carga está habilitada hasta las 13:00.');
    if (editable(d) && d.rechazo) add('crit', `Stock e Inventario rechazó el cierre: ${esc(d.rechazo.motivo)} (${esc(d.rechazo.usuario)} · ${esc(fmtHora(d.rechazo.fecha))}). Corregí y volvé a enviar.`);
    if (editable(d)) {
      const n = resumen(d.filas).pendientes;
      if (n > 0) add('warn', `Faltan revisar ${n} diferencia${n === 1 ? '' : 's'} para poder enviar a aprobación.`);
    }
    $('avisos').innerHTML = a.join('');
  }

  function render() {
    const d = data;
    CF.chatContexto('sucursal', `${d.sucursal ? d.sucursal.id : ''}-${d.fecha}`);
    $('sucursal-nombre').textContent = d.sucursal ? d.sucursal.nombre : '';
    $('titulo-dia').textContent = `Control del día · ${fmtFecha(d.fecha)}`;
    const r = resumen(d.filas);
    $('resumen').textContent = `${r.total} productos · ${r.ok} OK · ${r.conDif} con diferencia`;
    avisos(d);
    const ed = editable(d);
    $('btn-todo').disabled = !ed || !d.filas.length;
    $('btn-cerrar').disabled = !ed || r.pendientes > 0;
    $('tabla').className = '';
    $('tabla').innerHTML = renderTabla(d, { editable: ed, abiertos, escritos, faltantes });
  }

  function setData(d) { data = d; render(); }
  CF.chatEnVivo(() => (data && data.filas && data.filas.length ? `${BASE}/mensajes` : null), () => data);

  async function cargar() {
    try { setData(await api(`${BASE}/hoy`)); }
    catch (e) { $('tabla').className = 'cf-aviso cf-aviso--crit'; $('tabla').textContent = e.message; toast(e.message, true); }
  }

  async function post(ruta, body) {
    try { setData(await api(`${BASE}/${ruta}`, body)); return true; }
    catch (e) { toast(e.message, true); return false; }
  }

  async function actualizar(ids) {
    const items = [];
    try {
      for (const id of ids) {
        const f = porId(id);
        const txt = escritos.has(String(id)) ? escritos.get(String(id)) : f.contada;
        if (txt == null || txt === '') { if (ids.length === 1) throw new Error(`Ingresá la cantidad contada de ${f.nombre}`); continue; }
        items.push({ idProducto: f.idProducto, contada: leerCantidad(f, txt) });
      }
    } catch (e) { return toast(e.message, true); }
    if (!items.length) return toast('No hay cantidades para actualizar', true);
    if (await post('actualizar', { items })) {
      items.forEach(i => escritos.delete(String(i.idProducto)));
      render();
      toast(`${items.length} producto${items.length === 1 ? '' : 's'} actualizado${items.length === 1 ? '' : 's'}`);
    }
  }

  async function cerrar() {
    const ok = await apdConfirmar('Stock e Inventario va a revisar el control del día. Mientras lo revisa queda en solo lectura; si lo rechaza, podés corregirlo y volver a enviarlo. ¿Enviar a aprobación?', { titulo: 'Enviar a aprobación', aceptar: 'Enviar a aprobación' });
    if (!ok) return;
    try { faltantes = new Set(); setData(await api(`${BASE}/cerrar`, {})); toast('Enviado a aprobación'); }
    catch (e) {
      if (e.status === 409 && e.data && Array.isArray(e.data.faltantes)) { faltantes = new Set(e.data.faltantes.map(String)); render(); }
      toast(e.message, true);
    }
  }

  const tabla = $('tabla');
  tabla.addEventListener('input', e => { if (e.target.dataset.cont) escritos.set(e.target.dataset.cont, e.target.value); });
  tabla.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.cont) { e.preventDefault(); actualizar([e.target.dataset.cont]); } });
  tabla.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.chk) post('checklist', { idProducto: t.dataset.chk, preguntaId: t.dataset.preg, marcado: t.checked }).then(ok => { if (!ok) render(); });
  });
  tabla.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.upd) actualizar([b.dataset.upd]);
    else if (b.dataset.exp) { abiertos.has(b.dataset.exp) ? abiertos.delete(b.dataset.exp) : abiertos.add(b.dataset.exp); render(); }
    else if (b.dataset.msg) { const texto = $('msg-' + b.dataset.msg).value.trim(); if (texto) post('mensaje', { idProducto: b.dataset.msg, texto }).then(ok => { if (ok) { CF.borradoresObs.delete(b.dataset.msg); render(); } }); }
  });
  $('btn-todo').addEventListener('click', () => actualizar(data.filas.map(f => f.idProducto)));
  $('btn-cerrar').addEventListener('click', cerrar);

  cargar();
})();
