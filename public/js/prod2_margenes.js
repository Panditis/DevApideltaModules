// Producción v2 · tab Márgenes del editor de receta / familia: margen de producción de cada código del dueño (base y variantes).
// Consume GET /general filtrado por dueño. El margen de locales es de solo lectura (se cambia en Configuración). Lógica pura en
// prod2_general_modelo.js. Pinta dentro de #p2Margenes; lo monta P.margenes.montar({tipo,id}) desde prod2_recetas.js / prod2_familias.js.
// Usa esc(), confirmar() de precios_comun.js / precios_config.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const { api, genModelo: M, ui: U } = P;
  const el = id => document.getElementById(id);
  const BTN_FILA = 'px-2 py-1 rounded-lg border border-borde bg-white text-xs hover:bg-bg disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-verde';
  let est = { dueno: null, cargando: false, error: null, codigos: [], ivaPct: 0, margenLocales: 25, sigaDisponible: true, filaEst: {}, ocupado: [], aviso: null };
  let token = 0; // descarta respuestas de una carga vieja (cambio de dueño mientras se cargaba)
  const setEst = parche => { est = { ...est, ...parche }; };
  const codigo = plu => est.codigos.find(c => c.plu === plu);
  const marcarFila = (plu, msg) => setEst({ filaEst: { ...est.filaEst, [plu]: msg } });
  const kg = c => c.venta === 'kg';
  const montoKg = (c, n) => (n == null ? '—' : `${M.dinero(n)}${kg(c) ? ' /kg' : ''}`);

  // ── vista ──────────────────────────────────────────────────────────────────────────────────────
  function celdaMargen(c) {
    const msg = est.filaEst[c.plu];
    const clase = msg && msg.tipo === 'error' ? 'text-crit' : (msg && msg.tipo === 'ok' ? 'text-ok' : 'text-gris');
    return `<label for="p2m-m-${esc(c.plu)}" class="sr-only">Margen de producción del PLU ${esc(c.plu)}, en porcentaje</label>
      <input id="p2m-m-${esc(c.plu)}" data-mp="${esc(c.plu)}" type="text" inputmode="decimal" value="${esc(c.margenProduccion == null ? '' : c.margenProduccion)}" placeholder="—" autocomplete="off" aria-describedby="p2m-c-${esc(c.plu)} p2m-e-${esc(c.plu)}" class="w-20 text-right tabular-nums ${U.INPUT}"${est.ocupado.includes(c.plu) ? ' disabled' : ''}>
      <span id="p2m-e-${esc(c.plu)}" data-mp-error="${esc(c.plu)}" role="${msg && msg.tipo === 'error' ? 'alert' : 'status'}" class="block text-[11px] min-h-[1rem] ${clase}">${msg ? esc(msg.texto) : ''}</span>
      <span id="p2m-c-${esc(c.plu)}" data-mp-calc="${esc(c.plu)}" class="block text-[11px] text-gris tabular-nums">${textoCalculado(c, c.margenProduccion == null ? '' : String(c.margenProduccion))}</span>`;
  }

  // «Precio calculado $ X» y la diferencia vs SIGA (en vivo mientras se tipea). Texto plano: se escapa al usarlo.
  function textoCalculado(c, txt) {
    const precio = M.precioProduccionVivo(c, txt, est.margenLocales, est.ivaPct);
    if (precio == null) return '';
    const dif = M.diferencia(precio, c.precioSiga);
    return esc(`Precio calculado ${montoKg(c, precio)}${dif ? ` · ${M.textoDif(dif)} vs SIGA` : ''}`);
  }

  function acciones(c) {
    const off = est.ocupado.includes(c.plu) || c.costoVenta == null || c.precioSiga == null;
    const tip = c.precioSiga == null ? 'Este código no tiene precio de venta en SIGA' : (c.costoVenta == null ? 'Falta costo' : 'Calcula el margen de producción para llegar al precio de SIGA');
    return `<button type="button" data-mp-igualar="${esc(c.plu)}" title="${esc(tip)}" class="${BTN_FILA}"${off ? ' disabled' : ''}>Igualar a SIGA</button>`;
  }

  function fila(c) {
    return `<tr data-mp-fila="${esc(c.plu)}" class="hover:bg-bg/60">
      <th scope="row" class="${U.TD} text-left font-semibold tabular-nums">${esc(c.plu)}</th>
      <td class="${U.TD}">${esc(c.nombre || '—')}<span class="block text-[11px] text-gris">${esc(M.tipoTexto(c))}</span></td>
      <td class="${U.TD} text-right tabular-nums">${esc(montoKg(c, c.costoVenta))}</td>
      <td class="${U.TD} text-right">${celdaMargen(c)}</td>
      <td class="${U.TD} text-right tabular-nums">${esc(M.pct(est.margenLocales))}</td>
      <td class="${U.TD} text-right tabular-nums">${esc(montoKg(c, c.precioSiga))}</td>
      <td class="${U.TD}">${acciones(c)}</td></tr>`;
  }

  function cuerpo() {
    if (est.cargando) return '<p class="p-6 text-sm text-gris">Cargando márgenes…</p>';
    if (est.error) return `<div class="p-3">${U.aviso('error', est.error)}<button type="button" data-mp-reintentar class="${U.BTN_SEC} mt-2">Reintentar</button></div>`;
    if (!est.codigos.length) return '<p class="p-6 text-sm text-gris">Todavía no hay códigos cargados. Crealos en la pestaña Códigos.</p>';
    const cab = [['PLU', ''], ['Producto', ''], ['Costo de la presentación', 'text-right'], ['Margen de producción', 'text-right'], ['Margen de locales', 'text-right'], ['Precio de venta (SIGA)', 'text-right'], ['Acciones', '']]
      .map(([t, a]) => `<th scope="col" class="${U.TH} ${a} whitespace-nowrap">${t}</th>`).join('');
    return `<div class="overflow-x-auto"><table class="w-full text-sm"><caption class="sr-only">Márgenes de producción de los códigos</caption><thead><tr>${cab}</tr></thead><tbody>${est.codigos.map(fila).join('')}</tbody></table></div>`;
  }

  function pintar() {
    const raiz = el('p2Margenes');
    if (!raiz) return;
    const banner = !est.sigaDisponible && !est.cargando ? '<div class="mb-3">' + U.aviso('warn', 'No se pudo leer SIGA: no se muestran los precios de SIGA ni se puede igualar a SIGA por ahora.') + '</div>' : '';
    const aviso = est.aviso ? `<div class="mb-3">${U.aviso(est.aviso.tipo, est.aviso.texto)}</div>` : '';
    raiz.innerHTML = `<p class="text-xs text-gris mb-3 max-w-3xl">El precio se calcula sumando el margen de producción y el de locales sobre el costo. No puede superar el precio de SIGA. Enter o salir del campo guarda.</p>${banner}${aviso}${cuerpo()}`;
  }

  function pintarFila(plu, refoco = false) {
    const c = codigo(plu);
    const tr = [...document.querySelectorAll('[data-mp-fila]')].find(n => n.dataset.mpFila === plu);
    if (!c || !tr) return;
    tr.insertAdjacentHTML('beforebegin', fila(c));
    tr.remove();
    if (refoco) { const i = document.getElementById(`p2m-m-${plu}`); if (i) { i.focus(); i.select(); } }
  }

  // ── carga ──────────────────────────────────────────────────────────────────────────────────────
  async function traer(dueno) {
    const d = await api.general.listar();
    if (!est.dueno || est.dueno.tipo !== dueno.tipo || est.dueno.id !== dueno.id) return false;
    setEst({ codigos: M.filtrarPorDueno(d.codigos, dueno), ivaPct: d.ivaPct, margenLocales: d.margenLocales == null ? 25 : d.margenLocales, sigaDisponible: d.sigaDisponible !== false, cargando: false, error: null });
    return true;
  }
  async function cargar(mostrarCarga) {
    const yo = ++token;
    const dueno = est.dueno;
    if (mostrarCarga) { setEst({ cargando: true, error: null }); pintar(); }
    try { await traer(dueno); } catch (err) { if (yo === token) setEst({ cargando: false, error: api.mensajeCodigo(err) }); }
    if (yo === token) pintar();
  }

  /** @param {{tipo:string, id:string|null}} d dueño del editor abierto */
  function montar(d) {
    if (!el('p2Margenes')) return;
    if (!d.id) { el('p2Margenes').innerHTML = `<p class="p-6 text-sm text-gris">Guardá la ${d.tipo === 'familia' ? 'familia' : 'receta'} primero para ver y editar los márgenes de sus códigos.</p>`; return; }
    est = { ...est, dueno: { tipo: d.tipo, id: d.id }, codigos: [], filaEst: {}, ocupado: [], aviso: null, error: null };
    cargar(true);
  }

  // ── acciones ───────────────────────────────────────────────────────────────────────────────────
  async function fallar(plu, err) {
    const texto = api.mensajeCodigo(err);
    if (api.esConflictoVersion(err)) { // otra persona lo cambió: se recarga y se avisa
      try { await traer(est.dueno); } catch (_e) { /* queda la lista anterior */ }
      marcarFila(plu, null);
      setEst({ aviso: { tipo: 'warn', texto } });
      return pintar();
    }
    marcarFila(plu, { tipo: 'error', texto });
  }

  async function accionFila(plu, textoOk, fn, refoco = false) {
    if (est.ocupado.includes(plu)) return;
    setEst({ ocupado: [...est.ocupado, plu], aviso: null });
    marcarFila(plu, { tipo: 'info', texto: 'Guardando…' });
    pintarFila(plu);
    try {
      await fn(codigo(plu));
      await traer(est.dueno);
      marcarFila(plu, { tipo: 'ok', texto: textoOk });
    } catch (err) { await fallar(plu, err); }
    setEst({ ocupado: est.ocupado.filter(p => p !== plu) });
    if (est.aviso) return pintar();
    pintarFila(plu, refoco);
  }

  function guardarMargen(plu, txt, refoco) {
    const c = codigo(plu);
    if (!c || est.ocupado.includes(plu)) return;
    const m = M.parsearMargen(txt);
    if (!m.ok) { marcarFila(plu, { tipo: 'error', texto: m.error }); return pintarFila(plu, true); }
    const chk = M.chequearSigaProduccion(c, txt, est.margenLocales, est.ivaPct);
    if (chk.supera) { marcarFila(plu, { tipo: 'error', texto: chk.texto }); return pintarFila(plu, true); } // no se manda al servidor
    if (m.valor === c.margenProduccion) { marcarFila(plu, null); return pintarFila(plu, refoco); }
    return accionFila(plu, 'Guardado', x => api.general.margenProduccion(plu, m.valor, x.actualizado), refoco);
  }

  async function igualar(plu) {
    const c = codigo(plu);
    if (!c) return;
    const ok = await confirmar(`Igualar el PLU ${plu} a SIGA: se calcula el margen de producción una sola vez para que el precio final sea ${montoKg(c, c.precioSiga)} (con el margen de locales de ${M.pct(est.margenLocales)}). Después el margen queda fijo: si cambia el costo, el precio se mueve. ¿Igualar?`, { textoOk: 'Igualar a SIGA' });
    if (ok) accionFila(plu, 'Margen igualado a SIGA', x => api.general.igualarProduccion(plu, x.actualizado));
  }

  // Mientras se tipea: precio calculado en vivo y marca de inválido si supera SIGA (sin tocar el input).
  function alEscribir(t) {
    const plu = t.dataset.mp;
    const c = codigo(plu);
    if (!c) return;
    const chk = M.chequearSigaProduccion(c, t.value, est.margenLocales, est.ivaPct);
    const calc = document.getElementById(`p2m-c-${plu}`);
    const err = document.getElementById(`p2m-e-${plu}`);
    if (calc) calc.innerHTML = textoCalculado(c, t.value);
    if (chk.supera) t.setAttribute('aria-invalid', 'true'); else t.removeAttribute('aria-invalid');
    if (err) { err.textContent = chk.supera ? chk.texto : ''; err.className = `block text-[11px] min-h-[1rem] ${chk.supera ? 'text-crit' : 'text-gris'}`; err.setAttribute('role', chk.supera ? 'alert' : 'status'); }
  }

  let enlazado = false;
  function iniciar() {
    const raiz = el('p2Detalle');
    if (enlazado || !raiz) return;
    enlazado = true;
    raiz.addEventListener('input', ev => { if (ev.target.dataset && ev.target.dataset.mp) alEscribir(ev.target); });
    raiz.addEventListener('change', ev => { if (ev.target.dataset && ev.target.dataset.mp) guardarMargen(ev.target.dataset.mp, ev.target.value, false); });
    raiz.addEventListener('keydown', ev => {
      const plu = ev.target.dataset && ev.target.dataset.mp;
      if (!plu || !['Enter', 'Escape'].includes(ev.key)) return;
      ev.preventDefault();
      if (ev.key === 'Enter') return guardarMargen(plu, ev.target.value, true);
      marcarFila(plu, null); // Escape: vuelve al valor guardado
      pintarFila(plu, true);
    });
    raiz.addEventListener('click', ev => {
      const b = ev.target.closest('[data-mp-igualar],[data-mp-reintentar]');
      if (!b) return;
      if (b.dataset.mpIgualar) igualar(b.dataset.mpIgualar); else cargar(true);
    });
  }
  iniciar();

  P.margenes = { montar };
})();
