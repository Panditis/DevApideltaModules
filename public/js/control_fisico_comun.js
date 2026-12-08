'use strict';
// Control físico — utilidades y render de la tabla de conteo, compartidos por la página de
// sucursal y la del centro de control. Todo texto que viene de Siga pasa por esc().

const CF = (() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // fetch JSON; ante error lanza Error(mensaje del server) con .status y .data (p. ej. 409 faltantes).
  async function api(url, body) {
    const opts = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    let r;
    try { r = await fetch(url, opts); } catch (e) { throw new Error('Sin conexión con el servidor'); }
    let data = null;
    try { data = await r.json(); } catch (e) { /* respuesta sin JSON */ }
    if (r.status === 401) { location.href = '/login'; throw new Error('Sesión vencida'); }
    if (!r.ok) {
      const err = new Error((data && data.error) || `Error ${r.status}`);
      err.status = r.status; err.data = data;
      throw err;
    }
    return data;
  }

  let toastTimer;
  function toast(msg, esError) {
    let t = $('cf-toast');
    if (!t) { t = document.createElement('div'); t.id = 'cf-toast'; document.body.appendChild(t); }
    t.className = 'cf-toast fade-in ' + (esError ? 'cf-toast--err' : 'cf-toast--ok');
    t.setAttribute('role', esError ? 'alert' : 'status');
    t.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), esError ? 7000 : 3000);
  }

  const fmtFecha = f => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(f || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : (f || ''); };
  const fmtHora = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }); };
  const fmtFechaHora = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }); };
  const fmtCant = (n, pesable) => n == null ? '—' : Number(n).toLocaleString('es-AR', pesable ? { minimumFractionDigits: 0, maximumFractionDigits: 3 } : { maximumFractionDigits: 0 });
  const fmtDif = (n, pesable) => n == null ? '—' : (n > 0 ? '+' : '') + fmtCant(n, pesable);
  const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  const ESTADOS = {
    ok: ['cf-chip--ok', 'OK'], pendiente: ['cf-chip--warn', 'Pendiente'], revisada: ['cf-chip--info', 'Revisada'],
    sin_contar: ['cf-chip--neutro', 'Sin contar'], sin_control: ['cf-chip--crit', 'Sin control'],
  };
  const chipEstado = e => { const [c, t] = ESTADOS[e] || ['cf-chip--neutro', e || '—']; return `<span class="cf-chip ${c}">${esc(t)}</span>`; };

  const tieneDif = f => f.diferencia != null && f.diferencia !== 0;
  const resumen = filas => ({
    total: filas.length,
    ok: filas.filter(f => f.estado === 'ok').length,
    conDif: filas.filter(tieneDif).length,
    pendientes: filas.filter(f => f.estado === 'pendiente').length,
    revisadas: filas.filter(f => f.estado === 'revisada').length,
  });

  // Mensajes de chat escritos y no enviados, por idProducto: sobreviven al re-render (p. ej. al tildar el checklist).
  const borradoresObs = new Map();
  document.addEventListener('input', e => {
    const t = e.target;
    if (t && t.tagName === 'TEXTAREA' && t.id.startsWith('msg-')) borradoresObs.set(t.id.slice(4), t.value);
  });

  // ── Chat: no leídos (por navegador), burbujas y refresco en vivo ─────────────
  // lado = quién mira esta página ('sucursal' | 'central'); clave = sucursal-fecha del día que se ve.
  const chatCtx = { lado: 'sucursal', clave: '' };
  const chatContexto = (lado, clave) => { chatCtx.lado = lado; chatCtx.clave = clave; };
  const claveVisto = f => `cf-visto-${chatCtx.clave}-${f.idProducto}`;
  const marcarVisto = f => localStorage.setItem(claveVisto(f), String((f.mensajes || []).length));
  const noLeidos = f => (f.mensajes || []).slice(Number(localStorage.getItem(claveVisto(f)) || 0)).filter(m => m.lado !== chatCtx.lado).length;

  function htmlBadge(f) {
    const n = (f.mensajes || []).length;
    if (!n) return '';
    const nuevos = noLeidos(f);
    return nuevos
      ? ` <span class="cf-chip cf-chip--nuevo" title="Mensajes nuevos">💬 ${nuevos} nuevo${nuevos === 1 ? '' : 's'}</span>`
      : ` <span class="cf-chip cf-chip--info" title="Mensajes">💬 ${n}</span>`;
  }

  // column-reverse: el chat arranca scrolleado al último mensaje sin JS; por eso se pintan del más nuevo al más viejo.
  function htmlMensajes(f) {
    return [...(f.mensajes || [])].reverse().map(m => {
      const central = m.lado === 'central';
      return `<div class="cf-msg ${central ? 'cf-msg--central' : 'cf-msg--suc'}"><div class="cf-msg-quien">${central ? 'Stock e Inventario' : 'Sucursal'} · ${esc(m.usuario)}${m.fecha ? ' · ' + esc(fmtFechaHora(m.fecha)) : ''}</div>${esc(m.texto)}</div>`;
    }).join('') || '<p class="cf-vacio" style="padding:8px">Sin mensajes todavía.</p>';
  }

  // Chat de la fila: sucursal a la derecha, Stock e Inventario a la izquierda.
  function htmlChat(f, id) {
    const borrador = borradoresObs.get(String(f.idProducto)) || '';
    return `<div><strong style="font-size:13px">Conversación</strong>
      <div class="cf-chat" id="chat-${id}" aria-live="polite">${htmlMensajes(f)}</div>
      <div style="display:flex;gap:8px;margin-top:8px;align-items:flex-end">
        <label for="msg-${id}" class="sr-only">Mensaje sobre ${esc(f.nombre)}</label>
        <textarea id="msg-${id}" class="cf-input" rows="2" placeholder="Escribí un mensaje…">${esc(borrador)}</textarea>
        <button type="button" class="cf-btn cf-btn--pri" data-msg="${id}">Enviar</button>
      </div></div>`;
  }

  // Detalle desplegable de una fila: checklist (solo con diferencia) + chat, como fila de la misma tabla.
  function htmlDetalle(f, preguntas, editable, cols) {
    const id = esc(f.idProducto);
    const checks = preguntas.map(p => {
      const t = (f.checklist || {})[p.id];
      const quien = t ? `<small> — ${esc(t.usuario)} · ${esc(fmtHora(t.fecha))}</small>` : '';
      return `<label class="cf-check"><input type="checkbox" data-chk="${id}" data-preg="${esc(p.id)}" ${t ? 'checked' : ''} ${editable ? '' : 'disabled'}>
        <span>${esc(p.texto)}${quien}</span></label>`;
    }).join('') || '<p class="cf-vacio">No hay preguntas configuradas.</p>';
    return `<tr class="detalle"><td colspan="${cols}"><div class="fade-in" style="display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));padding:4px 6px">
      ${tieneDif(f) ? `<div><strong style="font-size:13px">Checklist</strong>${checks}
        ${f.actualizadoPor ? `<p style="font-size:12px;color:#5c5f52;margin-top:6px">Última actualización: ${esc(f.actualizadoPor)} · ${esc(fmtFechaHora(f.actualizadoEn))}</p>` : ''}</div>` : ''}
      ${htmlChat(f, id)}
      </div></td></tr>`;
  }

  // opts: { editable, abiertos:Set, escritos:Map(idProducto→texto tipeado), faltantes:Set,
  //         acciones:fila→html (columna extra al final) }
  // Stock actual de Siga de un producto en una sucursal (central). Negativos en rojo.
  function celdaStock(p, c) {
    const v = p.stocks ? p.stocks[c.id] : null;
    const n = v == null ? 0 : Number(v);
    return `<td class="num"${n < 0 ? ' style="color:#c62828;font-weight:600"' : ''}>${esc(fmtCant(n, p.pesable))}</td>`;
  }

  // Refresco en vivo de los chats cada CHAT_VIVO_MS: trae solo mensajes y parchea burbujas y avisos
  // sin re-render (no pisa lo que se está tipeando). getUrl/getData devuelven null si no hay nada a la vista.
  const CHAT_VIVO_MS = 8000;
  function chatEnVivo(getUrl, getData) {
    setInterval(async () => {
      const url = getUrl(), d = getData();
      if (document.hidden || !url || !d || !d.filas) return;
      let r;
      try { r = await api(url); } catch (e) { return; } // ponytail: un fallo de red se reintenta en el próximo ciclo
      if (getData() !== d) return; // cambió la vista mientras tanto
      for (const f of d.filas) {
        const nuevos = (r.mensajes || {})[f.idProducto] || [];
        if (nuevos.length === (f.mensajes || []).length) continue;
        f.mensajes = nuevos;
        const chat = document.getElementById('chat-' + f.idProducto);
        if (chat) { chat.innerHTML = htmlMensajes(f); marcarVisto(f); }
        const badge = document.getElementById('badge-' + f.idProducto);
        if (badge) badge.innerHTML = htmlBadge(f);
      }
    }, CHAT_VIVO_MS);
  }

  function renderTabla(data, opts) {
    const { editable, abiertos = new Set(), escritos = new Map(), faltantes = new Set(), acciones } = opts;
    const filas = data.filas || [];
    if (!filas.length) return '<p class="cf-vacio">No hay productos en la lista de este día.</p>';
    const stockCols = data.columnasStock || []; // solo viene en la central (?stock=1)
    const cols = (acciones ? 8 : 7) + stockCols.length;
    const filasHtml = filas.map(f => {
      const id = esc(f.idProducto);
      const dif = tieneDif(f);
      const abierto = abiertos.has(String(f.idProducto)); // toda fila se despliega: el chat va en cualquier producto
      if (abierto) marcarVisto(f); // chat a la vista = leído
      const val = escritos.has(String(f.idProducto)) ? escritos.get(String(f.idProducto)) : (f.contada ?? '');
      const cls = dif ? (faltantes.has(String(f.idProducto)) ? 'dif-falta' : 'dif') : '';
      const claseDif = f.diferencia > 0 ? 'cf-dif-pos' : 'cf-dif-neg';
      const tr = `<tr class="${cls}">
        <td><button type="button" class="cf-btn-exp" data-exp="${id}" aria-expanded="${abierto}" aria-label="Ver detalle y conversación de ${esc(f.nombre)}">${abierto ? '▾' : '▸'}</button><span class="plu">${esc(f.plu)}</span></td>
        <td>${esc(f.nombre)}${f.pesable ? ' <span class="cf-chip cf-chip--neutro">kg</span>' : ''}<span id="badge-${id}">${htmlBadge(f)}</span></td>
        <td class="num">${esc(fmtCant(f.stockSistema, f.pesable))}</td>
        <td class="num"><input class="cf-input cf-input--num" type="number" min="0" inputmode="${f.pesable ? 'decimal' : 'numeric'}"
          step="${f.pesable ? '0.001' : '1'}" data-cont="${id}" value="${esc(val)}" ${editable ? '' : 'disabled'} aria-label="Cantidad contada de ${esc(f.nombre)}"></td>
        <td class="num ${dif ? claseDif : ''}">${esc(fmtDif(f.diferencia, f.pesable))}</td>
        <td>${chipEstado(f.estado)}</td>
        ${stockCols.map(c => celdaStock(f, c)).join('')}
        <td>${editable ? `<button type="button" class="cf-btn" data-upd="${id}">Actualizar</button>` : ''}</td>
        ${acciones ? `<td>${acciones(f)}</td>` : ''}</tr>`;
      return tr + (abierto ? htmlDetalle(f, data.preguntas || [], editable, cols) : '');
    }).join('');
    return `<table class="cf-tabla"><thead><tr>
      <th>PLU</th><th>Nombre</th><th class="num">Cant. sistema</th><th class="num">Cant. contada</th>
      <th class="num">Diferencia</th><th>Estado</th>${stockCols.map(c => `<th class="num" title="Stock actual en Siga">${esc(c.nombre)}</th>`).join('')}<th><span class="sr-only">Acción</span></th>${acciones ? '<th><span class="sr-only">Orden</span></th>' : ''}
      </tr></thead><tbody>${filasHtml}</tbody></table>`;
  }

  // Valida el texto tipeado de una fila; devuelve número o lanza Error con mensaje de UI.
  function leerCantidad(f, texto) {
    const n = Number(String(texto).replace(',', '.'));
    if (String(texto).trim() === '' || !isFinite(n) || n < 0) throw new Error(`Cantidad inválida en ${f.nombre}`);
    if (!f.pesable && !Number.isInteger(n)) throw new Error(`${f.nombre}: la cantidad debe ser entera`);
    return n;
  }

  return { $, esc, api, toast, fmtFecha, fmtHora, fmtFechaHora, fmtCant, hoyISO, chipEstado, resumen, renderTabla, celdaStock, leerCantidad, tieneDif, borradoresObs, chatContexto, chatEnVivo };
})();
