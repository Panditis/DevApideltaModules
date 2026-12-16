// Producción v2 · controlador de la sección Familias (productos solo envasado): selector Con receta | Solo envasado
// en la columna izquierda, lista de familias, editor (pestañas Familia y Códigos), guardar / eliminar.
// Estado inmutable (`est` se reemplaza entero). Comparte #p2Detalle con prod2_recetas.js: cada controlador conserva
// su estado y solo pinta el detalle cuando es el modo activo (P.modoFamilias). Se carga después de prod2_recetas.js.
// Usa esc(), fmtMoney() y confirmar() de precios_comun.js / precios_config.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const { api, famModelo: M, famEditor: E, ui: U } = P;
  const NUEVA = 'nueva';
  const el = id => document.getElementById(id);
  const SIN_ESTADO = { seleccion: null, borrador: null, base: '', detalle: null, cargandoDetalle: false };

  let est = {
    familias: [], cargandoLista: true, errorLista: null, filtro: '', ...SIN_ESTADO,
    tab: 'familia', mensaje: null, guardando: false,
  };
  const setEst = parche => { est = { ...est, ...parche }; };
  const firma = b => JSON.stringify(b);
  const sucio = () => Boolean(est.borrador) && firma(est.borrador) !== est.base;

  // ── lista ──────────────────────────────────────────────────────────────────────────────────────
  function subtitulo(f) {
    const c = f.costeo || {};
    const costo = c.costoKg == null ? `<span class="${U.CHIP} bg-crit/10 text-crit">Sin costo base</span>` : `$ ${fmtMoney(c.costoKg)} /kg`;
    return `PLU base ${esc(f.pluBase)} · ${costo}`;
  }

  function htmlLista() {
    if (est.cargandoLista) return '<p class="p-4 text-sm text-gris">Cargando familias…</p>';
    if (est.errorLista) {
      return `<div class="p-3">${U.aviso('error', est.errorLista)}<button type="button" class="${U.BTN_SEC} mt-2" data-faccion="recargar-lista">Reintentar</button></div>`;
    }
    if (!est.familias.length) return '<p class="p-4 text-sm text-gris">Todavía no hay familias. Creá la primera con «Nueva familia».</p>';
    const q = est.filtro.trim().toLowerCase();
    const vistas = est.familias.filter(f => f.nombre.toLowerCase().includes(q)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    if (!vistas.length) return `<p class="p-4 text-sm text-gris">Ninguna familia coincide con «${esc(est.filtro)}».</p>`;
    return `<ul>${vistas.map(f => {
      const on = f.id === est.seleccion;
      return `<li><button type="button" data-fid="${esc(f.id)}"${on ? ' aria-current="true"' : ''}
        class="w-full text-left px-4 py-2.5 border-l-4 ${on ? 'border-verde bg-verde/10' : 'border-transparent hover:bg-bg'} focus-visible:outline focus-visible:outline-2 focus-visible:outline-verde">
        <span class="block text-sm font-semibold text-ink">${esc(f.nombre)}</span>
        <span class="block text-xs text-gris tabular-nums">${subtitulo(f)}</span></button></li>`;
    }).join('')}</ul>`;
  }
  const pintarLista = () => { el('p2FamItems').innerHTML = htmlLista(); };

  async function cargarLista() {
    setEst({ cargandoLista: true, errorLista: null });
    pintarLista();
    try { setEst({ familias: await api.familias.listar(), cargandoLista: false }); } catch (err) {
      setEst({ cargandoLista: false, errorLista: api.mensajeFamilia(err) });
    }
    pintarLista();
  }

  // ── editor ─────────────────────────────────────────────────────────────────────────────────────
  function pintarEditor() {
    if (!P.modoFamilias) return;
    const raiz = el('p2Detalle');
    if (est.cargandoDetalle) { raiz.innerHTML = '<p class="p-6 text-sm text-gris">Cargando familia…</p>'; return; }
    if (!est.borrador) {
      raiz.innerHTML = '<p class="p-6 text-sm text-gris">Elegí una familia de la lista o creá una nueva.</p>';
      return;
    }
    raiz.innerHTML = E.html(est);
    refrescar();
    if (est.tab === 'codigos') P.codigos.montar({ tipo: 'familia', id: est.borrador.id, actualizado: est.borrador.actualizado }, sucio());
    if (est.tab === 'margenes') P.margenes.montar({ tipo: 'familia', id: est.borrador.id });
  }

  // Repinta solo costos y el chip de cambios: no toca los inputs (no pierde el foco al tipear).
  function refrescar() { E.pintarCalculos(el('p2Detalle'), { ...est, sucio: sucio() }); }

  const enfocar = sel => { const n = document.querySelector(sel); if (n) n.focus(); };
  const editarBorrador = fn => { if (!P.modoFamilias || !est.borrador) return; setEst({ borrador: fn(est.borrador) }); refrescar(); };
  function cambiarEstructura(fn, foco) {
    if (!P.modoFamilias || !est.borrador) return;
    setEst({ borrador: fn(est.borrador) });
    pintarEditor();
    if (foco) enfocar(foco);
  }
  function cambiarPestana(tab) { setEst({ tab }); pintarEditor(); enfocar(`#p2f-tab-${tab}`); }

  // ── abrir / nueva / descartar ──────────────────────────────────────────────────────────────────
  const confirmarDescarte = async () => !sucio() || confirmar('Hay cambios sin guardar en la familia. ¿Descartarlos?', { textoOk: 'Descartar' });

  function mostrar(familia, mensaje) {
    const borrador = M.aBorrador(familia);
    setEst({ seleccion: familia.id, borrador, base: firma(borrador), detalle: familia, mensaje, cargandoDetalle: false });
    pintarLista();
    pintarEditor();
  }

  async function abrirFamilia(id, mensajeInicial = null) {
    setEst({ seleccion: id, cargandoDetalle: true, mensaje: null });
    pintarLista();
    pintarEditor();
    await U.tiempos.cargar(); // máquinas y costos compartidos para el selector y el costo en vivo
    try { return mostrar(await api.familias.leer(id), mensajeInicial); } catch (err) {
      const deLista = est.familias.find(f => f.id === id);
      if (err.status === 404 || !deLista) return cerrarEditor({ tipo: 'error', texto: api.mensajeFamilia(err) });
      mostrar(deLista, { tipo: 'warn', texto: `No se pudo leer el detalle del costo: ${api.mensajeFamilia(err)}` });
    }
  }

  async function seleccionar(id) {
    if (id === est.seleccion || !(await confirmarDescarte())) return;
    abrirFamilia(id);
  }

  async function nueva() {
    if (!(await confirmarDescarte())) return;
    await U.tiempos.cargar();
    const borrador = M.aBorrador({});
    setEst({ ...SIN_ESTADO, seleccion: NUEVA, borrador, base: firma(borrador), tab: 'familia', mensaje: null });
    pintarLista();
    pintarEditor();
    enfocar('#p2f-nombre');
  }

  function cerrarEditor(mensaje = null) {
    setEst({ ...SIN_ESTADO, tab: 'familia' });
    pintarLista();
    pintarEditor();
    if (mensaje && P.modoFamilias) el('p2Detalle').insertAdjacentHTML('afterbegin', `<div class="p-4">${U.aviso(mensaje.tipo, mensaje.texto)}</div>`);
  }

  async function descartar() { if (await confirmarDescarte()) cerrarEditor(); }

  // ── guardar / eliminar ─────────────────────────────────────────────────────────────────────────
  // 409 por versión: se avisa y se recarga la familia del servidor (el borrador local se descarta).
  async function manejarError(err, id) {
    const texto = api.mensajeFamilia(err);
    if (api.esConflictoVersion(err) && id) {
      await cargarLista();
      return abrirFamilia(id, { tipo: 'warn', texto });
    }
    setEst({ guardando: false, mensaje: { tipo: 'error', texto } });
    pintarEditor();
  }

  async function guardar() {
    if (est.guardando) return;
    const errores = M.validar(est.borrador);
    if (errores.length) { setEst({ mensaje: { tipo: 'error', texto: errores.join(' ') } }); return pintarEditor(); }
    const { id, actualizado } = est.borrador;
    setEst({ guardando: true, mensaje: null });
    pintarEditor();
    try {
      const cuerpo = M.aPayload(est.borrador);
      const g = id ? await api.familias.guardar(id, { ...cuerpo, actualizado }) : await api.familias.crear(cuerpo);
      setEst({ guardando: false });
      await cargarLista();
      await abrirFamilia(g.id, { tipo: 'ok', texto: 'Familia guardada.' }); // conserva la pestaña activa
    } catch (err) { await manejarError(err, id); }
  }

  async function eliminar() {
    const { id, actualizado, nombre } = est.borrador;
    if (!(await confirmar(`¿Eliminar la familia «${nombre}»? No se puede deshacer.`, { textoOk: 'Eliminar' }))) return;
    try {
      await api.familias.eliminar(id, actualizado);
      await cargarLista();
      cerrarEditor({ tipo: 'ok', texto: `Familia «${nombre}» eliminada.` });
    } catch (err) { await manejarError(err, id); }
  }

  // ── modo (Con receta | Solo envasado) ──────────────────────────────────────────────────────────
  const MODOS = ['recetas', 'familias', 'etiquetado', 'general'];
  const SECCION = { recetas: 'p2SecRecetas', familias: 'p2SecFamilias', etiquetado: 'p2SecEtiquetado' }; // 'general' no usa la columna: ocupa todo el panel
  let iniciado = false;

  function iniciar() {
    if (iniciado) return;
    iniciado = true;
    E.enlazar(el('p2Detalle'), { editar: editarBorrador, estructura: cambiarEstructura, pestana: cambiarPestana, guardar, eliminar, descartar });
    el('p2FamNueva').addEventListener('click', nueva);
    el('p2FamFiltro').addEventListener('input', ev => { setEst({ filtro: ev.target.value }); pintarLista(); });
    el('p2FamItems').addEventListener('click', ev => {
      const b = ev.target.closest('[data-fid],[data-faccion]');
      if (!b) return;
      if (b.dataset.fid) seleccionar(b.dataset.fid); else cargarLista();
    });
    cargarLista();
  }

  function cambiarModo(modo) {
    const fam = modo === 'familias';
    P.modoFamilias = fam;
    P.modoEtiquetado = modo === 'etiquetado';
    for (const m of MODOS) {
      const on = m === modo;
      const t = el(`p2Modo-${m}`);
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      t.classList.toggle('border-verde', on);
      t.classList.toggle('text-verde', on);
      t.classList.toggle('border-transparent', !on);
      t.classList.toggle('text-gris', !on);
      if (SECCION[m]) el(SECCION[m]).classList.toggle('hidden', !on);
    }
    el('p2Maestro').classList.toggle('hidden', modo === 'general');
    el('p2General').classList.toggle('hidden', modo !== 'general');
    if (modo === 'etiquetado') P.etiquetado.abrir();
    else if (modo === 'general') P.general.abrir();
    else if (fam) { iniciar(); pintarEditor(); } else P.recetasVista.repintar();
  }

  function enlazarModos() {
    const nav = el('p2Modos');
    nav.addEventListener('click', ev => { const b = ev.target.closest('[data-modo]'); if (b) cambiarModo(b.dataset.modo); });
    nav.addEventListener('keydown', ev => {
      const t = ev.target.closest('[data-modo]');
      if (!t || !['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
      const sig = MODOS[(MODOS.indexOf(t.dataset.modo) + 1) % MODOS.length];
      cambiarModo(sig);
      el(`p2Modo-${sig}`).focus();
    });
  }

  P.familias = { cambiarModo };
  enlazarModos();
})();
