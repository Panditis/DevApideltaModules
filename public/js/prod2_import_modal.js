// Producción v2 · modal "Importar fórmula de SIGA": pide el PLU origen, muestra el diff (nuevos / quitados / cambiados)
// sin escribir nada y recién al confirmar aplica. Receta guardada → POST aplicar-importacion; receta nueva →
// devuelve la copia al controlador, que la vuelca al formulario (se guarda con el POST normal, con `importacion`).
// Usa <dialog id="dlgProd2Import"> de precios.html (showModal: foco atrapado y Escape cierran solos).
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const U = P.ui;
  const NUEVA = 'nueva';
  let ctx = null;

  const el = id => document.getElementById(id);
  const cuerpo = () => el('p2ImpCuerpo');
  // Nombre del producto: res.nombres[plu]; "—" si es null o el backend aún no manda `nombres`.
  let nombres = {};
  const producto = plu => esc(nombres[plu] || '—');
  const cantidad = i => (i ? `${fmtMoney(i.cantidad)} ${esc(i.unidad)}` : '—');

  function ponerError(texto) { el('p2ImpError').innerHTML = texto ? U.aviso('error', texto) : ''; }
  function ocupado(id, si, textoOcupado) {
    const b = el(id);
    if (!b) return;
    b.disabled = si;
    if (si) { b.dataset.txt = b.textContent; b.textContent = textoOcupado; } else if (b.dataset.txt) b.textContent = b.dataset.txt;
  }

  // ── paso 1: PLU origen ─────────────────────────────────────────────────────────────────────────
  function pintarPedido() {
    el('p2ImpTitulo').textContent = 'Importar fórmula de SIGA';
    cuerpo().innerHTML = `<form id="p2ImpForm" novalidate>
      <label for="p2ImpPlu" class="block text-sm font-semibold">PLU del producto con la fórmula en SIGA</label>
      <input id="p2ImpPlu" class="${U.INPUT} mt-1 w-full" inputmode="numeric" autocomplete="off" aria-describedby="p2ImpAyuda">
      <p id="p2ImpAyuda" class="text-xs text-gris mt-2">Se compara con la receta y no se escribe nada hasta que confirmes.</p>
      <label for="p2ImpKg" class="block text-sm font-semibold mt-3">Kilos que representa la receta</label>
      <input id="p2ImpKg" class="${U.INPUT} mt-1 w-full" inputmode="decimal" autocomplete="off" value="1" aria-describedby="p2ImpKgAyuda">
      <p id="p2ImpKgAyuda" class="text-xs text-gris mt-2">La fórmula de SIGA suele estar por 1 kg; las cantidades se multiplican por estos kilos.</p>
      <div id="p2ImpError" class="mt-2"></div>
      <div class="flex justify-end gap-2 mt-4">
        <button type="button" class="${U.BTN_SEC}" data-cerrar>Cancelar</button>
        <button type="submit" id="p2ImpVer" class="${U.BTN_PRIM}">Ver cambios</button>
      </div></form>`;
    el('p2ImpPlu').focus();
  }

  // Acepta coma o punto; null si no es un número finito > 0.
  function leerKg(texto) {
    const t = String(texto).trim().replace(',', '.');
    if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
    const n = Number(t);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  async function verCambios(ev) {
    ev.preventDefault();
    const plu = el('p2ImpPlu').value.trim();
    if (!/^\d+$/.test(plu)) return ponerError('Ingresá el PLU como número (solo dígitos).');
    const kg = leerKg(el('p2ImpKg').value);
    if (kg == null) return ponerError('Ingresá los kilos como número mayor a 0.');
    ponerError('');
    ocupado('p2ImpVer', true, 'Consultando SIGA…');
    try { pintarDiff({ kg, ...(await P.api.importarSiga(ctx.idReceta, plu, kg)) }); } catch (err) {
      ocupado('p2ImpVer', false);
      ponerError(P.api.mensaje(err));
    }
  }

  // ── paso 2: diff ───────────────────────────────────────────────────────────────────────────────
  function tabla(titulo, cols, filas) {
    if (!filas.length) return '';
    const cab = cols.map(c => `<th scope="col" class="${U.TH}">${c}</th>`).join('');
    return `<section class="mt-3"><h4 class="text-sm font-bold">${titulo} (${filas.length})</h4>
      <table class="w-full text-sm"><caption class="sr-only">${titulo}</caption><thead><tr>${cab}</tr></thead>
      <tbody>${filas.join('')}</tbody></table></section>`;
  }
  const fila = celdas => `<tr>${celdas.map(c => `<td class="${U.TD}">${c}</td>`).join('')}</tr>`;

  function htmlDiff(d) {
    const nuevos = d.nuevos.map(i => fila([esc(i.plu), producto(i.plu), cantidad(i)]));
    const quitados = d.quitados.map(i => fila([esc(i.plu), producto(i.plu), cantidad(i)]));
    const cambiados = d.cambiados.map(c => fila([esc(c.plu), producto(c.plu), cantidad(c.antes), cantidad(c.despues)]));
    const vacio = !nuevos.length && !quitados.length && !cambiados.length;
    return (vacio ? `<p class="mt-3 text-sm">La fórmula de SIGA coincide con los ingredientes actuales. Aplicar solo registra el origen y la fecha.</p>` : '')
      + tabla('Nuevos', ['PLU', 'Producto', 'Cantidad'], nuevos) + tabla('Quitados', ['PLU', 'Producto', 'Cantidad'], quitados)
      + tabla('Cambiados', ['PLU', 'Producto', 'Antes', 'Después'], cambiados);
  }

  function pintarDiff(res) {
    nombres = res.nombres || {};
    el('p2ImpTitulo').textContent = `Fórmula de SIGA · PLU ${res.pluOrigen}`;
    const nueva = ctx.idReceta === NUEVA;
    cuerpo().innerHTML = `${res.nombre ? `<p class="text-sm font-semibold">${esc(res.nombre)}</p>` : ''}
      <div class="mt-2">${U.aviso('warn', 'Solo se importan ingredientes en kg. Los envases, tapas y etiquetas de la fórmula no se copian: cargalos a mano como insumos de la receta.')}</div>
      <p class="text-xs text-gris mt-2">Cantidades para ${fmtMoney(res.kg)} kg.</p>
      <p class="text-xs text-gris mt-1">${nueva ? 'Reemplaza los ingredientes del formulario' : 'Reemplaza los ingredientes de la receta'}: quedarán ${res.copia.length}.</p>
      ${htmlDiff(res.diff)}
      <div id="p2ImpError" class="mt-3"></div>
      <div class="flex justify-end gap-2 mt-4">
        <button type="button" class="${U.BTN_SEC}" data-cerrar>Cancelar</button>
        <button type="button" id="p2ImpAplicar" class="${U.BTN_PRIM}">Aplicar</button>
      </div>`;
    el('p2ImpAplicar').addEventListener('click', () => aplicar(res));
    el('p2ImpAplicar').focus();
  }

  async function aplicar(res) {
    if (ctx.idReceta === NUEVA) {
      ctx.onCopiaNueva({ pluOrigen: res.pluOrigen, copia: res.copia, nombres: res.nombres || {}, kg: res.kg });
      return cerrar();
    }
    ocupado('p2ImpAplicar', true, 'Aplicando…');
    try {
      const receta = await P.api.aplicarImportacion(ctx.idReceta, res.pluOrigen, ctx.actualizado, res.kg);
      cerrar();
      ctx.onAplicada(receta);
    } catch (err) {
      if (P.api.esConflictoVersion(err)) { cerrar(); return ctx.onConflicto(err); }
      ocupado('p2ImpAplicar', false);
      ponerError(P.api.mensaje(err));
    }
  }

  function cerrar() { el('dlgProd2Import').close(); }

  /**
   * @param {{idReceta:string, actualizado:string|null, opener:HTMLElement|null,
   *   onAplicada:Function, onCopiaNueva:Function, onConflicto:Function}} opciones idReceta 'nueva' si no está guardada.
   */
  function abrir(opciones) {
    ctx = opciones;
    const dlg = el('dlgProd2Import');
    dlg.addEventListener('close', () => { if (ctx.opener && ctx.opener.isConnected) ctx.opener.focus(); }, { once: true });
    pintarPedido();
    dlg.showModal();
    el('p2ImpPlu').focus();
  }

  function iniciar() {
    const dlg = el('dlgProd2Import');
    dlg.addEventListener('submit', ev => { if (ev.target.id === 'p2ImpForm') verCambios(ev); });
    dlg.addEventListener('click', ev => { if (ev.target.closest('[data-cerrar]')) cerrar(); });
  }

  P.importModal = { abrir, iniciar };
})();
