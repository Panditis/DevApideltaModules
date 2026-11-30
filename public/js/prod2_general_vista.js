// Producción v2 · vista general: HTML de la cáscara (encabezado, tolerancia, filtros) y de la tabla de códigos.
// Funciones puras que devuelven strings (el controlador prod2_general.js los inyecta). Usa esc() de precios_comun.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const { genModelo: M, ui: U } = P;
  const COLS = [
    ['plu', 'PLU', ''], ['nombre', 'Producto', ''], ['dueno', 'Receta / familia', ''], ['tipo', 'Tipo', ''], ['venta', 'Venta', ''],
    ['costo', 'Costo', 'text-right'], ['margen', 'Margen %', 'text-right'], ['precio', 'Precio de venta', 'text-right'],
    ['siga', 'Precio SIGA', 'text-right'], ['dif', 'Dif. vs SIGA', 'text-right'], ['estado', 'Estado', ''], ['validado', 'Última validación', ''],
  ];
  const NCOLS = COLS.length + 1;
  const BTN_FILA = `px-2 py-1 rounded-lg border border-borde bg-white text-xs hover:bg-bg disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-verde`;
  const SELECT = 'px-2 py-1 rounded-lg border border-borde bg-white text-sm focus:outline-none focus:border-verde focus:ring-2 focus:ring-verde/20';
  const ETIQ = 'block text-[11px] font-semibold text-gris mb-0.5';

  const opcion = (valor, texto, sel) => `<option value="${esc(valor)}"${valor === sel ? ' selected' : ''}>${esc(texto)}</option>`;
  const opcionesTipo = sel => [['', 'Todos'], ['minorista', 'Minorista'], ['mayorista', 'Mayorista exclusivo'], ['bulto', 'Bulto'], ['pack', 'Pack']].map(([v, t]) => opcion(v, t, sel)).join('');
  const opcionesVenta = sel => [['', 'Todas'], ['kg', 'Por kg'], ['presentacion', 'Por presentación']].map(([v, t]) => opcion(v, t, sel)).join('');
  const opcionesEstado = sel => [['', 'Todos'], ['a-revisar', 'A revisar'], ['sin-margen', 'Sin margen'], ['ok', 'OK']].map(([v, t]) => opcion(v, t, sel)).join('');
  const opcionesDueno = (lista, sel) => opcion('', 'Todos', sel) + M.opcionesDueno(lista).map(o => opcion(o.clave, o.texto, sel)).join('');

  // Cáscara fija: no se repinta al filtrar (así los inputs conservan el foco).
  function cascara(est) {
    const f = est.filtro;
    return `
      <div class="flex flex-wrap items-end gap-x-6 gap-y-3 mb-3">
        <div><h2 class="font-disp text-lg font-bold text-ink">Vista general</h2>
          <p data-gen="cuenta" class="text-sm text-gris tabular-nums" aria-live="polite"></p></div>
        <form data-gen="tol" class="ml-auto max-w-xl text-xs text-gris" novalidate>
          <label for="p2g-tol" class="font-semibold text-ink text-sm">Tolerancia de cambio de costo</label>
          <span class="inline-flex items-center gap-1 ml-2"><input id="p2g-tol" type="text" inputmode="decimal" value="${esc(est.tolerancia == null ? '' : est.tolerancia)}" class="w-16 text-right ${U.INPUT}" aria-describedby="p2g-tol-ayuda p2g-tol-msg"> %
            <button type="submit" class="${U.BTN_SEC}">Guardar</button></span>
          <span id="p2g-tol-msg" data-gen="tol-msg" role="status" class="block min-h-[1rem]"></span>
          <span id="p2g-tol-ayuda" class="block">Un código pasa a «A revisar» si el costo de un componente cambia más que este porcentaje desde la última validación.</span>
        </form>
        <form data-gen="red" class="max-w-xl text-xs text-gris" novalidate>
          <label for="p2g-red" class="font-semibold text-ink text-sm">Redondeo del precio de venta</label>
          <span class="inline-flex items-center gap-1 ml-2"><input id="p2g-red" type="text" inputmode="decimal" value="${esc(est.redondeo == null ? '' : est.redondeo)}" class="w-16 text-right ${U.INPUT}" aria-describedby="p2g-red-ayuda p2g-red-msg"> $
            <button type="submit" class="${U.BTN_SEC}">Guardar</button></span>
          <span id="p2g-red-msg" data-gen="red-msg" role="status" class="block min-h-[1rem]"></span>
          <span id="p2g-red-ayuda" class="block">El precio de venta final se redondea al múltiplo más cercano de este valor. 0 = sin redondeo.</span>
        </form>
      </div>
      <div data-gen="aviso" class="mb-3 space-y-2"></div>
      <div class="flex flex-wrap items-end gap-3 mb-3">
        <div><label for="p2g-texto" class="${ETIQ}">Buscar</label><input id="p2g-texto" data-gen-filtro="texto" type="search" value="${esc(f.texto)}" placeholder="PLU o producto" autocomplete="off" class="w-56 ${U.INPUT}"></div>
        <div><label for="p2g-tipo" class="${ETIQ}">Tipo</label><select id="p2g-tipo" data-gen-filtro="tipo" class="${SELECT}">${opcionesTipo(f.tipo)}</select></div>
        <div><label for="p2g-venta" class="${ETIQ}">Venta</label><select id="p2g-venta" data-gen-filtro="venta" class="${SELECT}">${opcionesVenta(f.venta)}</select></div>
        <div><label for="p2g-dueno" class="${ETIQ}">Receta / familia</label><select id="p2g-dueno" data-gen-filtro="dueno" class="max-w-[16rem] ${SELECT}">${opcionesDueno([], f.dueno)}</select></div>
        <div><label for="p2g-estado" class="${ETIQ}">Estado</label><select id="p2g-estado" data-gen-filtro="estado" class="${SELECT}">${opcionesEstado(f.estado)}</select></div>
        <p class="text-xs text-gris max-w-md">«Validar» confirma el costo y el precio actuales de un código. ${esc(M.AVISO_VALIDAR)}</p>
      </div>
      <div data-gen="tabla"></div>`;
  }

  function cuenta(c, visibles) {
    const filtrado = visibles === c.total ? '' : ` · mostrando ${visibles}`;
    return `${c.total} ${c.total === 1 ? 'código' : 'códigos'} · <b class="text-warn">${c.aRevisar} a revisar</b> · ${c.sinMargen} sin margen · ${c.ok} OK${filtrado}`;
  }

  const bannerSiga = () => U.aviso('warn', 'No se pudo leer SIGA: no se muestran los precios de SIGA ni se puede igualar a SIGA por ahora.');

  function encabezado(orden) {
    const ths = COLS.map(([col, texto, alin]) => {
      const sel = orden.col === col;
      const flecha = sel ? (orden.dir === 'asc' ? ' ▲' : ' ▼') : '';
      const aria = sel ? (orden.dir === 'asc' ? 'ascending' : 'descending') : 'none';
      return `<th scope="col" aria-sort="${aria}" class="${U.TH} ${alin} whitespace-nowrap"><button type="button" data-gen-orden="${col}" class="font-bold uppercase tracking-wide hover:text-ink ${sel ? 'text-ink' : ''} focus-visible:outline focus-visible:outline-2 focus-visible:outline-verde">${texto}${flecha}</button></th>`;
    }).join('');
    return `<thead><tr>${ths}<th scope="col" class="${U.TH}">Acciones</th></tr></thead>`;
  }

  function celdaMargen(c, est) {
    const msg = est.filaEst[c.plu];
    const clase = msg && msg.tipo === 'error' ? 'text-crit' : (msg && msg.tipo === 'ok' ? 'text-ok' : 'text-gris');
    return `<label for="p2g-m-${esc(c.plu)}" class="sr-only">Margen sobre costo del PLU ${esc(c.plu)}, en porcentaje</label>
      <input id="p2g-m-${esc(c.plu)}" data-gen-margen="${esc(c.plu)}" type="text" inputmode="decimal" value="${esc(c.margenPct == null ? '' : c.margenPct)}" placeholder="—" autocomplete="off" class="w-20 text-right tabular-nums ${U.INPUT}"${est.ocupado.includes(c.plu) ? ' disabled' : ''}>
      <span data-gen-msg="${esc(c.plu)}" role="${msg && msg.tipo === 'error' ? 'alert' : 'status'}" class="block text-[11px] min-h-[1rem] ${clase}">${msg ? esc(msg.texto) : ''}</span>`;
  }

  function celdaEstado(c, abierta) {
    const e = M.estadoInfo(c.estado);
    const motivos = c.motivos || [];
    const badge = `<span class="${U.CHIP} ${e.clase}">${e.texto}</span>`;
    if (!motivos.length) return badge;
    const titulo = motivos.map(M.textoMotivo).join(' · ');
    return `<button type="button" data-gen-det="${esc(c.plu)}" aria-expanded="${abierta}" aria-controls="p2g-det-${esc(c.plu)}" title="${esc(titulo)}" class="inline-flex items-center gap-1 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-verde">${badge}<span aria-hidden="true" class="text-gris text-xs">${abierta ? '▴' : '▾'}</span><span class="sr-only">${abierta ? 'Ocultar' : 'Ver'} motivos (${motivos.length})</span></button>`;
  }

  function celdaValidacion(c) {
    if (!c.validado) return '<span class="text-gris">Sin validar</span>';
    return `${esc(U.fecha(c.validado.fecha))}<span class="block text-[11px] text-gris tabular-nums">${esc(M.dinero(c.validado.precio))}</span>`;
  }

  function acciones(c, est) {
    const ocupado = est.ocupado.includes(c.plu);
    const sinCosto = c.costoVenta == null;
    const tipIgualar = c.precioSiga == null ? 'Este código no tiene precio de venta en SIGA' : (sinCosto ? 'Falta costo' : 'Calcula el margen una vez para llegar al precio de SIGA');
    const tipValidar = sinCosto ? 'Falta costo' : (c.margenPct == null ? 'Definí el margen primero' : 'Confirma el costo y el precio actuales');
    return `<div class="flex gap-1">
      <button type="button" data-gen-igualar="${esc(c.plu)}" title="${esc(tipIgualar)}" class="${BTN_FILA}"${ocupado || sinCosto || c.precioSiga == null ? ' disabled' : ''}>Igualar a SIGA</button>
      <button type="button" data-gen-validar="${esc(c.plu)}" title="${esc(tipValidar)}" class="${BTN_FILA}"${ocupado || sinCosto || c.margenPct == null ? ' disabled' : ''}>Validar</button></div>`;
  }

  function fila(c, est) {
    const abierta = est.expandidos.includes(c.plu);
    const fuente = M.fuenteTexto(c.fuente);
    const dif = M.diferencia(c.precioVenta, c.precioSiga);
    const iva = c.conIva ? 'c/IVA' : 's/IVA';
    const kg = c.venta === 'kg';
    const porKg = n => (n == null ? '—' : `${M.dinero(n)} /kg`);
    const detalle = abierta ? `<tr id="p2g-det-${esc(c.plu)}" data-gen-fila="${esc(c.plu)}"><td colspan="${NCOLS}" class="px-4 py-2 bg-bg text-sm"><ul class="list-disc pl-5 space-y-0.5">${(c.motivos || []).map(m => `<li>${esc(M.textoMotivo(m))}</li>`).join('')}</ul>${c.validado && c.estado === 'a-revisar' ? `<p class="mt-1 text-xs text-gris">Precio validado: ${esc(M.dinero(c.validado.precio))} · precio actual: ${esc(M.dinero(c.precioVenta))}</p>` : ''}</td></tr>` : '';
    return `<tr data-gen-fila="${esc(c.plu)}" class="hover:bg-bg/60">
      <th scope="row" class="${U.TD} text-left font-semibold tabular-nums">${esc(c.plu)}</th>
      <td class="${U.TD}">${esc(c.nombre || '—')}</td>
      <td class="${U.TD} text-gris">${esc(M.duenoTexto(c))}</td>
      <td class="${U.TD} text-xs">${esc(M.tipoTexto(c))}</td>
      <td class="${U.TD} text-xs"><span class="${U.CHIP} ${kg ? 'bg-warn/10 text-warn' : 'bg-borde/60 text-gris'}">${esc(M.ventaTexto(c))}</span></td>
      <td class="${U.TD} text-right tabular-nums">${esc(kg ? porKg(c.costoVenta) : M.dinero(c.costoVenta))}${kg ? `<span class="block text-[11px] text-gris">Presentación ${esc(M.dinero(c.costo))}</span>` : ''}${fuente ? `<span class="block text-[11px] text-gris">${esc(fuente)}</span>` : ''}</td>
      <td class="${U.TD} text-right">${celdaMargen(c, est)}</td>
      <td class="${U.TD} text-right tabular-nums"><span data-gen-precio="${esc(c.plu)}" class="font-semibold">${esc(kg ? porKg(c.precioVenta) : M.dinero(c.precioVenta))}</span><span class="block text-[11px] text-gris">${iva}</span></td>
      <td class="${U.TD} text-right tabular-nums">${esc(M.dinero(c.precioSiga))}</td>
      <td class="${U.TD} text-right tabular-nums"><span data-gen-dif="${esc(c.plu)}">${esc(M.textoDif(dif))}</span></td>
      <td class="${U.TD}">${celdaEstado(c, abierta)}</td>
      <td class="${U.TD} text-xs">${celdaValidacion(c)}</td>
      <td class="${U.TD}">${acciones(c, est)}</td></tr>${detalle}`;
  }

  function tabla(est, visibles) {
    if (est.cargando) return '<p class="p-6 text-sm text-gris">Cargando códigos…</p>';
    if (est.error) return `<div class="p-3">${U.aviso('error', est.error)}<button type="button" data-gen-reintentar class="${U.BTN_SEC} mt-2">Reintentar</button></div>`;
    if (!est.codigos.length) return '<p class="p-6 text-sm text-gris">Todavía no hay códigos cargados. Crealos desde una receta o una familia.</p>';
    if (!visibles.length) return '<p class="p-6 text-sm text-gris">Ningún código coincide con los filtros.</p>';
    return `<div class="overflow-x-auto"><table class="w-full text-sm"><caption class="sr-only">Códigos con margen, precio de venta y precio de SIGA</caption>${encabezado(est.orden)}<tbody>${visibles.map(c => fila(c, est)).join('')}</tbody></table></div>`;
  }

  // Precio y diferencia en vivo mientras se tipea el margen (sin repintar el input).
  function pintarVivo(raiz, c, txt, ivaPct, redondeo) {
    const precio = M.precioVivo(c, txt, ivaPct, redondeo);
    const p = raiz.querySelector(`[data-gen-precio="${c.plu}"]`);
    const d = raiz.querySelector(`[data-gen-dif="${c.plu}"]`);
    if (p) p.textContent = c.venta === 'kg' && precio != null ? `${M.dinero(precio)} /kg` : M.dinero(precio);
    if (d) d.textContent = M.textoDif(M.diferencia(precio, c.precioSiga));
  }

  P.genVista = { cascara, cuenta, tabla, fila, opcionesDueno, bannerSiga, pintarVivo };
})();
