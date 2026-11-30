// Producción v2 · controlador de la Vista general: todos los códigos con margen, precio y estado.
// Estado inmutable (`est` se reemplaza entero). La cáscara (tolerancia y filtros) se pinta una vez; la tabla se repinta
// al filtrar/ordenar y, tras una acción sobre un código, solo esa fila (así no se pierde lo que se tipea en otra).
// Usa esc(), confirmar() de precios_comun.js / precios_config.js. Lo abre prod2_familias.js (P.general.abrir).
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const { api, genModelo: M, genVista: V } = P;
  const el = id => document.getElementById(id);
  const q = sel => el('p2General').querySelector(sel);
  let est = {
    cargando: true, error: null, codigos: [], ivaPct: 0, tolerancia: null, redondeo: null, sigaDisponible: true,
    filtro: { texto: '', tipo: '', dueno: '', estado: '', venta: '' }, orden: { col: 'estado', dir: 'asc' },
    expandidos: [], filaEst: {}, ocupado: [],
  };
  const setEst = parche => { est = { ...est, ...parche }; };
  const codigo = plu => est.codigos.find(c => c.plu === plu);
  const visibles = () => M.ordenar(M.filtrar(est.codigos, est.filtro), est.orden);
  const marcarFila = (plu, msg) => setEst({ filaEst: { ...est.filaEst, [plu]: msg } });

  // ── pintado ────────────────────────────────────────────────────────────────────────────────────
  function pintarCuenta() {
    q('[data-gen=cuenta]').innerHTML = est.cargando || est.error ? '' : V.cuenta(M.contar(est.codigos), visibles().length);
  }
  function pintarAviso(aviso) {
    const banner = !est.sigaDisponible && !est.cargando ? V.bannerSiga() : '';
    q('[data-gen=aviso]').innerHTML = banner + (aviso ? P.ui.aviso(aviso.tipo, aviso.texto) : '');
  }
  function pintarTabla() {
    const foco = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.genOrden : null;
    q('[data-gen=tabla]').innerHTML = V.tabla(est, visibles());
    q('#p2g-dueno').innerHTML = V.opcionesDueno(est.codigos, est.filtro.dueno);
    pintarCuenta();
    if (foco) { const b = q(`[data-gen-orden="${foco}"]`); if (b) b.focus(); }
  }
  // Una fila = dos <tr> como mucho (la fila y su detalle de motivos).
  function pintarFila(plu, refoco = false) {
    const c = codigo(plu);
    const filas = [...el('p2General').querySelectorAll('[data-gen-fila]')].filter(n => n.dataset.genFila === plu);
    if (!c || !filas.length) return;
    filas[0].insertAdjacentHTML('beforebegin', V.fila(c, est));
    filas.forEach(n => n.remove());
    pintarCuenta();
    if (refoco) { const i = q(`[data-gen-margen="${plu}"]`); if (i) { i.focus(); i.select(); } }
  }

  // ── carga ──────────────────────────────────────────────────────────────────────────────────────
  async function traer() {
    const d = await api.general.listar();
    setEst({ codigos: d.codigos, ivaPct: d.ivaPct, tolerancia: d.tolerancia, redondeo: d.redondeo, sigaDisponible: d.sigaDisponible !== false, cargando: false, error: null });
  }
  async function cargar(mostrarCarga) {
    if (mostrarCarga) { setEst({ cargando: true, error: null }); pintarTabla(); }
    try { await traer(); } catch (err) { setEst({ cargando: false, error: api.mensajeCodigo(err) }); }
    const t = q('#p2g-tol');
    if (t && est.tolerancia != null && document.activeElement !== t) t.value = String(est.tolerancia);
    const r = q('#p2g-red');
    if (r && est.redondeo != null && document.activeElement !== r) r.value = String(est.redondeo);
    pintarAviso(null);
    pintarTabla();
  }

  // ── acciones sobre un código ───────────────────────────────────────────────────────────────────
  async function accionFila(plu, textoOk, fn, { refoco = false } = {}) {
    if (est.ocupado.includes(plu)) return;
    setEst({ ocupado: [...est.ocupado, plu] });
    marcarFila(plu, { tipo: 'info', texto: 'Guardando…' });
    pintarFila(plu);
    try {
      await fn(codigo(plu));
      await traer();
      marcarFila(plu, { tipo: 'ok', texto: textoOk });
    } catch (err) { await fallar(plu, err); }
    setEst({ ocupado: est.ocupado.filter(p => p !== plu) });
    pintarFila(plu, refoco);
    pintarAviso(null);
  }

  async function fallar(plu, err) {
    const texto = api.mensajeCodigo(err);
    if (api.esConflictoVersion(err)) { // otra persona lo cambió: se recarga todo y se avisa
      try { await traer(); } catch (_e) { /* queda la lista anterior */ }
      marcarFila(plu, null);
      pintarTabla();
      return pintarAviso({ tipo: 'warn', texto });
    }
    marcarFila(plu, { tipo: 'error', texto });
  }

  function guardarMargen(plu, txt, refoco) {
    const c = codigo(plu);
    const m = M.parsearMargen(txt);
    if (!c) return;
    if (!m.ok) { marcarFila(plu, { tipo: 'error', texto: m.error }); return pintarFila(plu, true); }
    if (m.valor === c.margenPct) { marcarFila(plu, null); return pintarFila(plu, refoco); }
    return accionFila(plu, 'Guardado', x => api.general.margen(plu, m.valor, x.actualizado), { refoco });
  }

  async function igualar(plu) {
    const c = codigo(plu);
    const ok = await confirmar(`Igualar el PLU ${plu} a SIGA: se calcula el margen una sola vez para que el precio final sea ${M.dinero(c.precioSiga)}${c.venta === 'kg' ? ' /kg' : ''}. Después el margen queda fijo: si cambia el costo, el precio se mueve. ¿Igualar?`, { textoOk: 'Igualar a SIGA' });
    if (ok) accionFila(plu, 'Margen igualado a SIGA', x => api.general.igualarSiga(plu, x.actualizado));
  }

  async function validar(plu) {
    const c = codigo(plu);
    const cambio = c.estado === 'a-revisar' && c.validado
      ? `Precio validado: ${M.dinero(c.validado.precio)}. Precio nuevo: ${M.dinero(c.precioVenta)}${c.venta === 'kg' ? ' /kg' : ''}. ` : '';
    const u = c.venta === 'kg' ? ' /kg' : '';
    const ok = await confirmar(`${cambio}Validar el PLU ${plu} confirma su costo (${M.dinero(c.costoVenta)}${u}) y su precio (${M.dinero(c.precioVenta)}${u}) actuales. ${M.AVISO_VALIDAR}`, { textoOk: 'Validar' });
    if (ok) accionFila(plu, 'Validado', x => api.general.validar(plu, x.actualizado));
  }

  // ── tolerancia y redondeo (mismo patrón: validar, PUT parcial, recargar) ───────────────────────
  const AJUSTES = {
    tol: { input: '#p2g-tol', msg: 'tol-msg', parsear: M.parsearTolerancia, cuerpo: v => ({ tolerancia: v }), ok: 'Tolerancia guardada.' },
    red: { input: '#p2g-red', msg: 'red-msg', parsear: M.parsearRedondeo, cuerpo: v => ({ redondeo: v }), ok: 'Redondeo guardado.' },
  };
  async function guardarAjuste(clave) {
    const a = AJUSTES[clave];
    if (!a) return;
    const msg = q(`[data-gen=${a.msg}]`);
    const t = a.parsear(q(a.input).value);
    if (!t.ok) { msg.setAttribute('role', 'alert'); msg.className = 'block min-h-[1rem] text-crit'; msg.textContent = t.error; return; }
    msg.setAttribute('role', 'status');
    msg.className = 'block min-h-[1rem]';
    msg.textContent = 'Guardando…';
    try {
      await api.general.guardarConfig(a.cuerpo(t.valor));
      await cargar(false);
      msg.textContent = a.ok;
    } catch (err) { msg.setAttribute('role', 'alert'); msg.className = 'block min-h-[1rem] text-crit'; msg.textContent = api.mensajeCodigo(err); }
  }

  // ── eventos ────────────────────────────────────────────────────────────────────────────────────
  function alOrdenar(col) {
    const dir = est.orden.col === col && est.orden.dir === 'asc' ? 'desc' : 'asc';
    setEst({ orden: { col, dir } });
    pintarTabla();
  }
  function alAlternarDetalle(plu) {
    setEst({ expandidos: est.expandidos.includes(plu) ? est.expandidos.filter(p => p !== plu) : [...est.expandidos, plu] });
    pintarFila(plu);
    const b = q(`[data-gen-det="${plu}"]`);
    if (b) b.focus();
  }
  function alClick(ev) {
    const b = ev.target.closest('[data-gen-orden],[data-gen-det],[data-gen-igualar],[data-gen-validar],[data-gen-reintentar]');
    if (!b) return;
    const d = b.dataset;
    if (d.genOrden) alOrdenar(d.genOrden);
    else if (d.genDet) alAlternarDetalle(d.genDet);
    else if (d.genIgualar) igualar(d.genIgualar);
    else if (d.genValidar) validar(d.genValidar);
    else cargar(true);
  }
  function alEscribir(ev) {
    const t = ev.target;
    if (t.dataset.genMargen) { const c = codigo(t.dataset.genMargen); if (c) V.pintarVivo(el('p2General'), c, t.value, est.ivaPct, est.redondeo); return; }
    const f = t.dataset.genFiltro;
    if (!f) return;
    setEst({ filtro: { ...est.filtro, [f]: t.value } });
    pintarTabla();
  }
  function alTeclear(ev) {
    const plu = ev.target.dataset.genMargen;
    if (!plu || !['Enter', 'Escape'].includes(ev.key)) return;
    ev.preventDefault();
    if (ev.key === 'Enter') return guardarMargen(plu, ev.target.value, true);
    marcarFila(plu, null); // Escape: vuelve al valor guardado
    pintarFila(plu, true);
  }

  let iniciado = false;
  function iniciar() {
    iniciado = true;
    const raiz = el('p2General');
    raiz.innerHTML = V.cascara(est);
    raiz.addEventListener('click', alClick);
    raiz.addEventListener('input', alEscribir);
    raiz.addEventListener('change', ev => { if (ev.target.dataset.genMargen) guardarMargen(ev.target.dataset.genMargen, ev.target.value, false); });
    raiz.addEventListener('keydown', alTeclear);
    raiz.addEventListener('submit', ev => { ev.preventDefault(); guardarAjuste(ev.target.dataset.gen); });
  }

  // Cada vez que se entra a la sección se recarga (los costos pueden haber cambiado); la primera vez muestra "Cargando".
  function abrir() {
    const primera = !iniciado;
    if (primera) iniciar();
    cargar(primera);
    if (P.badge) P.badge.refrescar();
  }

  P.general = { abrir };
})();
