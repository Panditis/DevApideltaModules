// Producción v2 · vista general (solo lectura, alimentada por Márgenes): HTML de la cáscara (tolerancia, redondeo, filtros) y de la tabla de códigos.
// Funciones puras que devuelven strings (el controlador prod2_general.js los inyecta). Usa esc() de precios_comun.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const { genModelo: M, ui: U } = P;
  const COLS = [
    ['plu', 'Código', ''], ['nombre', 'Producto', ''], ['dueno', 'Familia / receta', ''], ['tipo', 'Tipo', ''], ['costo', 'Costo', 'text-right'],
    ['precio', 'Precio venta', 'text-right'], ['siga', 'Precio SIGA', 'text-right'], ['estado', 'Estado', ''], ['validado', 'Última validación', ''],
  ];
  const SELECT = 'px-2 py-1 rounded-lg border border-borde bg-white text-sm focus:outline-none focus:border-verde focus:ring-2 focus:ring-verde/20';
  const ETIQ = 'block text-[11px] font-semibold text-gris mb-0.5';

  const opcion = (valor, texto, sel) => `<option value="${esc(valor)}"${valor === sel ? ' selected' : ''}>${esc(texto)}</option>`;
  const opcionesTipo = sel => [['', 'Todos'], ['minorista', 'Minorista'], ['mayorista', 'Mayorista exclusivo'], ['bulto', 'Bulto'], ['pack', 'Pack']].map(([v, t]) => opcion(v, t, sel)).join('');
  const opcionesVenta = sel => [['', 'Todas'], ['kg', 'Por kg'], ['presentacion', 'Por presentación']].map(([v, t]) => opcion(v, t, sel)).join('');
  const opcionesEstado = sel => [['', 'Todos'], ...Object.entries(M.ESTADOS).map(([k, e]) => [k, e.texto])].map(([v, t]) => opcion(v, t, sel)).join('');
  const opcionesDueno = (lista, sel) => opcion('', 'Todos', sel) + M.opcionesDueno(lista).map(o => opcion(o.clave, o.texto, sel)).join('');

  // Cáscara fija: no se repinta al filtrar (así los inputs conservan el foco).
  function cascara(est) {
    const f = est.filtro;
    return `
      <div class="flex flex-wrap items-end gap-x-6 gap-y-3 mb-3">
        <div><h2 class="font-disp text-lg font-bold text-ink">Vista general</h2>
          <p data-gen="cuenta" class="text-sm text-gris tabular-nums" aria-live="polite"></p></div>
        <button type="button" data-gen-exportar class="px-3 py-1.5 rounded-lg bg-verde text-white text-sm font-semibold hover:bg-verdeHover focus-visible:outline focus-visible:outline-2 focus-visible:outline-verde">Exportar cambios</button>
        <form data-gen="tol" class="ml-auto max-w-xl text-xs text-gris" novalidate>
          <label for="p2g-tol" class="font-semibold text-ink text-sm">Tolerancia de cambio de costo</label>
          <span class="inline-flex items-center gap-1 ml-2"><input id="p2g-tol" type="text" inputmode="decimal" value="${esc(est.tolerancia == null ? '' : est.tolerancia)}" class="w-16 text-right ${U.INPUT}" aria-describedby="p2g-tol-ayuda p2g-tol-msg"> %
            <button type="submit" class="${U.BTN_SEC}">Guardar</button></span>
          <span id="p2g-tol-msg" data-gen="tol-msg" role="status" class="block min-h-[1rem]"></span>
          <span id="p2g-tol-ayuda" class="block">Cambio de costo que se tolera antes de pedir revisar un código.</span>
        </form>
        <form data-gen="red" class="max-w-xl text-xs text-gris" novalidate>
          <label for="p2g-red" class="font-semibold text-ink text-sm">Redondeo del precio de venta</label>
          <span class="inline-flex items-center gap-1 ml-2"><input id="p2g-red" type="text" inputmode="decimal" value="${esc(est.redondeo == null ? '' : est.redondeo)}" class="w-16 text-right ${U.INPUT}" aria-describedby="p2g-red-ayuda p2g-red-msg"> $
            <button type="submit" class="${U.BTN_SEC}">Guardar</button></span>
          <span id="p2g-red-msg" data-gen="red-msg" role="status" class="block min-h-[1rem]"></span>
          <span id="p2g-red-ayuda" class="block">El costo y el precio de venta se redondean al múltiplo más cercano de este valor. 0 = sin redondeo.</span>
        </form>
      </div>
      <div data-gen="aviso" class="mb-3 space-y-2"></div>
      <div class="flex flex-wrap items-end gap-3 mb-3">
        <div><label for="p2g-texto" class="${ETIQ}">Buscar</label><input id="p2g-texto" data-gen-filtro="texto" type="search" value="${esc(f.texto)}" placeholder="PLU o producto" autocomplete="off" class="w-56 ${U.INPUT}"></div>
        <div><label for="p2g-tipo" class="${ETIQ}">Tipo</label><select id="p2g-tipo" data-gen-filtro="tipo" class="${SELECT}">${opcionesTipo(f.tipo)}</select></div>
        <div><label for="p2g-venta" class="${ETIQ}">Venta</label><select id="p2g-venta" data-gen-filtro="venta" class="${SELECT}">${opcionesVenta(f.venta)}</select></div>
        <div><label for="p2g-dueno" class="${ETIQ}">Receta / familia</label><select id="p2g-dueno" data-gen-filtro="dueno" class="max-w-[16rem] ${SELECT}">${opcionesDueno([], f.dueno)}</select></div>
        <div><label for="p2g-estado" class="${ETIQ}">Estado</label><select id="p2g-estado" data-gen-filtro="estado" class="${SELECT}">${opcionesEstado(f.estado)}</select></div>
        <p class="text-xs text-gris max-w-md">Solo lectura: el margen y la validación se cargan en la pestaña Márgenes de cada receta o familia.</p>
      </div>
      <div data-gen="tabla"></div>`;
  }

  function cuenta(c, visibles) {
    const filtrado = visibles === c.total ? '' : ` · mostrando ${visibles}`;
    return `${c.total} ${c.total === 1 ? 'código' : 'códigos'} · <b class="text-crit">${c.baja} bajan</b> · <b class="text-warn">${c.sube} suben</b> · ${c.sinValidar} sin validar · ${c.sinMargen} sin margen · ${c.sinBase ? `${c.sinBase} sin precio minorista · ` : ''}${c.sinDescuento} sin descuento · ${c.sinCosto} sin costo · ${c.validado} validados${filtrado}`;
  }

  const bannerSiga = () => U.aviso('warn', 'No se pudo leer SIGA: no se muestran los precios de SIGA por ahora.');

  function encabezado(orden) {
    const ths = COLS.map(([col, texto, alin]) => {
      const sel = orden.col === col;
      const flecha = sel ? (orden.dir === 'asc' ? ' ▲' : ' ▼') : '';
      const aria = sel ? (orden.dir === 'asc' ? 'ascending' : 'descending') : 'none';
      return `<th scope="col" aria-sort="${aria}" class="${U.TH} ${alin} whitespace-nowrap"><button type="button" data-gen-orden="${col}" class="font-bold uppercase tracking-wide hover:text-ink ${sel ? 'text-ink' : ''} focus-visible:outline focus-visible:outline-2 focus-visible:outline-verde">${texto}${flecha}</button></th>`;
    }).join('');
    return `<thead><tr>${ths}</tr></thead>`;
  }

  const celdaEstado = c => { const e = M.ESTADOS[M.estadoVista(c)]; return `<span class="${U.CHIP} ${e.clase}">${e.texto}</span>`; };

  function celdaValidacion(c) {
    const v = c.validadoProduccion;
    return v && v.fecha ? esc(U.fecha(v.fecha)) : '<span class="text-gris">—</span>';
  }

  function fila(c, redondeo) {
    const kg = c.venta === 'kg';
    const monto = n => (n == null ? '—' : `${M.dinero(n)}${kg ? ' /kg' : ''}`);
    return `<tr data-gen-fila="${esc(c.plu)}" class="hover:bg-bg/60">
      <th scope="row" class="${U.TD} text-left font-semibold tabular-nums">${esc(c.plu)}</th>
      <td class="${U.TD}">${esc(c.nombre || '—')}</td>
      <td class="${U.TD}">${esc(M.duenoNombre(c))}<span class="block text-[11px] text-gris">${c.dueno ? (c.dueno.tipo === 'familia' ? 'Familia' : 'Receta') : ''}</span></td>
      <td class="${U.TD} text-xs">${esc(M.tipoTexto(c))}${M.esVariante(c) && c.descuentoPct != null ? `<span class="block text-[11px] text-gris">Descuento ${esc(M.pct(c.descuentoPct))}</span>` : ''}</td>
      <td class="${U.TD} text-right tabular-nums">${esc(monto(M.costoRedondeado(c, redondeo)))}</td>
      <td class="${U.TD} text-right tabular-nums font-semibold">${esc(monto(M.precioRedondeado(c, redondeo)))}</td>
      <td class="${U.TD} text-right tabular-nums">${esc(monto(c.precioSiga))}</td>
      <td class="${U.TD}">${celdaEstado(c)}</td>
      <td class="${U.TD} text-xs">${celdaValidacion(c)}</td></tr>`;
  }

  function tabla(est, visibles) {
    if (est.cargando) return '<p class="p-6 text-sm text-gris">Cargando códigos…</p>';
    if (est.error) return `<div class="p-3">${U.aviso('error', est.error)}<button type="button" data-gen-reintentar class="${U.BTN_SEC} mt-2">Reintentar</button></div>`;
    if (!est.codigos.length) return '<p class="p-6 text-sm text-gris">Todavía no hay códigos cargados. Crealos desde una receta o una familia.</p>';
    if (!visibles.length) return '<p class="p-6 text-sm text-gris">Ningún código coincide con los filtros.</p>';
    return `<div class="overflow-x-auto"><table class="w-full text-sm"><caption class="sr-only">Códigos con costo, precio de venta, precio de SIGA y estado de validación</caption>${encabezado(est.orden)}<tbody>${visibles.map(c => fila(c, est.redondeo)).join('')}</tbody></table></div>`;
  }

  P.genVista = { cascara, cuenta, tabla, fila, opcionesDueno, bannerSiga };
})();
