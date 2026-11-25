// Producción v2 · editor de una familia (pestañas Familia y Códigos): HTML + eventos + repintado de cálculos.
// Funciones puras estado → HTML; el estado y las llamadas a la API viven en prod2_familias.js.
// El costo (resumen, desglose, nota del costo base) se repinta en los [data-fcalc] sin tocar los inputs.
// Usa esc() y fmtMoney() de precios_comun.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const U = P.ui;
  const M = P.famModelo;
  const PESTANAS = [{ id: 'familia', texto: 'Familia (costo)' }, { id: 'codigos', texto: 'Códigos' }];
  const money = n => (n == null ? '—' : `$ ${fmtMoney(n)}`);

  const campo = (id, etiqueta, valor, extra = '', pie = '') => `<div><label for="${id}" class="block text-xs font-semibold text-gris mb-1">${etiqueta}</label>
    <input id="${id}" class="${U.INPUT} w-full" value="${esc(valor)}" ${extra}>${pie}</div>`;

  // ── cálculos (celdas que se repintan al tipear) ────────────────────────────────────────────────
  function htmlResumen(c) {
    const falta = c.faltantes.length ? `<span class="block text-xs text-crit max-w-[16rem]">Falta costo base de: ${esc(c.faltantes.join(', '))}</span>` : '';
    return P.canal.htmlResumen(c.costoKg, c.costoKgMayorista, falta);
  }

  function htmlBase(c) {
    if (c.costoBaseKg == null) {
      return `<p class="text-xs text-crit mt-1" role="status">Sin costo base: el PLU no tiene costo en reventa, fraccionado ni SIGA. Cargá un costo base manual para costear.</p>`;
    }
    return `<p class="text-xs text-gris mt-1">Costo base: <b class="text-ink tabular-nums">${money(c.costoBaseKg)} /kg</b> — fuente: <b class="text-ink">${esc(M.FUENTE[c.fuenteBase] || c.fuenteBase)}</b></p>`;
  }

  function htmlDesglose(c) {
    const fila = (k, v, v2) => `<tr><th scope="row" class="text-left font-normal text-gris py-1 pr-4">${k}</th><td class="text-right tabular-nums pl-4">${v}</td><td class="text-right tabular-nums pl-4">${v2}</td></tr>`;
    const base = c.costoBaseKg == null ? '<span class="text-crit font-semibold">Sin costo base</span>' : `${money(c.costoBaseKg)} /kg`;
    const tot = v => `<td class="text-right font-bold tabular-nums pt-2 pl-4 text-verde">${money(v)}</td>`;
    return `<table class="text-sm"><caption class="sr-only">Desglose del costo real por kg por canal</caption>
      <thead><tr><td></td><th scope="col" class="text-right text-[11px] uppercase text-gris pl-4">Minorista</th><th scope="col" class="text-right text-[11px] uppercase text-gris pl-4">Mayorista</th></tr></thead><tbody>
      ${fila('Costo base de la materia prima', base, base)}${fila('+ Costos de envasado', `${money(c.envasadoKg)} /kg`, `${money(c.envasadoKgMayorista)} /kg`)}
      <tr><th scope="row" class="text-left font-bold pt-2 pr-4">= Costo real por kg</th>${tot(c.costoKg)}${tot(c.costoKgMayorista)}</tr></tbody></table>`;
  }

  const VISTAS = { resumen: htmlResumen, base: htmlBase, desglose: htmlDesglose };

  // e = { borrador, detalle }. Devuelve el cálculo para quien quiera usarlo.
  function pintarCalculos(root, e) {
    const calc = M.calcular(e.borrador, M.fuenteBase(e.detalle, e.borrador.pluBase));
    root.querySelectorAll('[data-fcalc]').forEach(n => {
      if (n.dataset.fcalc === 'nombre') { n.textContent = M.nombreBase(e.detalle, e.borrador.pluBase) || ''; return; }
      n.innerHTML = VISTAS[n.dataset.fcalc](calc);
    });
    P.canal.pintar(root, e.borrador.costosEnvasado, { minorista: calc.costoKg, mayorista: calc.costoKgMayorista });
    const chip = root.querySelector('#p2f-sucio');
    if (chip && e.sucio !== undefined) chip.classList.toggle('hidden', !e.sucio);
    return calc;
  }

  // ── HTML ───────────────────────────────────────────────────────────────────────────────────────
  function htmlFamilia(b, detalle) {
    const nombreSiga = M.nombreBase(detalle, b.pluBase);
    return `<div class="grid grid-cols-[minmax(0,2fr)_1fr] gap-3">
      ${campo('p2f-nombre', 'Nombre de la familia', b.nombre, 'data-fcampo="nombre" autocomplete="off" maxlength="120"')}
      ${campo('p2f-plu', 'PLU base (materia prima granel)', b.pluBase, 'data-fcampo="pluBase" inputmode="numeric" autocomplete="off" aria-describedby="p2f-plu-nombre"',
        `<p id="p2f-plu-nombre" class="text-xs text-gris mt-1 min-h-[1rem]" data-fcalc="nombre">${nombreSiga ? esc(nombreSiga) : ''}</p>`)}
    </div>
    <section aria-labelledby="p2f-t-base" class="mt-5">
      <h3 id="p2f-t-base" class="font-disp text-sm font-bold text-ink">Costo base</h3>
      <p class="text-xs text-gris mb-2">Sale de las fuentes del PLU (reventa, fraccionado, SIGA). Si cargás un costo manual, pisa al de las fuentes.</p>
      <div class="max-w-[16rem]">${campo('p2f-manual', 'Costo base manual ($/kg, opcional)', b.costoBaseManual, 'data-fcampo="costoBaseManual" type="number" min="0" step="any" aria-describedby="p2f-base"')}</div>
      <div id="p2f-base" data-fcalc="base"></div>
    </section>
    ${P.canal.html(b.costosEnvasado, { id: 'p2f-env', titulo: 'Costos de envasado', ayuda: 'Todos en $ por kg envasado; se suman al costo base. Agregá, quitá o renombrá los conceptos que necesites.' })}
    <section aria-labelledby="p2f-t-res" class="mt-5 p-4 rounded-xl bg-verde/10">
      <h3 id="p2f-t-res" class="font-disp text-sm font-bold text-ink mb-2">Costo real por kg</h3>
      <div data-fcalc="desglose"></div>
    </section>`;
  }

  // Los códigos los pinta y maneja prod2_codigos.js dentro de #p2Codigos.
  const htmlCodigos = () => '<div id="p2Codigos"></div>';
  const HTML_PESTANA = { familia: htmlFamilia, codigos: htmlCodigos };

  function htmlTabs(activa) {
    const tabs = PESTANAS.map(t => {
      const on = t.id === activa;
      return `<button type="button" role="tab" id="p2f-tab-${t.id}" data-ftab="${t.id}" aria-selected="${on}" aria-controls="p2f-panel-edit" tabindex="${on ? 0 : -1}"
        class="px-4 py-2 text-sm font-semibold border-b-2 ${on ? 'border-verde text-verde' : 'border-transparent text-gris hover:text-ink'} focus-visible:outline focus-visible:outline-2 focus-visible:outline-verde">${t.texto}</button>`;
    }).join('');
    return `<div role="tablist" aria-label="Secciones de la familia" class="flex gap-1 border-b border-borde mt-4">${tabs}</div>`;
  }

  function htmlCabecera(e) {
    const b = e.borrador;
    const g = e.guardando ? ' disabled' : '';
    const izq = b.id
      ? `<button type="button" class="${U.BTN_PELIGRO}" data-faccion="eliminar"${g}>Eliminar</button>`
      : `<button type="button" class="${U.BTN_SEC}" data-faccion="descartar">Cancelar</button>`;
    return `<div class="flex items-start gap-4 flex-wrap">
      <div class="min-w-0 flex-1">
        <h2 class="font-disp text-lg font-bold text-ink truncate">${esc(b.nombre) || 'Nueva familia'}</h2>
        <p class="text-xs text-gris">Solo envasado${b.pluBase ? ` · PLU base ${esc(b.pluBase)}` : ''}</p>
        <span id="p2f-sucio" class="${U.CHIP} bg-warn/10 text-warn mt-1 hidden">Cambios sin guardar</span>
      </div>
      <div data-fcalc="resumen" class="text-right"></div>
      <div class="flex gap-2 items-center">${izq}
        <button type="button" class="${U.BTN_PRIM}" data-faccion="guardar"${g}>${e.guardando ? 'Guardando…' : 'Guardar'}</button>
      </div></div>`;
  }

  // e = { borrador, detalle, tab, mensaje:{tipo,texto}|null, guardando }
  function html(e) {
    const msg = e.mensaje ? `<div class="mt-3">${U.aviso(e.mensaje.tipo, e.mensaje.texto)}</div>` : '';
    return `${htmlCabecera(e)}${msg}${htmlTabs(e.tab)}
      <div id="p2f-panel-edit" role="tabpanel" aria-labelledby="p2f-tab-${e.tab}" class="pt-4">${HTML_PESTANA[e.tab](e.borrador, e.detalle)}</div>`;
  }

  // acc = { editar(fn), estructura(fn, foco), pestana(id), guardar, eliminar, descartar }
  function enlazar(root, acc) {
    root.addEventListener('input', ev => {
      if (ev.target.matches('[data-fcampo]')) acc.editar(b => M.aplicarCambio(b, ev.target));
    });
    const enCostos = fn => b => ({ ...b, costosEnvasado: fn(b.costosEnvasado) });
    P.canal.enlazar(root, { editar: fn => acc.editar(enCostos(fn)), estructura: (fn, foco) => acc.estructura(enCostos(fn), foco) });
    root.addEventListener('click', ev => {
      const el = ev.target.closest('[data-faccion],[data-ftab]');
      if (!el) return;
      if (el.dataset.ftab) return acc.pestana(el.dataset.ftab);
      const hacer = { guardar: acc.guardar, eliminar: acc.eliminar, descartar: acc.descartar }[el.dataset.faccion];
      if (hacer) hacer();
    });
    root.addEventListener('keydown', ev => { // flechas entre pestañas
      const t = ev.target.closest('[data-ftab]');
      if (!t || !['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
      const ids = PESTANAS.map(x => x.id);
      acc.pestana(ids[(ids.indexOf(t.dataset.ftab) + (ev.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length]);
    });
  }

  P.famEditor = { html, enlazar, pintarCalculos };
})();
