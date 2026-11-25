// Producción v2 · editor de filas de insumos (PLU, cantidad, rol) reutilizado por el formulario de código y el
// juego de insumos masivo. crearEditor() guarda sus filas en una clausura y las reemplaza (nunca las muta).
// El host pone editor.html() en el diálogo y reenvía a alClick / alEntrada los eventos del diálogo.
// Usa esc() y fmtMoney() de precios_comun.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const U = P.ui;
  const M = P.codModelo;
  const ID = 'p2CodInsumos';

  const celda = (i, k, valor, etiqueta, extra = '') =>
    `<input class="${U.INPUT} w-full" data-ins-i="${i}" data-ins-k="${k}" value="${esc(valor)}" aria-label="${etiqueta}" ${extra}>`;

  function filaHtml(f, i, info) {
    const dato = info.get(f.plu.trim());
    const roles = M.ROLES.map(r => `<option value="${r}"${r === f.rol ? ' selected' : ''}>${r}</option>`).join('');
    const td = (h, cls = '') => `<td class="${U.TD} ${cls}">${h}</td>`;
    const costo = dato ? (dato.costoUnit === undefined ? '—' : dato.costoUnit == null ? `<span class="${U.CHIP} bg-crit/10 text-crit">Sin costo</span>` : `$ ${fmtMoney(dato.costoUnit)}`) : '—';
    return `<tr>
      ${td(celda(i, 'plu', f.plu, `PLU del insumo ${i + 1}`, 'inputmode="numeric" autocomplete="off"'), 'w-28')}
      ${td(dato && dato.nombre ? esc(dato.nombre) : '—')}
      ${td(celda(i, 'cantidad', f.cantidad, `Cantidad del insumo ${i + 1}`, 'type="number" min="0" step="any"'), 'w-24')}
      ${td(`<select class="${U.INPUT} w-full" data-ins-i="${i}" data-ins-k="rol" aria-label="Rol del insumo ${i + 1}">${roles}</select>`, 'w-28')}
      ${td(costo, 'text-right tabular-nums whitespace-nowrap')}
      ${td(`<button type="button" class="${U.BTN_QUITAR}" data-ins-accion="quitar" data-ins-i="${i}" aria-label="Quitar insumo ${i + 1}">✕</button>`, 'w-10 text-right')}
    </tr>`;
  }

  function tabla(filas, info, vacio) {
    const cab = ['PLU', 'Producto', 'Cantidad', 'Rol', 'Costo unit.', ''].map((h, n) =>
      `<th scope="col" class="${U.TH}${n === 4 ? ' text-right' : ''}">${h || '<span class="sr-only">Acciones</span>'}</th>`).join('');
    const cuerpo = filas.length ? filas.map((f, i) => filaHtml(f, i, info)).join('')
      : `<tr><td colspan="6" class="px-2 py-3 text-sm text-gris">${vacio}</td></tr>`;
    return `<table class="w-full text-sm"><caption class="sr-only">Insumos</caption><thead><tr>${cab}</tr></thead><tbody>${cuerpo}</tbody></table>
      <button type="button" class="${U.BTN_SEC} mt-2" data-ins-accion="agregar">Agregar insumo</button>`;
  }

  /**
   * @param {Array} filasIniciales filas {plu, cantidad, rol} (strings)
   * @param {Map} info plu → {nombre, costoUnit} de lo ya guardado; un PLU nuevo muestra "—"
   * @param {string} vacio texto cuando no hay filas
   */
  function crearEditor(filasIniciales, info = new Map(), vacio = 'Sin insumos.') {
    let filas = filasIniciales;
    let datos = info;
    const pintar = () => { document.getElementById(ID).innerHTML = tabla(filas, datos, vacio); };
    return {
      html: () => `<div id="${ID}">${tabla(filas, datos, vacio)}</div>`,
      filas: () => filas,
      // Reemplaza las filas (y suma nombres conocidos) y repinta; lo usa el panel de la fórmula de SIGA.
      reemplazar(nuevas, extra = new Map()) { filas = nuevas; datos = new Map([...datos, ...extra]); pintar(); },
      alEntrada(ev) {
        const d = ev.target.dataset;
        if (d.insK === undefined) return;
        filas = filas.map((f, i) => (i === Number(d.insI) ? { ...f, [d.insK]: ev.target.value } : f));
      },
      alClick(ev) {
        const b = ev.target.closest('[data-ins-accion]');
        if (!b) return;
        filas = b.dataset.insAccion === 'agregar' ? [...filas, M.filaInsumo()] : filas.filter((_, i) => i !== Number(b.dataset.insI));
        pintar();
        const ult = document.querySelector(`#${ID} [data-ins-i="${filas.length - 1}"][data-ins-k="plu"]`);
        if (b.dataset.insAccion === 'agregar' && ult) ult.focus();
      },
    };
  }

  P.codInsumos = { crearEditor };
})();
