// Producción v2 · formulario de alta/edición de un código de una receta o familia (PLU, tipo, kg usados, insumos).
// Las variantes bulto/pack se editan acá solo en sus insumos (el resto lo fija su minorista). El margen no se
// muestra: el borrador lo preserva y el PUT lo reenvía. Se abre en el diálogo compartido (prod2_codigos_dialogo.js).
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const U = P.ui;
  const M = P.codModelo;
  const D = P.dialogo;
  const F = P.codFormula;
  const FR = P.codFraccionado;

  const campo = (id, etiqueta, html, ayuda = '') => `<div><label for="${id}" class="block text-xs font-semibold text-gris mb-1">${etiqueta}</label>${html}${ayuda}</div>`;

  const KG = {
    receta: ['Kg de receta usados', 'Peso de la receta por unidad vendida, en kg.'],
    familia: ['Kg de materia prima usados', 'Materia prima granel por unidad vendida, en kg.'],
  };

  function htmlCampos(b, editando, tipoDueno) {
    const [etiquetaKg, ayudaKg] = KG[tipoDueno] || KG.receta;
    if (b.variante) {
      return `<p class="text-sm">Variante <b>${esc(b.variante.tipo)}</b> de ${esc(b.variante.deMinorista)}: ${esc(P.ui.cant(b.variante.unidades))} kg de receta. Sus insumos propios (caja, etc.) se suman al costo.</p>`;
    }
    const tipos = [['minorista', 'Minorista'], ['mayorista', 'Mayorista exclusivo']]
      .map(([v, t]) => `<option value="${v}"${v === b.tipo ? ' selected' : ''}>${t}</option>`).join('');
    return `<div class="grid grid-cols-3 gap-3">
      ${campo('p2CodPlu', 'PLU', `<input id="p2CodPlu" class="${U.INPUT} w-full" value="${esc(b.plu)}" inputmode="numeric" autocomplete="off"${editando ? ' readonly' : ''}>` +
        `<button type="button" class="${U.BTN_SEC} mt-1 w-full" data-fm-traer>Traer fórmula de SIGA</button>`)}
      ${campo('p2CodTipo', 'Tipo', `<select id="p2CodTipo" class="${U.INPUT} w-full">${tipos}</select>`)}
      ${campo('p2CodKg', etiquetaKg, `<input id="p2CodKg" class="${U.INPUT} w-full" value="${esc(b.kgMP)}" type="number" min="0" step="any" aria-describedby="p2CodKgAyuda">`,
        `<p id="p2CodKgAyuda" class="text-xs text-gris mt-1">${ayudaKg}</p>`)}
    </div>`;
  }

  function html(b, editando, editor, tipoDueno, panel) {
    return `<form id="p2CodForm" novalidate>
      ${htmlCampos(b, editando, tipoDueno)}
      ${b.variante ? '' : FR.panelHtml(b.fraccionado)}
      ${b.variante ? '' : panel.html()}
      <h4 class="font-disp text-sm font-bold text-ink mt-4 mb-1">Insumos del código</h4>
      ${editor.html()}
      <div id="p2CodError" class="mt-3"></div>
      <div class="flex justify-end gap-2 mt-4">
        <button type="button" class="${U.BTN_SEC}" data-cerrar>Cancelar</button>
        <button type="submit" id="p2CodGuardar" class="${U.BTN_PRIM}">Guardar código</button>
      </div></form>`;
  }

  // Lee los inputs del encabezado (PLU, tipo, kg) sobre el borrador. Las variantes no los tienen.
  function leerCampos(b) {
    const v = id => { const n = document.getElementById(id); return n ? n.value : null; };
    if (b.variante) return b;
    return { ...b, plu: v('p2CodPlu') ?? b.plu, tipo: v('p2CodTipo') ?? b.tipo, kgMP: v('p2CodKg') ?? b.kgMP, fraccionado: FR.leer(b.fraccionado) };
  }

  /**
   * @param {{dueno:{tipo:string, id:string}, codigo:object|null, opener:HTMLElement|null,
   *   onGuardado:Function, onConflicto:Function}} o codigo null = alta.
   */
  function abrir(o) {
    const editando = Boolean(o.codigo);
    const base = M.aBorrador(o.codigo || {});
    const editor = P.codInsumos.crearEditor(base.insumos, M.infoInsumos(o.codigo), 'Sin insumos: envases, tapas o etiquetas del código se cargan acá.');
    const panel = F.crearPanel({
      plu: () => (document.getElementById('p2CodPlu') || {}).value || '',
      usar(filasPanel, quitar) {
        editor.reemplazar(F.aplicar(editor.filas(), filasPanel, quitar), F.infoNombres(filasPanel));
        D.error('');
      },
    });
    const alClick = ev => {
      if (ev.target.closest('[data-fm-traer]')) return panel.traer();
      panel.alClick(ev);
      editor.alClick(ev);
    };
    const alEntrada = ev => { FR.alEntrada(ev); panel.alEntrada(ev); editor.alEntrada(ev); };
    async function enviar() {
      const b = { ...leerCampos(base), insumos: editor.filas() };
      const errores = M.validar(b);
      if (errores.length) return D.error(errores.join(' '));
      D.error('');
      D.ocupado('p2CodGuardar', true, 'Guardando…');
      try {
        const payload = M.aPayload(b, o.dueno);
        if (editando) await P.api.codigos.guardar(b.plu, payload); else await P.api.codigos.crear(payload);
        D.cerrar();
        o.onGuardado(`Código ${b.plu.trim()} guardado.`);
      } catch (err) {
        if (P.api.esConflictoVersion(err)) { D.cerrar(); return o.onConflicto(err); }
        D.ocupado('p2CodGuardar', false);
        D.error(P.api.mensajeCodigo(err));
      }
    }
    D.abrir({
      titulo: editando ? `Editar código ${o.codigo.plu}` : 'Agregar código', html: html(base, editando, editor, o.dueno.tipo, panel),
      foco: editando ? '#p2CodKg, [data-ins-k="plu"]' : '#p2CodPlu', opener: o.opener,
      alClick, alEntrada, alEnviar: enviar,
    });
    if (!base.variante) FR.iniciarPanel(base.fraccionado);
    const cuerpo = document.getElementById('p2CodCuerpo');
    cuerpo.onkeydown = panel.alTecla;
    const campoPlu = document.getElementById('p2CodPlu');
    if (campoPlu && !editando) {
      campoPlu.addEventListener('blur', () => { if (F.puedeAuto(editando, editor.filas(), campoPlu.value, panel.ultimo())) panel.traer(); });
    }
  }

  P.codForm = { abrir };
})();
