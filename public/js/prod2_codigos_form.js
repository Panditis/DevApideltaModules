// Producción v2 · formulario de alta/edición de un código de una receta o familia (PLU, tipo, kg usados, insumos).
// Las variantes bulto/pack no se editan acá (su costo sale del código base). El margen no se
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

  // Solo etiquetado: PLU (con "Traer fórmula": los insumos salen de SIGA) y tipo + costo manual ($/unid) y mano de obra (min/unidad); sin kg.
  function htmlCamposEtiquetado(b, editando, base) {
    const tipos = [['minorista', 'Minorista'], ['mayorista', 'Mayorista exclusivo']]
      .map(([v, t]) => `<option value="${v}"${v === b.tipo ? ' selected' : ''}>${t}</option>`).join('');
    const num = (id, v, ayuda) => `<input id="${id}" class="${U.INPUT} w-full" value="${esc(v)}" type="number" min="0" step="any" aria-describedby="${id}Ayuda"><p id="${id}Ayuda" class="text-xs text-gris mt-1">${ayuda}</p>`;
    return `<div class="grid grid-cols-2 gap-3">
      ${campo('p2CodPlu', 'PLU del producto', `<input id="p2CodPlu" class="${U.INPUT} w-full" value="${esc(b.plu)}" inputmode="numeric" autocomplete="off"${editando ? ' readonly' : ''}>` +
        `<button type="button" class="${U.BTN_SEC} mt-1 w-full" data-fm-traer>Traer fórmula de SIGA</button>`)}
      ${campo('p2CodTipo', 'Tipo', `<select id="p2CodTipo" class="${U.INPUT} w-full">${tipos}</select>`)}
      ${campo('p2CodCostoManual', 'Costo manual ($/unid, opcional)', num('p2CodCostoManual', b.costoManual, 'Si lo cargás, pisa al costo del producto (reventa o sistema).'))}
      ${campo('p2CodManoObra', 'Mano de obra (min/unidad)', num('p2CodManoObra', b.manoObraMin, 'Se valúa con el costo por hora de Costos compartidos.'))}
    </div>${fuenteCostoHtml(b.fuenteCosto, base)}`;
  }

  // Radios "Costo del producto": automático / sistema / última compra. Con el código ya costeado, cada opción muestra su valor.
  function fuenteCostoHtml(fuente, base) {
    const monto = n => (n == null ? 'sin dato' : `$ ${fmtMoney(n)}`);
    const b = base && base.tipo === 'propio' ? base : null;
    const fecha = b && b.fechaUltimaCompra ? M.fechaCorta(b.fechaUltimaCompra) : '';
    const ops = [
      [null, 'Automático', 'sistema; última compra si hay compra hoy'],
      ['sistema', 'Sistema', b ? monto(b.costoSistema) : ''],
      ['ultimaCompra', 'Última compra', b ? `${monto(b.costoUltimaCompra)}${fecha ? ` (${fecha})` : ''}` : ''],
    ];
    const radios = ops.map(([v, t, ayuda]) => `<label class="flex items-start gap-2 text-sm cursor-pointer"><input type="radio" name="p2CodFuente" value="${v || 'auto'}" class="mt-1 accent-verde"${v === (fuente || null) ? ' checked' : ''}>
      <span><b class="text-ink">${t}</b>${ayuda ? ` <span class="text-gris">— ${ayuda}</span>` : ''}</span></label>`).join('');
    return `<fieldset class="mt-3" aria-describedby="p2CodFuenteAyuda"><legend class="block text-xs font-semibold text-gris mb-1">Costo del producto</legend><div class="flex flex-col gap-1">${radios}</div>
      <p id="p2CodFuenteAyuda" class="text-xs text-gris mt-1">El costo manual, si lo cargás, pisa a todas estas opciones.</p></fieldset>`;
  }
  const leerFuente = () => { const n = document.querySelector('input[name="p2CodFuente"]:checked'); return n ? M.fuenteCostoDe(n.value) : null; };

  function htmlCampos(b, editando, tipoDueno, base) {
    if (tipoDueno === 'etiquetado') return htmlCamposEtiquetado(b, editando, base);
    const [etiquetaKg, ayudaKg] = KG[tipoDueno] || KG.receta;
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

  // Radios "Producto final / Fraccionado" (name configurable: el form de código y el de variante manual).
  function ventaHtml(venta, name = 'p2CodVenta') {
    const radios = M.VENTAS.map(([v, t, ayuda]) => `<label class="flex items-start gap-2 text-sm cursor-pointer"><input type="radio" name="${name}" value="${v}" class="mt-1 accent-verde"${v === venta ? ' checked' : ''}>
      <span><b class="text-ink">${t}</b> <span class="text-gris">— ${ayuda}</span></span></label>`).join('');
    return `<fieldset class="mt-3"><legend class="block text-xs font-semibold text-gris mb-1">Cómo se vende</legend><div class="flex flex-col gap-1">${radios}</div></fieldset>`;
  }
  const leerVenta = (name = 'p2CodVenta') => { const n = document.querySelector(`input[name="${name}"]:checked`); return n ? n.value : null; };

  function html(b, editando, editor, tipoDueno, panel, base) {
    const etiq = tipoDueno === 'etiquetado';
    return `<form id="p2CodForm" novalidate>
      ${htmlCampos(b, editando, tipoDueno, base)}
      ${etiq ? panel.html() : `${ventaHtml(b.venta)}${FR.panelHtml(b.fraccionado)}${panel.html()}`}
      <h4 class="font-disp text-sm font-bold text-ink mt-4 mb-1">Insumos del código</h4>
      ${editor.html()}
      <div id="p2CodError" class="mt-3"></div>
      <div class="flex justify-end gap-2 mt-4">
        <button type="button" class="${U.BTN_SEC}" data-cerrar>Cancelar</button>
        <button type="submit" id="p2CodGuardar" class="${U.BTN_PRIM}">Guardar código</button>
      </div></form>`;
  }

  // Lee los inputs del encabezado (PLU, tipo, kg) sobre el borrador.
  function leerCampos(b) {
    const v = id => { const n = document.getElementById(id); return n ? n.value : null; };
    if (document.getElementById('p2CodManoObra')) {
      return { ...b, plu: v('p2CodPlu') ?? b.plu, tipo: v('p2CodTipo') ?? b.tipo, costoManual: v('p2CodCostoManual') ?? b.costoManual, fuenteCosto: leerFuente(), manoObraMin: v('p2CodManoObra') ?? b.manoObraMin };
    }
    return { ...b, plu: v('p2CodPlu') ?? b.plu, tipo: v('p2CodTipo') ?? b.tipo, kgMP: v('p2CodKg') ?? b.kgMP, venta: leerVenta() ?? b.venta, fraccionado: FR.leer(b.fraccionado) };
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
      const errores = M.validar(b, o.dueno);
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
      titulo: editando ? `Editar código ${o.codigo.plu}` : 'Agregar código', html: html(base, editando, editor, o.dueno.tipo, panel, o.codigo && o.codigo.costeo && o.codigo.costeo.base),
      foco: editando ? '#p2CodKg, #p2CodManoObra, [data-ins-k="plu"]' : '#p2CodPlu', opener: o.opener,
      alClick, alEntrada, alEnviar: enviar,
    });
    if (o.dueno.tipo !== 'etiquetado') FR.iniciarPanel(base.fraccionado);
    const cuerpo = document.getElementById('p2CodCuerpo');
    cuerpo.onkeydown = panel.alTecla;
    const campoPlu = document.getElementById('p2CodPlu');
    if (campoPlu && !editando) {
      campoPlu.addEventListener('blur', () => { if (F.puedeAuto(editando, editor.filas(), campoPlu.value, panel.ultimo())) panel.traer(); });
    }
  }

  P.codForm = { abrir, ventaHtml, leerVenta, fuenteCostoHtml };
})();
