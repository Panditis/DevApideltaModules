// Producción v2 · controlador de la tab: lista de recetas (izquierda), editor (derecha), guardar / eliminar / importar.
// Estado inmutable (`est` se reemplaza entero con setEst). Se carga el último de los prod2_*.js.
// Punto de extensión: P.abrir() es lo que dispara el navtab `prod2`; las secciones de etapas siguientes
// (códigos, familias, vista general) se montan como paneles hermanos dentro de #panel-prod2.
// Usa esc() y confirmar() de precios_comun.js / precios_config.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const { api, editor, costeo, ui: U } = P;
  const NUEVA = 'nueva';
  const el = id => document.getElementById(id);

  let est = {
    recetas: [], cargandoLista: true, errorLista: null, filtro: '',
    seleccion: null, // null | id | 'nueva'
    borrador: null, base: '', costos: new Map(), tab: 'receta', mensaje: null, guardando: false, cargandoDetalle: false,
  };
  const setEst = parche => { est = { ...est, ...parche }; };
  const firma = b => JSON.stringify(b);
  const sucio = () => Boolean(est.borrador) && firma(est.borrador) !== est.base;

  // ── lista ──────────────────────────────────────────────────────────────────────────────────────
  function htmlLista() {
    if (est.cargandoLista) return '<p class="p-4 text-sm text-gris">Cargando recetas…</p>';
    if (est.errorLista) {
      return `<div class="p-3">${U.aviso('error', est.errorLista)}<button type="button" class="${U.BTN_SEC} mt-2" data-accion="recargar-lista">Reintentar</button></div>`;
    }
    if (!est.recetas.length) return '<p class="p-4 text-sm text-gris">Todavía no hay recetas. Creá la primera con «Nueva receta».</p>';
    const f = est.filtro.trim().toLowerCase();
    const vistas = est.recetas.filter(r => r.nombre.toLowerCase().includes(f)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    if (!vistas.length) return `<p class="p-4 text-sm text-gris">Ninguna receta coincide con «${esc(est.filtro)}».</p>`;
    return `<ul>${vistas.map(r => {
      const on = r.id === est.seleccion;
      return `<li><button type="button" data-id="${esc(r.id)}"${on ? ' aria-current="true"' : ''}
        class="w-full text-left px-4 py-2.5 border-l-4 ${on ? 'border-verde bg-verde/10' : 'border-transparent hover:bg-bg'} focus-visible:outline focus-visible:outline-2 focus-visible:outline-verde">
        <span class="block text-sm font-semibold text-ink">${esc(r.nombre)}</span>
        <span class="block text-xs text-gris tabular-nums">${r.ingredientes.length} ingredientes · rinde ${fmtMoney(r.rindeKg)} kg</span></button></li>`;
    }).join('')}</ul>`;
  }
  const pintarLista = () => { el('p2ListaItems').innerHTML = htmlLista(); };

  async function cargarLista() {
    setEst({ cargandoLista: true, errorLista: null });
    pintarLista();
    try { setEst({ recetas: await api.listar(), cargandoLista: false }); } catch (err) {
      setEst({ cargandoLista: false, errorLista: api.mensaje(err) });
    }
    pintarLista();
  }

  // ── editor ─────────────────────────────────────────────────────────────────────────────────────
  function pintarEditor() {
    if (P.modoFamilias || P.modoEtiquetado) return; // el detalle lo tiene la sección de familias o de etiquetado
    const raiz = el('p2Detalle');
    if (est.cargandoDetalle) { raiz.innerHTML = '<p class="p-6 text-sm text-gris">Cargando receta…</p>'; return; }
    if (!est.borrador) {
      raiz.innerHTML = '<p class="p-6 text-sm text-gris">Elegí una receta de la lista o creá una nueva.</p>';
      return;
    }
    raiz.innerHTML = editor.html(est);
    refrescarCalculos();
    if (est.tab === 'codigos') P.codigos.montar({ tipo: 'receta', id: est.borrador.id, actualizado: est.borrador.actualizado }, sucio());
    if (est.tab === 'margenes') P.margenes.montar({ tipo: 'receta', id: est.borrador.id });
  }

  // Repinta solo costos y el chip de cambios: no toca los inputs (no pierde el foco al tipear).
  function refrescarCalculos() {
    const raiz = el('p2Detalle');
    costeo.pintar(raiz, est.borrador, est.costos, est.recetas);
    const chip = el('p2-sucio');
    if (chip) chip.classList.toggle('hidden', !sucio());
  }

  const enfocar = sel => { const n = document.querySelector(sel); if (n) n.focus(); };

  function editarBorrador(fn) { if (P.modoFamilias || P.modoEtiquetado) return; setEst({ borrador: fn(est.borrador) }); refrescarCalculos(); }
  function cambiarEstructura(fn, lista, foco) {
    if (P.modoFamilias || P.modoEtiquetado) return;
    setEst({ borrador: fn(est.borrador) });
    pintarEditor();
    if (foco) enfocar(foco);
    else if (lista) {
      const filas = est.borrador[lista];
      const k = costeo.esSub(filas[filas.length - 1]) ? 'recetaId' : 'plu';
      enfocar(`[data-fila="${lista === 'ingredientes' ? 'ing' : 'ins'}"][data-i="${filas.length - 1}"][data-k="${k}"]`);
    }
  }
  function cambiarPestana(tab) { setEst({ tab }); pintarEditor(); enfocar(`#p2-tab-${tab}`); }

  // ── abrir / nueva / descartar ──────────────────────────────────────────────────────────────────
  async function confirmarDescarte() {
    return !sucio() || confirmar('Hay cambios sin guardar en la receta. ¿Descartarlos?', { textoOk: 'Descartar' });
  }

  function mostrar(receta, mensaje) {
    const borrador = editor.aBorrador(receta);
    setEst({ seleccion: receta.id, borrador, base: firma(borrador), costos: costeo.costosDeReceta(receta), mensaje, cargandoDetalle: false });
    pintarLista();
    pintarEditor();
  }

  async function abrirReceta(id, mensajeInicial = null) {
    setEst({ seleccion: id, cargandoDetalle: true, mensaje: null });
    pintarLista();
    pintarEditor();
    await U.tiempos.cargar(); // máquinas y costos compartidos para el selector y el costo en vivo
    try { return mostrar(await api.leer(id), mensajeInicial); } catch (err) {
      const deLista = est.recetas.find(r => r.id === id);
      if (err.status === 404 || !deLista) return cerrarEditor({ tipo: 'error', texto: api.mensaje(err) });
      // GET con costeo falló (p. ej. SIGA caído): se edita igual con los datos de la lista, sin costos.
      mostrar(deLista, { tipo: 'warn', texto: `No se pudo calcular el costeo: ${api.mensaje(err)}` });
    }
  }

  async function seleccionar(id) {
    if (id === est.seleccion || !(await confirmarDescarte())) return;
    abrirReceta(id);
  }

  async function nueva() {
    if (!(await confirmarDescarte())) return;
    await U.tiempos.cargar();
    const borrador = editor.aBorrador({});
    setEst({ seleccion: NUEVA, borrador, base: firma(borrador), costos: new Map(), tab: 'receta', mensaje: null, cargandoDetalle: false });
    pintarLista();
    pintarEditor();
    enfocar('#p2-nombre');
  }

  function cerrarEditor(mensaje = null) {
    setEst({ seleccion: null, borrador: null, base: '', costos: new Map(), cargandoDetalle: false });
    pintarLista();
    pintarEditor();
    if (mensaje && !P.modoFamilias && !P.modoEtiquetado) el('p2Detalle').insertAdjacentHTML('afterbegin', `<div class="p-4">${U.aviso(mensaje.tipo, mensaje.texto)}</div>`);
  }

  async function descartar() { if (await confirmarDescarte()) cerrarEditor(); }

  // ── guardar / eliminar ─────────────────────────────────────────────────────────────────────────
  // 409 por versión: se avisa y se recarga la receta del servidor (el borrador local se descarta).
  async function manejarError(err, id) {
    const texto = api.mensaje(err);
    if (api.esConflictoVersion(err) && id) {
      await cargarLista();
      return abrirReceta(id, { tipo: 'warn', texto });
    }
    setEst({ guardando: false, mensaje: { tipo: 'error', texto } });
    pintarEditor();
  }

  async function guardar() {
    if (est.guardando) return;
    const errores = editor.validar(est.borrador);
    if (errores.length) { setEst({ mensaje: { tipo: 'error', texto: errores.join(' ') } }); return pintarEditor(); }
    const { id, actualizado } = est.borrador;
    setEst({ guardando: true, mensaje: null });
    pintarEditor();
    try {
      const cuerpo = editor.aPayload(est.borrador);
      const g = id ? await api.guardar(id, { ...cuerpo, actualizado }) : await api.crear(cuerpo);
      setEst({ guardando: false });
      await cargarLista();
      await abrirReceta(g.id, { tipo: 'ok', texto: 'Receta guardada.' });
    } catch (err) { await manejarError(err, id); }
  }

  async function eliminar() {
    const { id, actualizado, nombre } = est.borrador;
    if (!(await confirmar(`¿Eliminar la receta «${nombre}»? No se puede deshacer.`, { textoOk: 'Eliminar' }))) return;
    try {
      await api.eliminar(id, actualizado);
      await cargarLista();
      cerrarEditor({ tipo: 'ok', texto: `Receta «${nombre}» eliminada.` });
    } catch (err) { await manejarError(err, id); }
  }

  // ── importar de SIGA ───────────────────────────────────────────────────────────────────────────
  function volcarCopia({ pluOrigen, copia, nombres = {}, kg }) {
    const importacion = { pluOrigen, fecha: new Date().toISOString(), copia };
    const subs = est.borrador.ingredientes.filter(costeo.esSub); // las subrecetas se conservan
    const rindeKg = editor.rindeAlImportar(est.borrador, kg);
    const rindePrecargado = rindeKg !== String(est.borrador.rindeKg ?? '');
    const b = editor.aBorrador({ ...est.borrador, rindeKg, ingredientes: [...copia, ...subs], importacion });
    // Producto del editor sin esperar al guardado: mismo mapa plu → { costoUnit, fuente, nombre } que arma costosDeReceta.
    const costos = new Map([
      ...copia.map(i => [String(i.plu), { costoUnit: null, fuente: null, nombre: nombres[i.plu] || null }]),
      ...[...est.costos].filter(([k]) => k.startsWith('receta:')),
    ]);
    setEst({ borrador: b, costos, mensaje: { tipo: 'info', texto: `Se copiaron ${copia.length} ingredientes de SIGA (PLU ${pluOrigen}). ${rindePrecargado ? `El rinde quedó en ${rindeKg} kg (revisalo si hay merma). Completá el nombre y guardá la receta.` : 'Completá nombre y rinde y guardá la receta.'}` } });
    pintarEditor();
  }

  async function importar(opener) {
    const id = est.borrador.id;
    if (id && sucio()) {
      setEst({ mensaje: { tipo: 'warn', texto: 'Guardá o descartá los cambios antes de importar: la importación se aplica sobre la receta guardada.' } });
      return pintarEditor();
    }
    P.importModal.abrir({
      idReceta: id || NUEVA, actualizado: est.borrador.actualizado, opener,
      onAplicada: async receta => { await cargarLista(); abrirReceta(receta.id, { tipo: 'ok', texto: 'Fórmula de SIGA importada.' }); },
      onCopiaNueva: volcarCopia,
      onConflicto: err => manejarError(err, id),
    });
  }

  // ── arranque ───────────────────────────────────────────────────────────────────────────────────
  const acciones = { editar: editarBorrador, estructura: cambiarEstructura, pestana: cambiarPestana, guardar, eliminar, descartar, importar };

  let iniciado = false;
  function abrir() {
    if (iniciado) return;
    iniciado = true;
    P.importModal.iniciar();
    editor.enlazar(el('p2Detalle'), acciones);
    P.codigos.iniciar();
    el('p2Nueva').addEventListener('click', nueva);
    el('p2Filtro').addEventListener('input', ev => { setEst({ filtro: ev.target.value }); pintarLista(); });
    el('p2ListaItems').addEventListener('click', ev => {
      const b = ev.target.closest('[data-id],[data-accion]');
      if (!b) return;
      if (b.dataset.id) seleccionar(b.dataset.id); else cargarLista();
    });
    pintarEditor();
    cargarLista();
  }

  P.recetasVista = { repintar: pintarEditor };
  P.abrir = abrir;
  document.querySelector('#tabs .navtab[data-tipo="prod2"]').addEventListener('click', abrir);
})();
