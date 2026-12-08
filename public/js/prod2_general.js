// Producción v2 · controlador de la Vista general (solo lectura): todos los códigos con costo, precio, estado y última validación.
// El margen y la validación se cargan en la tab Márgenes. Estado inmutable (`est` se reemplaza entero). La cáscara (tolerancia,
// redondeo y filtros) se pinta una vez; la tabla se repinta al filtrar/ordenar. Lo abre prod2_familias.js (P.general.abrir).
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const { api, genModelo: M, genVista: V } = P;
  const el = id => document.getElementById(id);
  const q = sel => el('p2General').querySelector(sel);
  let est = {
    cargando: true, error: null, codigos: [], ivaPct: 0, tolerancia: null, redondeo: null, sigaDisponible: true,
    filtro: { texto: '', tipo: '', dueno: '', estado: '', venta: '' }, orden: { col: 'estado', dir: 'asc' },
  };
  const setEst = parche => { est = { ...est, ...parche }; };
  const visibles = () => M.ordenar(M.filtrar(est.codigos, est.filtro), est.orden);
  const cambios = () => visibles().filter(c => M.hayCambio(c, est.redondeo));

  // Export de cambios: reusa dialogoExport / descargarListaSiga de precios_listados.js (mismo formato que Reventa).
  const LISTAS_EXPORT = [['minorista', 'Minorista'], ['mayorista', 'Mayorista exclusivo'], ['pack', 'Pack'], ['bulto', 'Bulto'], ['todo', 'Todo junto']];
  function exportarCambios() {
    if (!cambios().length) { avisar('No hay cambios de precio para exportar con estos filtros.'); return; }
    const listas = M.listasExportCambios(visibles(), est.redondeo);
    dialogoExport(LISTAS_EXPORT.map(([lista, etiqueta]) => ({ lista, etiqueta, filas: listas[lista].length - 1 })),
      lista => descargarListaSiga(listas[lista], `produccion_${lista === 'todo' ? 'todo' : lista}`));
  }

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
    q('[data-gen-exportar]').textContent = `Exportar cambios (${cambios().length})`;
    if (foco) { const b = q(`[data-gen-orden="${foco}"]`); if (b) b.focus(); }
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
  function alClick(ev) {
    const b = ev.target.closest('[data-gen-orden],[data-gen-reintentar],[data-gen-exportar]');
    if (!b) return;
    if ('genExportar' in b.dataset) exportarCambios();
    else if (b.dataset.genOrden) alOrdenar(b.dataset.genOrden); else cargar(true);
  }
  function alEscribir(ev) {
    const f = ev.target.dataset.genFiltro;
    if (!f) return;
    setEst({ filtro: { ...est.filtro, [f]: ev.target.value } });
    pintarTabla();
  }

  let iniciado = false;
  function iniciar() {
    iniciado = true;
    const raiz = el('p2General');
    raiz.innerHTML = V.cascara(est);
    raiz.addEventListener('click', alClick);
    raiz.addEventListener('input', alEscribir);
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
