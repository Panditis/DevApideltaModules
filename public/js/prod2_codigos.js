// Producción v2 · controlador de la pestaña Códigos del editor de recetas y de familias: carga los códigos del dueño
// {tipo:'receta'|'familia', id} (GET /codigos?dueno=<tipo>:<id>), selección múltiple, expandir costeo, alta/edición/baja y flujos de diálogo.
// Estado inmutable (`est` se reemplaza entero). Los códigos solo se crean sobre un dueño ya guardado.
// P.codigos.montar() lo llaman prod2_recetas.js, prod2_familias.js y prod2_etiquetado.js cada vez que repintan el editor en la pestaña Códigos;
// solo recarga si cambió el dueño o su versión (guardarlo cambia el costo de los códigos).
// Se carga después de los módulos de diálogo y antes de prod2_recetas.js. Usa confirmar() de precios_config.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const V = P.codVista;
  const M = P.codModelo;
  const el = id => document.getElementById(id);
  const INICIAL = { dueno: null, version: null, lista: [], cargando: false, error: null, seleccion: [], expandidos: [], abiertos: [], mensaje: null, sucio: false };
  let est = INICIAL;
  const setEst = parche => { est = { ...est, ...parche }; };
  const quitar = (lista, x) => lista.filter(y => y !== x);
  const alternar = (lista, x) => (lista.includes(x) ? quitar(lista, x) : [...lista, x]);
  const clave = d => (d ? `${d.tipo}:${d.id}` : null);
  const porPlu = plu => est.lista.find(c => c.plu === plu);

  function pintar() {
    const raiz = el('p2Codigos');
    if (!raiz) return;
    raiz.innerHTML = V.html(est);
  }

  async function cargar(mensaje) {
    const dueno = est.dueno;
    setEst({ cargando: true, error: null, mensaje: mensaje === undefined ? est.mensaje : mensaje });
    pintar();
    try {
      const lista = await P.api.codigos.listar(clave(dueno));
      if (clave(est.dueno) !== clave(dueno)) return;
      const plus = new Set(lista.map(c => c.plu));
      setEst({ lista, cargando: false, seleccion: est.seleccion.filter(p => plus.has(p)), expandidos: est.expandidos.filter(p => plus.has(p)), abiertos: est.abiertos.filter(p => plus.has(p)) });
    } catch (err) {
      if (clave(est.dueno) !== clave(dueno)) return;
      setEst({ cargando: false, lista: [], error: P.api.mensajeCodigo(err) });
    }
    pintar();
  }

  const recargarCon = (tipo, texto) => cargar({ tipo, texto });
  const alConflicto = err => recargarCon('warn', P.api.mensajeCodigo(err));

  /** @param {{tipo?:string, id:string|null, actualizado:string|null}} d dueño (tipo por defecto 'receta') @param {boolean} sucio cambios sin guardar */
  function montar(d, sucio) {
    const dueno = { tipo: d.tipo || 'receta', id: d.id };
    if (!el('p2Codigos')) return;
    if (!dueno.id) { el('p2Codigos').innerHTML = V.htmlSinGuardar(dueno.tipo); return; }
    const nueva = clave(est.dueno) !== clave(dueno);
    const versionNueva = est.version !== d.actualizado;
    if (nueva) est = { ...INICIAL, dueno };
    setEst({ version: d.actualizado, sucio });
    pintar();
    if (nueva || versionNueva) cargar(nueva ? null : undefined);
  }

  // ── acciones ───────────────────────────────────────────────────────────────────────────────────
  const dueno = () => est.dueno;
  const guardado = texto => recargarCon('ok', texto);

  async function quitarCodigo(plu) {
    const c = porPlu(plu);
    if (!c || !(await confirmar(`¿Quitar el código ${plu} de la ${est.dueno.tipo === 'etiquetado' ? 'familia' : est.dueno.tipo}? No se puede deshacer.`, { textoOk: 'Quitar' }))) return;
    try {
      await P.api.codigos.eliminar(plu, c.actualizado);
      guardado(`Código ${plu} quitado.`);
    } catch (err) {
      if (P.api.esConflictoVersion(err)) return alConflicto(err);
      setEst({ mensaje: { tipo: 'error', texto: P.api.mensajeCodigo(err) } });
      pintar();
    }
  }

  // Cambio rápido de fuente del costo (etiquetado): reusa el PUT del código con el resto tal cual.
  async function cambiarFuente(plu, valor) {
    const c = porPlu(plu);
    if (!c) return;
    try {
      await P.api.codigos.guardar(plu, M.aPayload({ ...M.aBorrador(c), fuenteCosto: M.fuenteCostoDe(valor) }, dueno()));
      guardado(`Costo del código ${plu}: fuente ${{ sistema: 'sistema', ultimaCompra: 'última compra' }[valor] || 'automática'}.`);
    } catch (err) {
      if (P.api.esConflictoVersion(err)) return alConflicto(err);
      setEst({ mensaje: { tipo: 'error', texto: P.api.mensajeCodigo(err) } });
      pintar();
    }
  }

  function masivo(opener) {
    const codigos = est.lista.filter(c => est.seleccion.includes(c.plu));
    if (!codigos.length) return;
    P.codMasivo.abrir({
      codigos, opener, onConflicto: alConflicto,
      onAplicado: n => guardado(`Juego de insumos aplicado a ${n} ${n === 1 ? 'código' : 'códigos'}.`),
    });
  }

  function repintarEnfocando(parche, selector) {
    setEst(parche);
    pintar();
    el('p2Codigos').querySelector(selector)?.focus();
  }

  function accion(boton) {
    const plu = boton.dataset.plu;
    const hacer = {
      nuevo: () => P.codForm.abrir({ dueno: dueno(), codigo: null, opener: boton, onGuardado: guardado, onConflicto: alConflicto }),
      editar: () => P.codForm.abrir({ dueno: dueno(), codigo: porPlu(plu), opener: boton, onGuardado: guardado, onConflicto: alConflicto }),
      venta: () => P.codVariantes.editarVenta({ codigo: porPlu(plu), opener: boton, onGuardado: guardado, onConflicto: alConflicto }),
      variantes: () => P.codVariantes.abrir({ minorista: porPlu(plu), opener: boton, onCreada: texto => { setEst({ abiertos: est.abiertos.includes(plu) ? est.abiertos : [...est.abiertos, plu] }); guardado(texto); } }),
      'ver-variantes': () => repintarEnfocando({ abiertos: M.alternarAbierto(est.abiertos, plu) }, `[data-cod="ver-variantes"][data-plu="${plu}"]`),
      'abrir-todo': () => repintarEnfocando({ abiertos: M.abrirTodos(est.lista) }, '[data-cod="abrir-todo"]'),
      'cerrar-todo': () => repintarEnfocando({ abiertos: [] }, '[data-cod="cerrar-todo"]'),
      quitar: () => quitarCodigo(plu),
      masivo: () => masivo(boton),
      'fuente-costo': () => cambiarFuente(plu, boton.dataset.fuente),
      recargar: () => cargar(null),
      costeo: () => { setEst({ expandidos: alternar(est.expandidos, plu) }); pintar(); el('p2Codigos').querySelector(`[data-cod="costeo"][data-plu="${plu}"]`)?.focus(); },
    }[boton.dataset.cod];
    if (hacer) hacer();
  }

  function alCambiar(ev) {
    const t = ev.target;
    if (t.dataset.codSel !== undefined) setEst({ seleccion: alternar(est.seleccion, t.dataset.codSel) });
    else if (t.dataset.codTodos !== undefined) setEst({ seleccion: t.checked ? est.lista.map(c => c.plu) : [] });
    else return;
    pintar();
    el('p2Codigos').querySelector(t.dataset.codTodos !== undefined ? '[data-cod-todos]' : `[data-cod-sel="${t.dataset.codSel}"]`)?.focus();
  }

  let iniciado = false;
  function iniciar() {
    if (iniciado) return;
    iniciado = true;
    P.dialogo.iniciar();
    const raiz = el('panel-prod2'); // el panel entero: Solo etiquetado monta los códigos fuera de #p2Detalle
    raiz.addEventListener('click', ev => { const b = ev.target.closest('[data-cod]'); if (b) accion(b); });
    raiz.addEventListener('change', alCambiar);
  }

  P.codigos = { montar, iniciar };
})();
