// Producción v2 · sección "Solo etiquetado": familias de productos que se compran hechos y se etiquetan/empacan.
// Maestro-detalle como Familias (solo envasado): lista en la columna izquierda (#p2SecEtiquetado), editor en #p2Detalle con
// pestañas Familia (nombre + costos extra $/unid compartidos por todos sus códigos), Códigos y Márgenes (dueño {tipo:'etiquetado', id}).
// Estado inmutable (`est` se reemplaza entero). Comparte #p2Detalle con recetas y familias: solo pinta si es el modo activo
// (P.modoEtiquetado, lo fija prod2_familias.js). Los atributos del editor son data-e* para no cruzarse con los de familias.
// Se carga después de prod2_margenes.js. Usa esc(), fmtMoney() y confirmar() de precios_comun.js / precios_config.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const { api, ui: U } = P;
  const NUEVA = 'nueva';
  const el = id => document.getElementById(id);
  const SIN_ESTADO = { seleccion: null, borrador: null, base: '', cargandoDetalle: false };
  const PESTANAS = [{ id: 'familia', texto: 'Familia (costos)' }, { id: 'codigos', texto: 'Códigos' }, { id: 'margenes', texto: 'Márgenes' }];
  const CONCEPTOS = { campo: 'costosExtra', id: 'p2e-t-extra', titulo: 'Costos extra ($/unid)', unidad: 'unid',
    ayuda: 'Importe por unidad; se suma al costo de todos los códigos de la familia (cada código suma además sus insumos y mano de obra).' };
  const money = n => `$ ${fmtMoney(n)}`;

  // ── modelo puro ────────────────────────────────────────────────────────────────────────────────
  const aBorrador = (f = {}) => ({ id: f.id ?? null, actualizado: f.actualizado ?? null, nombre: f.nombre == null ? '' : String(f.nombre), costosExtra: U.conceptos.aLista(f.costosExtra) });
  const validar = b => [...(b.nombre.trim() ? [] : ['La familia necesita un nombre.']), ...U.conceptos.validar(b.costosExtra, 'Costos extra')];
  const aPayload = b => ({ nombre: b.nombre.trim(), costosExtra: U.conceptos.aPayload(b.costosExtra), ...(b.actualizado ? { actualizado: b.actualizado } : {}) });

  let est = { familias: [], cargandoLista: true, errorLista: null, filtro: '', ...SIN_ESTADO, tab: 'familia', mensaje: null, guardando: false };
  const setEst = parche => { est = { ...est, ...parche }; };
  const sucio = () => Boolean(est.borrador) && JSON.stringify(est.borrador) !== est.base;
  const activo = () => Boolean(P.modoEtiquetado);

  // ── lista ──────────────────────────────────────────────────────────────────────────────────────
  const subtitulo = f => {
    const n = f.cantCodigos || 0;
    return `${n} ${n === 1 ? 'código' : 'códigos'} · ${money(f.extrasUnid || 0)} extra/unid`;
  };

  function htmlLista(e) {
    if (e.cargandoLista) return '<p class="p-4 text-sm text-gris">Cargando familias…</p>';
    if (e.errorLista) return `<div class="p-3">${U.aviso('error', e.errorLista)}<button type="button" class="${U.BTN_SEC} mt-2" data-eaccion="recargar-lista">Reintentar</button></div>`;
    if (!e.familias.length) return '<p class="p-4 text-sm text-gris">Todavía no hay familias. Creá la primera con «Nueva familia».</p>';
    const q = e.filtro.trim().toLowerCase();
    const vistas = e.familias.filter(f => f.nombre.toLowerCase().includes(q)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    if (!vistas.length) return `<p class="p-4 text-sm text-gris">Ninguna familia coincide con «${esc(e.filtro)}».</p>`;
    return `<ul>${vistas.map(f => {
      const on = f.id === e.seleccion;
      return `<li><button type="button" data-efid="${esc(f.id)}"${on ? ' aria-current="true"' : ''}
        class="w-full text-left px-4 py-2.5 border-l-4 ${on ? 'border-verde bg-verde/10' : 'border-transparent hover:bg-bg'} focus-visible:outline focus-visible:outline-2 focus-visible:outline-verde">
        <span class="block text-sm font-semibold text-ink">${esc(f.nombre)}</span>
        <span class="block text-xs text-gris tabular-nums">${subtitulo(f)}</span></button></li>`;
    }).join('')}</ul>`;
  }
  const pintarLista = () => { const n = el('p2EtqItems'); if (n) n.innerHTML = htmlLista(est); };

  async function cargarLista() {
    setEst({ cargandoLista: true, errorLista: null });
    pintarLista();
    try { setEst({ familias: await api.familiasEtiquetado.listar(), cargandoLista: false }); } catch (err) {
      setEst({ cargandoLista: false, errorLista: api.mensajeFamilia(err) });
    }
    pintarLista();
  }

  // ── editor (HTML) ──────────────────────────────────────────────────────────────────────────────
  function htmlFamilia(b) {
    return `<div class="max-w-md"><label for="p2e-nombre" class="block text-xs font-semibold text-gris mb-1">Nombre de la familia</label>
      <input id="p2e-nombre" class="${U.INPUT} w-full" value="${esc(b.nombre)}" data-ecampo="nombre" autocomplete="off" maxlength="120"></div>
      ${U.conceptos.html(b, CONCEPTOS)}`;
  }
  const HTML_PESTANA = { familia: htmlFamilia, codigos: () => '<div id="p2Codigos"></div>', margenes: () => '<div id="p2Margenes"></div>' };

  function htmlTabs(activa) {
    const tabs = PESTANAS.map(t => {
      const on = t.id === activa;
      return `<button type="button" role="tab" id="p2e-tab-${t.id}" data-etab="${t.id}" aria-selected="${on}" aria-controls="p2e-panel" tabindex="${on ? 0 : -1}"
        class="px-4 py-2 text-sm font-semibold border-b-2 ${on ? 'border-verde text-verde' : 'border-transparent text-gris hover:text-ink'} focus-visible:outline focus-visible:outline-2 focus-visible:outline-verde">${t.texto}</button>`;
    }).join('');
    return `<div role="tablist" aria-label="Secciones de la familia de etiquetado" class="flex gap-1 border-b border-borde mt-4">${tabs}</div>`;
  }

  function htmlCabecera(e) {
    const b = e.borrador;
    const g = e.guardando ? ' disabled' : '';
    const izq = b.id ? `<button type="button" class="${U.BTN_PELIGRO}" data-eaccion="eliminar"${g}>Eliminar</button>`
      : `<button type="button" class="${U.BTN_SEC}" data-eaccion="descartar">Cancelar</button>`;
    return `<div class="flex items-start gap-4 flex-wrap">
      <div class="min-w-0 flex-1">
        <h2 class="font-disp text-lg font-bold text-ink truncate">${esc(b.nombre) || 'Nueva familia'}</h2>
        <p class="text-xs text-gris">Solo etiquetado · <span data-ecalc="extra">${money(U.conceptos.subtotal(b.costosExtra))}</span> extra/unid</p>
        <span id="p2e-sucio" class="${U.CHIP} bg-warn/10 text-warn mt-1 hidden">Cambios sin guardar</span>
      </div>
      <div class="flex gap-2 items-center">${izq}
        <button type="button" class="${U.BTN_PRIM}" data-eaccion="guardar"${g}>${e.guardando ? 'Guardando…' : 'Guardar'}</button></div></div>`;
  }

  function htmlEditor(e) {
    const msg = e.mensaje ? `<div class="mt-3">${U.aviso(e.mensaje.tipo, e.mensaje.texto)}</div>` : '';
    return `${htmlCabecera(e)}${msg}${htmlTabs(e.tab)}
      <div id="p2e-panel" role="tabpanel" aria-labelledby="p2e-tab-${e.tab}" class="pt-4">${HTML_PESTANA[e.tab](e.borrador)}</div>`;
  }

  // ── editor (estado) ────────────────────────────────────────────────────────────────────────────
  function pintarEditor() {
    if (!activo()) return;
    const raiz = el('p2Detalle');
    if (est.cargandoDetalle) { raiz.innerHTML = '<p class="p-6 text-sm text-gris">Cargando familia…</p>'; return; }
    if (!est.borrador) { raiz.innerHTML = '<p class="p-6 text-sm text-gris">Elegí una familia de la lista o creá una nueva.</p>'; return; }
    raiz.innerHTML = htmlEditor(est);
    refrescar();
    const dueno = { tipo: 'etiquetado', id: est.borrador.id };
    if (est.tab === 'codigos') P.codigos.montar({ ...dueno, actualizado: est.borrador.actualizado }, sucio());
    if (est.tab === 'margenes') P.margenes.montar(dueno);
  }

  // Repinta solo el costo extra y el chip de cambios: no toca los inputs (no pierde el foco al tipear).
  function refrescar() {
    const raiz = el('p2Detalle');
    U.conceptos.pintarSub(raiz, est.borrador, ['costosExtra'], 'unid');
    const x = raiz.querySelector('[data-ecalc="extra"]');
    if (x) x.textContent = money(U.conceptos.subtotal(est.borrador.costosExtra));
    const chip = raiz.querySelector('#p2e-sucio');
    if (chip) chip.classList.toggle('hidden', !sucio());
  }

  const enfocar = sel => { const n = document.querySelector(sel); if (n) n.focus(); };
  function editarBorrador(fn) { if (!activo() || !est.borrador) return; setEst({ borrador: fn(est.borrador) }); refrescar(); }
  function cambiarEstructura(fn, foco) {
    if (!activo() || !est.borrador) return;
    setEst({ borrador: fn(est.borrador) });
    pintarEditor();
    if (foco) enfocar(foco);
  }
  function cambiarPestana(tab) { setEst({ tab }); pintarEditor(); enfocar(`#p2e-tab-${tab}`); }

  // ── abrir / nueva / descartar ──────────────────────────────────────────────────────────────────
  const confirmarDescarte = async () => !sucio() || confirmar('Hay cambios sin guardar en la familia. ¿Descartarlos?', { textoOk: 'Descartar' });

  function mostrar(familia, mensaje) {
    const borrador = aBorrador(familia);
    setEst({ seleccion: familia.id, borrador, base: JSON.stringify(borrador), mensaje, cargandoDetalle: false });
    pintarLista();
    pintarEditor();
  }

  async function abrirFamilia(id, mensajeInicial = null) {
    setEst({ seleccion: id, cargandoDetalle: true, mensaje: null });
    pintarLista();
    pintarEditor();
    try { return mostrar(await api.familiasEtiquetado.leer(id), mensajeInicial); } catch (err) {
      const deLista = est.familias.find(f => f.id === id);
      if (err.status === 404 || !deLista) return cerrarEditor({ tipo: 'error', texto: api.mensajeFamilia(err) });
      mostrar(deLista, { tipo: 'warn', texto: `No se pudo leer el detalle: ${api.mensajeFamilia(err)}` });
    }
  }

  async function seleccionar(id) {
    if (id === est.seleccion || !(await confirmarDescarte())) return;
    abrirFamilia(id);
  }

  async function nueva() {
    if (!(await confirmarDescarte())) return;
    const borrador = aBorrador();
    setEst({ ...SIN_ESTADO, seleccion: NUEVA, borrador, base: JSON.stringify(borrador), tab: 'familia', mensaje: null });
    pintarLista();
    pintarEditor();
    enfocar('#p2e-nombre');
  }

  function cerrarEditor(mensaje = null) {
    setEst({ ...SIN_ESTADO, tab: 'familia' });
    pintarLista();
    pintarEditor();
    if (mensaje && activo()) el('p2Detalle').insertAdjacentHTML('afterbegin', `<div class="p-4">${U.aviso(mensaje.tipo, mensaje.texto)}</div>`);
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
    if (est.guardando || !est.borrador) return;
    const errores = validar(est.borrador);
    if (errores.length) { setEst({ mensaje: { tipo: 'error', texto: errores.join(' ') } }); return pintarEditor(); }
    const { id, actualizado } = est.borrador;
    setEst({ guardando: true, mensaje: null });
    pintarEditor();
    try {
      const cuerpo = aPayload(est.borrador);
      const g = id ? await api.familiasEtiquetado.guardar(id, { ...cuerpo, actualizado }) : await api.familiasEtiquetado.crear(cuerpo);
      setEst({ guardando: false });
      await cargarLista();
      await abrirFamilia(g.id, { tipo: 'ok', texto: 'Familia guardada.' }); // conserva la pestaña activa
    } catch (err) { await manejarError(err, id); }
  }

  async function eliminar() {
    const { id, actualizado, nombre } = est.borrador;
    if (!(await confirmar(`¿Eliminar la familia «${nombre}»? No se puede deshacer.`, { textoOk: 'Eliminar' }))) return;
    try {
      await api.familiasEtiquetado.eliminar(id, actualizado);
      await cargarLista();
      cerrarEditor({ tipo: 'ok', texto: `Familia «${nombre}» eliminada.` });
    } catch (err) { await manejarError(err, id); }
  }

  // ── eventos ────────────────────────────────────────────────────────────────────────────────────
  let iniciado = false;
  function iniciar() {
    if (iniciado) return;
    iniciado = true;
    P.codigos.iniciar(); // delegación de eventos sobre el panel entero (idempotente)
    const detalle = el('p2Detalle');
    U.conceptos.enlazar(detalle, { editar: editarBorrador, estructura: cambiarEstructura });
    detalle.addEventListener('input', ev => {
      if (ev.target.matches('[data-ecampo]')) editarBorrador(b => ({ ...b, [ev.target.dataset.ecampo]: ev.target.value }));
    });
    detalle.addEventListener('click', ev => {
      const b = ev.target.closest('[data-eaccion],[data-etab]');
      if (!b || !activo()) return;
      if (b.dataset.etab) return cambiarPestana(b.dataset.etab);
      const hacer = { guardar, eliminar, descartar }[b.dataset.eaccion];
      if (hacer) hacer();
    });
    detalle.addEventListener('keydown', ev => { // flechas entre pestañas
      const t = ev.target.closest('[data-etab]');
      if (!t || !activo() || !['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
      const ids = PESTANAS.map(x => x.id);
      cambiarPestana(ids[(ids.indexOf(t.dataset.etab) + (ev.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length]);
    });
    el('p2EtqNueva').addEventListener('click', nueva);
    el('p2EtqFiltro').addEventListener('input', ev => { setEst({ filtro: ev.target.value }); pintarLista(); });
    el('p2EtqItems').addEventListener('click', ev => {
      const b = ev.target.closest('[data-efid],[data-eaccion]');
      if (!b) return;
      if (b.dataset.efid) seleccionar(b.dataset.efid); else cargarLista();
    });
    cargarLista();
  }

  // Al abrir el modo se recarga la lista (los códigos pueden haber cambiado el conteo) y se repinta el editor.
  function abrir() {
    const primera = !iniciado;
    iniciar();
    if (!primera) cargarLista();
    pintarEditor();
  }

  P.etiquetado = { abrir, aBorrador, validar, aPayload, htmlLista, htmlEditor, subtitulo };
})();
