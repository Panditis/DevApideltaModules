// Producción v2 · editor de una receta (pestañas Receta, Costos, Códigos y Márgenes). Modelo del formulario + HTML + eventos.
// El borrador es inmutable: cada cambio devuelve un objeto nuevo y se lo pasa al controlador (prod2_recetas.js).
// Punto de extensión: PESTANAS + HTML_PESTANA (agregar acá las pestañas de etapas siguientes).
// Usa esc() de precios_comun.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const U = P.ui;
  const C = P.costeo;
  const ROLES = ['envase', 'tapa', 'bolsa', 'etiqueta', 'otro'];
  const PESTANAS = [{ id: 'receta', texto: 'Receta' }, { id: 'costos', texto: 'Costos' }, { id: 'codigos', texto: 'Códigos' }, { id: 'margenes', texto: 'Márgenes' }];
  const FILA_NUEVA = {
    ingredientes: () => ({ plu: '', cantidad: '', unidad: 'kg' }),
    insumos: () => ({ plu: '', cantidad: '1', rol: 'envase' }),
    receta: () => ({ recetaId: '', cantidad: '', unidad: 'kg' }), // subreceta como ingrediente (kg)
  };
  const LISTA_DE = { ing: 'ingredientes', ins: 'insumos' };

  // ── modelo del formulario ──────────────────────────────────────────────────────────────────────
  const s = v => (v == null ? '' : String(v));

  function aBorrador(r = {}) {
    return {
      id: r.id ?? null,
      actualizado: r.actualizado ?? null,
      nombre: s(r.nombre),
      rindeKg: s(r.rindeKg),
      mermaPct: s(r.mermaPct ?? 0),
      ingredientes: (r.ingredientes || []).map(i => (C.esSub(i)
        ? { recetaId: s(i.recetaId), cantidad: s(i.cantidad), unidad: 'kg' }
        : { plu: s(i.plu), cantidad: s(i.cantidad), unidad: i.unidad || 'kg' })),
      insumos: (r.insumos || []).map(i => ({ plu: s(i.plu), cantidad: s(i.cantidad), rol: i.rol || 'envase' })),
      costosIndirectos: U.conceptos.aLista(r.costosIndirectos),
      ...U.tiempos.aBorrador(r),
      importacion: r.importacion ?? null,
    };
  }

  // Borrador → cuerpo para POST/PUT. Lo que no es número llega como null y el backend lo rechaza con su mensaje.
  function aPayload(b) {
    return {
      nombre: b.nombre.trim(),
      rindeKg: C.num(b.rindeKg),
      mermaPct: C.num(b.mermaPct) ?? 0,
      ingredientes: b.ingredientes.map(i => (C.esSub(i)
        ? { recetaId: i.recetaId.trim(), cantidad: C.num(i.cantidad) }
        : { plu: i.plu.trim(), cantidad: C.num(i.cantidad), unidad: i.unidad })),
      insumos: b.insumos.map(i => ({ plu: i.plu.trim(), cantidad: C.num(i.cantidad), rol: i.rol })),
      costosIndirectos: U.conceptos.aPayload(b.costosIndirectos),
      ...U.tiempos.aPayload(b),
      importacion: b.importacion,
    };
  }

  const validar = b => [...U.conceptos.validar(b.costosIndirectos, 'Costos indirectos'), ...U.tiempos.validar(b)];

  // Un input del formulario → borrador nuevo (data-campo | data-fila + data-i + data-k).
  function aplicarCambio(b, el) {
    const d = el.dataset;
    if (d.campo) return { ...b, [d.campo]: el.value };
    if (!d.fila) return b;
    const lista = LISTA_DE[d.fila];
    return { ...b, [lista]: b[lista].map((f, i) => (i === Number(d.i) ? { ...f, [d.k]: el.value } : f)) };
  }

  const agregarFila = (b, lista, fila = lista) => ({ ...b, [lista]: [...b[lista], FILA_NUEVA[fila]()] });
  const quitarFila = (b, lista, i) => ({ ...b, [lista]: b[lista].filter((_, n) => n !== i) });

  // ── HTML ───────────────────────────────────────────────────────────────────────────────────────
  const campo = (id, etiqueta, valor, extra = '') => `<div><label for="${id}" class="block text-xs font-semibold text-gris mb-1">${etiqueta}</label>
    <input id="${id}" class="${U.INPUT} w-full" value="${esc(valor)}" ${extra}></div>`;
  const celdaIn = (fila, i, k, valor, etiqueta, extra = '') =>
    `<input class="${U.INPUT} w-full" data-fila="${fila}" data-i="${i}" data-k="${k}" value="${esc(valor)}" aria-label="${etiqueta}" ${extra}>`;

  function opciones(lista, actual) {
    return lista.map(o => `<option value="${o}"${o === actual ? ' selected' : ''}>${o}</option>`).join('');
  }

  // Select de subreceta: recetas del listado sin la actual, sin las ya elegidas en otras filas, por nombre.
  function selectReceta(f, i, b, recetas) {
    const otras = new Set(b.ingredientes.filter((x, n) => n !== i && C.esSub(x)).map(x => x.recetaId));
    const lista = recetas.filter(r => r.id !== b.id && (r.id === f.recetaId || !otras.has(r.id)))
      .sort((x, y) => x.nombre.localeCompare(y.nombre, 'es'));
    const huerfana = f.recetaId && !lista.some(r => r.id === f.recetaId) ? [{ id: f.recetaId, nombre: `Receta ${f.recetaId}` }] : [];
    const ops = [{ id: '', nombre: 'Elegí una receta' }, ...huerfana, ...lista]
      .map(r => `<option value="${esc(r.id)}"${r.id === f.recetaId ? ' selected' : ''}>${esc(r.nombre)}</option>`).join('');
    return `<select class="${U.INPUT} w-full" data-fila="ing" data-i="${i}" data-k="recetaId" aria-label="Receta del ingrediente ${i + 1}">${ops}</select>`;
  }

  function filaSubHtml(f, i, b, recetas) {
    const td = (html, cls = '') => `<td class="${U.TD} ${cls}">${html}</td>`;
    return `<tr>
      <td class="${U.TD}" colspan="2"><div class="flex items-center gap-2"><span class="${U.CHIP} bg-verde/10 text-verde shrink-0">Receta</span>${selectReceta(f, i, b, recetas)}</div></td>
      ${td(celdaIn('ing', i, 'cantidad', f.cantidad, `Cantidad (kg) del ingrediente ${i + 1}`, 'type="number" min="0" step="any"'), 'w-28')}
      ${td('kg', 'w-28')}
      ${td(`<span data-calc="ing-cu-${i}"></span>`, 'text-right tabular-nums whitespace-nowrap')}
      ${td(`<span data-calc="ing-imp-${i}"></span>`, 'text-right tabular-nums whitespace-nowrap')}
      ${td(`<span data-calc="ing-fu-${i}"></span>`)}
      ${td(`<button type="button" class="${U.BTN_QUITAR}" data-accion="quitar" data-lista="ingredientes" data-i="${i}" aria-label="Quitar ingrediente ${i + 1}">✕</button>`, 'w-10 text-right')}
    </tr>`;
  }

  function filaHtml(tipo, f, i, b, recetas) {
    if (C.esSub(f)) return filaSubHtml(f, i, b, recetas);
    const ing = tipo === 'ing';
    const n = i + 1;
    const lbl = ing ? `ingrediente ${n}` : `insumo ${n}`;
    const select = (k, lista, actual) => `<select class="${U.INPUT} w-full" data-fila="${tipo}" data-i="${i}" data-k="${k}" aria-label="${k === 'rol' ? 'Rol' : 'Unidad'} del ${lbl}">${opciones(lista, actual)}</select>`;
    const td = (html, cls = '') => `<td class="${U.TD} ${cls}">${html}</td>`;
    return `<tr>
      ${td(celdaIn(tipo, i, 'plu', f.plu, `PLU del ${lbl}`, 'inputmode="numeric" autocomplete="off"'), 'w-28')}
      ${td(`<span data-calc="${tipo}-nom-${i}"></span>`)}
      ${td(celdaIn(tipo, i, 'cantidad', f.cantidad, `Cantidad del ${lbl}`, 'type="number" min="0" step="any"'), 'w-28')}
      ${td(ing ? select('unidad', ['kg', 'unid'], f.unidad) : select('rol', ROLES, f.rol), 'w-28')}
      ${td(`<span data-calc="${tipo}-cu-${i}"></span>`, 'text-right tabular-nums whitespace-nowrap')}
      ${td(`<span data-calc="${tipo}-imp-${i}"></span>`, 'text-right tabular-nums whitespace-nowrap')}
      ${td(`<span data-calc="${tipo}-fu-${i}"></span>`)}
      ${td(`<button type="button" class="${U.BTN_QUITAR}" data-accion="quitar" data-lista="${LISTA_DE[tipo]}" data-i="${i}" aria-label="Quitar ${lbl}">✕</button>`, 'w-10 text-right')}
    </tr>`;
  }

  function tablaFilas({ tipo, titulo, vacio, cabRol, filas, b, recetas }) {
    const cols = [['PLU'], ['Producto'], ['Cantidad'], [cabRol], ['Costo unit.', true], ['Importe', true], ['Fuente'], ['']].filter(Boolean);
    const cab = cols.map(([h, der]) => `<th scope="col" class="${U.TH}${der ? ' text-right' : ''}">${h || '<span class="sr-only">Acciones</span>'}</th>`).join('');
    const cuerpo = filas.length ? filas.map((f, i) => filaHtml(tipo, f, i, b, recetas)).join('')
      : `<tr><td colspan="8" class="px-2 py-4 text-sm text-gris">${vacio}</td></tr>`;
    const total = tipo === 'ing' && filas.length ? `<tfoot><tr>
      <th scope="row" colspan="2" class="${U.TD} text-left font-bold text-ink">Total</th>
      <td class="${U.TD} font-bold tabular-nums whitespace-nowrap"><span data-calc="ing-total-cant"></span></td>
      <td class="${U.TD}"></td><td class="${U.TD}"></td>
      <td class="${U.TD} text-right font-bold tabular-nums whitespace-nowrap"><span data-calc="ing-total-imp"></span></td>
      <td class="${U.TD}" colspan="2"></td></tr></tfoot>` : '';
    return `<table class="w-full text-sm"><caption class="sr-only">${titulo}</caption><thead><tr>${cab}</tr></thead><tbody>${cuerpo}</tbody>${total}</table>`;
  }

  function htmlReceta(b, { recetas = [] } = {}) {
    const ingredientes = tablaFilas({
      tipo: 'ing', titulo: 'Ingredientes de la receta', cabRol: 'Unidad', filas: b.ingredientes, b, recetas,
      vacio: 'Sin ingredientes: agregá al menos uno o importá la fórmula desde SIGA.',
    });
    const insumos = tablaFilas({
      tipo: 'ins', titulo: 'Insumos propios de la receta', cabRol: 'Rol', filas: b.insumos, b, recetas,
      vacio: 'Sin insumos. Envases, tapas, bolsas y etiquetas se cargan a mano acá.',
    });
    const seccion = (id, titulo, tabla, accion) => `<section aria-labelledby="${id}" class="mt-5">
      <div class="flex items-center gap-2 mb-1"><h3 id="${id}" class="font-disp text-sm font-bold text-ink">${titulo}</h3><div class="ml-auto flex gap-2">${accion}</div></div>${tabla}</section>`;
    const btn = (txt, accion, lista) => `<button type="button" class="${U.BTN_SEC}" data-accion="${accion}"${lista ? ` data-lista="${lista}"` : ''}>${txt}</button>`;
    return `<div class="grid grid-cols-[minmax(0,2fr)_1fr_1fr] gap-3">
      ${campo('p2-nombre', 'Nombre de la receta', b.nombre, 'data-campo="nombre" autocomplete="off" maxlength="120"')}
      ${campo('p2-rinde', 'Rinde (kg por lote)', b.rindeKg, 'data-campo="rindeKg" type="number" min="0" step="any"')}
      ${campo('p2-merma', 'Merma (%)', b.mermaPct, 'data-campo="mermaPct" type="number" min="0" max="99.99" step="any"')}
    </div>
    ${seccion('p2-t-ing', 'Ingredientes', ingredientes, `${btn('Importar fórmula de SIGA', 'importar')}${btn('Agregar ingrediente', 'agregar', 'ingredientes')}${btn('Agregar receta', 'agregar-receta', 'ingredientes')}`)}
    ${seccion('p2-t-ins', 'Insumos de la receta', insumos, btn('Agregar insumo', 'agregar', 'insumos'))}`;
  }

  function htmlCostos(b) {
    return `${U.tiempos.html(b, { id: 'p2-tm-t', base: 'p2-tm', lote: 'por lote' })}
      ${U.conceptos.html(b, { campo: 'costosIndirectos', id: 'p2-ci-t', titulo: 'Costos indirectos ($/kg)', ayuda: 'En $ por kg producido; se suman al costo de ingredientes e insumos.' })}
      <h3 class="font-disp text-sm font-bold text-ink mt-5 mb-2">Desglose</h3>
      <div data-calc="desglose"></div>
      <p class="text-xs text-gris mt-2">Con PLU o recetas nuevos, el costo se valúa al guardar.</p>`;
  }

  // Los códigos los pinta y maneja prod2_codigos.js dentro de #p2Codigos (ver P.codigos.montar en prod2_recetas.js).
  const htmlCodigos = () => '<div id="p2Codigos"></div>';
  // Los márgenes de producción los pinta y maneja prod2_margenes.js dentro de #p2Margenes.
  const htmlMargenes = () => '<div id="p2Margenes"></div>';
  const HTML_PESTANA = { receta: htmlReceta, costos: htmlCostos, codigos: htmlCodigos, margenes: htmlMargenes };

  function htmlTabs(activa) {
    const tabs = PESTANAS.map(t => {
      const on = t.id === activa;
      return `<button type="button" role="tab" id="p2-tab-${t.id}" data-tab="${t.id}" aria-selected="${on}" aria-controls="p2-panel-edit" tabindex="${on ? 0 : -1}"
        class="px-4 py-2 text-sm font-semibold border-b-2 ${on ? 'border-verde text-verde' : 'border-transparent text-gris hover:text-ink'} focus-visible:outline focus-visible:outline-2 focus-visible:outline-verde">${t.texto}</button>`;
    }).join('');
    return `<div role="tablist" aria-label="Secciones de la receta" class="flex gap-1 border-b border-borde mt-4">${tabs}</div>`;
  }

  function htmlCabecera(e) {
    const b = e.borrador;
    const imp = b.importacion ? `Importada de SIGA (PLU ${esc(b.importacion.pluOrigen)}) el ${U.fecha(b.importacion.fecha)}` : 'Receta propia';
    const guardando = e.guardando;
    return `<div class="flex items-start gap-4 flex-wrap">
      <div class="min-w-0 flex-1">
        <h2 class="font-disp text-lg font-bold text-ink truncate">${esc(b.nombre) || 'Nueva receta'}</h2>
        <p class="text-xs text-gris">${imp}</p>
        <span id="p2-sucio" class="${U.CHIP} bg-warn/10 text-warn mt-1 hidden">Cambios sin guardar</span>
      </div>
      <div data-calc="resumen" class="text-right"></div>
      <div class="flex gap-2 items-center">
        ${b.id ? `<button type="button" class="${U.BTN_PELIGRO}" data-accion="eliminar"${guardando ? ' disabled' : ''}>Eliminar</button>` : `<button type="button" class="${U.BTN_SEC}" data-accion="descartar">Cancelar</button>`}
        <button type="button" class="${U.BTN_PRIM}" data-accion="guardar"${guardando ? ' disabled' : ''}>${guardando ? 'Guardando…' : 'Guardar'}</button>
      </div></div>`;
  }

  // e = { borrador, costos, tab, mensaje:{tipo,texto}|null, guardando }
  function html(e) {
    const msg = e.mensaje ? `<div class="mt-3">${U.aviso(e.mensaje.tipo, e.mensaje.texto)}</div>` : '';
    return `${htmlCabecera(e)}${msg}${htmlTabs(e.tab)}
      <div id="p2-panel-edit" role="tabpanel" aria-labelledby="p2-tab-${e.tab}" class="pt-4">${HTML_PESTANA[e.tab](e.borrador, e)}</div>`;
  }

  // ── eventos (delegados en el contenedor; acc = acciones del controlador) ───────────────────────
  function enlazar(root, acc) {
    root.addEventListener('input', ev => {
      const t = ev.target;
      if (t.matches('[data-k="recetaId"]')) { // al elegir receta se repinta: las otras filas ya no la ofrecen
        return acc.estructura(b => aplicarCambio(b, t), null, `[data-fila="ing"][data-i="${t.dataset.i}"][data-k="recetaId"]`);
      }
      if (ev.target.matches('[data-campo],[data-fila]')) acc.editar(b => aplicarCambio(b, ev.target));
    });
    const accCc = { editar: acc.editar, estructura: (fn, foco) => acc.estructura(fn, null, foco) };
    U.conceptos.enlazar(root, accCc);
    U.tiempos.enlazar(root, accCc);
    root.addEventListener('click', ev => {
      const el = ev.target.closest('[data-accion],[data-tab]');
      if (!el) return;
      if (el.dataset.tab) return acc.pestana(el.dataset.tab);
      const lista = el.dataset.lista;
      const hacer = {
        agregar: () => acc.estructura(b => agregarFila(b, lista), lista),
        'agregar-receta': () => acc.estructura(b => agregarFila(b, lista, 'receta'), lista),
        quitar: () => acc.estructura(b => quitarFila(b, lista, Number(el.dataset.i))),
        guardar: acc.guardar, eliminar: acc.eliminar, descartar: acc.descartar, importar: () => acc.importar(el),
      }[el.dataset.accion];
      if (hacer) hacer();
    });
    root.addEventListener('keydown', ev => { // flechas entre pestañas
      const t = ev.target.closest('[role="tab"]');
      if (!t || !['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
      const ids = PESTANAS.map(x => x.id);
      const sig = ids[(ids.indexOf(t.dataset.tab) + (ev.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length];
      acc.pestana(sig);
    });
  }

  // Rinde del borrador tras importar con `kg`: solo se precarga si no hay uno cargado (vacío/0).
  const rindeAlImportar = (b, kg) => (C.num(b.rindeKg) > 0 || !(kg > 0) ? s(b.rindeKg) : s(kg));

  P.editor = { rindeAlImportar, aBorrador,aPayload, validar, aplicarCambio, agregarFila, quitarFila, html, enlazar };
})();
