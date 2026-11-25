// Producción v2 · "Aplicar juego de insumos…" a los códigos seleccionados. Paso 1: juego (filas PLU/cantidad/rol)
// y modo reemplazar|agregar. Paso 2: confirmación con el resumen de cuántos códigos se tocan. Todo o nada en el
// backend (POST /codigos/insumos-masivo con las versiones de lo seleccionado); un 409 avisa y recarga.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const U = P.ui;
  const M = P.codModelo;
  const D = P.dialogo;
  const MODOS = [
    ['agregar', 'Agregar al final', 'Suma estos insumos a los que ya tiene cada código (si el PLU ya está, se pisa).'],
    ['reemplazar', 'Reemplazar', 'Borra los insumos actuales de cada código y deja solo este juego.'],
  ];

  const radios = modo => MODOS.map(([v, t, ayuda]) => `<label class="flex items-start gap-2 text-sm">
    <input type="radio" name="p2MasModo" value="${v}"${v === modo ? ' checked' : ''} class="mt-1">
    <span><b>${t}</b><span class="block text-xs text-gris">${ayuda}</span></span></label>`).join('');

  function htmlJuego(codigos, modo, editor) {
    return `<form id="p2MasForm" novalidate>
      <p class="text-sm mb-3">Se aplica a <b>${codigos.length}</b> ${codigos.length === 1 ? 'código' : 'códigos'}: ${esc(codigos.map(c => c.plu).join(', '))}.</p>
      <fieldset class="grid gap-2 mb-3"><legend class="text-xs font-semibold text-gris mb-1">Modo</legend>${radios(modo)}</fieldset>
      <h4 class="font-disp text-sm font-bold text-ink mb-1">Juego de insumos</h4>
      ${editor.html()}
      <div id="p2CodError" class="mt-3"></div>
      <div class="flex justify-end gap-2 mt-4">
        <button type="button" class="${U.BTN_SEC}" data-cerrar>Cancelar</button>
        <button type="submit" class="${U.BTN_PRIM}">Revisar</button>
      </div></form>`;
  }

  function htmlConfirmacion(codigos, modo, filas) {
    const lista = filas.map(f => `<li>${esc(f.cantidad)} × PLU ${esc(f.plu.trim())} (${esc(f.rol)})</li>`).join('');
    const efecto = modo === 'reemplazar' ? 'Se reemplazan todos los insumos actuales' : 'Se agregan al final de los insumos actuales';
    return `<p class="text-sm">${efecto} de <b>${codigos.length}</b> ${codigos.length === 1 ? 'código' : 'códigos'} (${esc(codigos.map(c => c.plu).join(', '))}).</p>
      <ul class="list-disc pl-5 mt-2 text-sm">${lista}</ul>
      <p class="text-xs text-gris mt-2">Se aplica todo junto: si algo falla, no se modifica ningún código.</p>
      <div id="p2CodError" class="mt-3"></div>
      <div class="flex justify-end gap-2 mt-4">
        <button type="button" class="${U.BTN_SEC}" data-masivo-volver>Volver</button>
        <button type="button" id="p2MasAplicar" class="${U.BTN_PRIM}" data-masivo-aplicar>Confirmar y aplicar</button>
      </div>`;
  }

  /**
   * @param {{codigos:object[], opener:HTMLElement|null, onAplicado:Function, onConflicto:Function}} o
   *   codigos = los seleccionados (con su `actualizado`).
   */
  function abrir(o) {
    const editor = P.codInsumos.crearEditor([M.filaInsumo()], new Map(), 'Agregá al menos un insumo al juego.');
    let modo = 'agregar';
    let paso = 'juego';
    const leerModo = () => { const r = document.querySelector('input[name="p2MasModo"]:checked'); return r ? r.value : modo; };

    function revisar() {
      modo = leerModo();
      const filas = editor.filas();
      const e = filas.length ? M.errorFilas(filas) : 'Agregá al menos un insumo al juego.';
      if (e) return D.error(e);
      paso = 'confirmar';
      D.repintar('Confirmar insumos masivos', htmlConfirmacion(o.codigos, modo, filas), '[data-masivo-aplicar]');
    }
    async function aplicar() {
      D.error('');
      D.ocupado('p2MasAplicar', true, 'Aplicando…');
      try {
        const res = await P.api.codigos.masivo(M.payloadMasivo(o.codigos, editor.filas(), modo));
        D.cerrar();
        o.onAplicado(res.codigos.length);
      } catch (err) {
        if (P.api.esConflictoVersion(err)) { D.cerrar(); return o.onConflicto(err); }
        D.ocupado('p2MasAplicar', false);
        D.error(P.api.mensajeCodigo(err));
      }
    }
    function alClick(ev) {
      if (paso === 'juego') return editor.alClick(ev);
      if (ev.target.closest('[data-masivo-aplicar]')) aplicar();
      else if (ev.target.closest('[data-masivo-volver]')) {
        paso = 'juego';
        D.repintar('Aplicar juego de insumos', htmlJuego(o.codigos, modo, editor), '[data-ins-k="plu"]');
      }
    }
    D.abrir({
      titulo: 'Aplicar juego de insumos', html: htmlJuego(o.codigos, modo, editor), foco: '[data-ins-k="plu"]', opener: o.opener,
      alClick, alEntrada: ev => { if (paso === 'juego') editor.alEntrada(ev); }, alEnviar: () => { if (paso === 'juego') revisar(); },
    });
  }

  P.codMasivo = { abrir };
})();
