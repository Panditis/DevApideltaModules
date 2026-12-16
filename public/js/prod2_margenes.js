// Producción v2 · tab Márgenes del editor de receta / familia: margen de producción de cada código del dueño (base y variantes).
// Consume GET /general filtrado por dueño. Una fila por minorista con su pack y bulto en columnas; el margen de locales es de solo lectura (se cambia en Configuración). Lógica pura en
// prod2_general_modelo.js. Pinta dentro de #p2Margenes; lo monta P.margenes.montar({tipo,id}) desde prod2_recetas.js / prod2_familias.js.
// Usa esc(), confirmar() de precios_comun.js / precios_config.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const { api, genModelo: M, ui: U } = P;
  const el = id => document.getElementById(id);
  const BTN_MINI = 'px-1.5 py-0 rounded border border-borde bg-white text-xs leading-5 hover:bg-bg disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-verde';
  let est = { dueno: null, cargando: false, error: null, codigos: [], ivaPct: 0, margenLocales: 25, sigaDisponible: true, filaEst: {}, ocupado: [], aviso: null };
  let token = 0; // descarta respuestas de una carga vieja (cambio de dueño mientras se cargaba)
  const setEst = parche => { est = { ...est, ...parche }; };
  const codigo = plu => est.codigos.find(c => c.plu === plu);
  const marcarFila = (plu, msg) => setEst({ filaEst: { ...est.filaEst, [plu]: msg } });
  const kg = c => c.venta === 'kg';
  const montoKg = (c, n) => (n == null ? '—' : `${M.dinero(n)}${kg(c) ? ' /kg' : ''}`);

  // Textos iniciales de los inputs de la fila (lo guardado).
  const txtMargen = c => (c.margenProduccion == null ? '' : String(c.margenProduccion));
  const txtDesc = c => (c.descuentoPct == null ? '' : String(c.descuentoPct));
  // Valores actuales de la fila: lo tipeado si hay input, si no lo guardado.
  function valoresFila(plu) {
    const c = codigo(plu);
    const m = document.getElementById(`p2m-m-${plu}`);
    const d = document.getElementById(`p2m-d-${plu}`);
    return { m: m ? m.value : txtMargen(c), d: d ? d.value : txtDesc(c) };
  }

  // ── vista ──────────────────────────────────────────────────────────────────────────────────────
  const TD = `${U.TD} !py-1`;
  const ocup = c => est.ocupado.includes(c.plu);
  const describe = c => `aria-describedby="p2m-e-${esc(c.plu)}"`;

  // Mensaje del código (error / guardando / ok): sin alto mínimo, el vacío no ocupa lugar.
  function bloqueMsg(c) {
    const msg = est.filaEst[c.plu];
    const clase = msg && msg.tipo === 'error' ? 'text-crit' : (msg && msg.tipo === 'ok' ? 'text-ok' : 'text-gris');
    return `<span id="p2m-e-${esc(c.plu)}" data-mp-error="${esc(c.plu)}" role="${msg && msg.tipo === 'error' ? 'alert' : 'status'}" class="block text-[11px] ${clase}">${msg ? esc(msg.texto) : ''}</span>`;
  }

  // Habilitado / textos de los botones "=" (igualar) y "✓" (validar) de un código.
  function permisos(c) {
    const vr = M.esVariante(c);
    const sinB = M.sinBase(c);
    const sinBIgualar = vr && sinB; // minorista y exclusivo: igualar calcula el margen, no necesita base
    const off = ocup(c) || c.costoVenta == null || c.precioSiga == null || sinBIgualar;
    const tip = c.precioSiga == null ? 'Este código no tiene precio de venta en SIGA' : (c.costoVenta == null ? 'Falta costo' : (sinBIgualar ? (M.esVariante(c) ? 'El minorista no tiene precio en SIGA' : 'Falta el margen de producción') : (vr ? 'Calcula el descuento para llegar al precio de SIGA' : 'Calcula el margen de producción para llegar al precio de SIGA')));
    const offV = ocup(c) || c.costoVenta == null || sinB || (vr && c.descuentoPct == null);
    const tipV = offV && !ocup(c) ? 'Falta el costo, el precio base o margen, o el descuento' : 'Fija el margen y el costo actuales como valores validados: el precio se pinta de rojo si baja y de amarillo si sube respecto de este.';
    return { off, tip, offV, tipV };
  }
  const btnIgualar = c => { const p = permisos(c); return `<button type="button" data-mp-igualar="${esc(c.plu)}" title="${esc(p.off ? p.tip : 'Igualar a SIGA')}" aria-label="Igualar a SIGA el PLU ${esc(c.plu)}" class="${BTN_MINI}"${p.off ? ' disabled' : ''}>=</button>`; };
  const btnValidar = c => { const p = permisos(c); return `<button type="button" data-mp-validar="${esc(c.plu)}" title="${esc(p.tipV)}" aria-label="Validar PLU ${esc(c.plu)}" class="${BTN_MINI}"${p.offV ? ' disabled' : ''}>✓</button>`; };

  const inputPct = (c, attr, pref, valor, etiqueta) => `<label for="p2m-${pref}-${esc(c.plu)}" class="sr-only">${etiqueta} del PLU ${esc(c.plu)}, en porcentaje</label>
    <input id="p2m-${pref}-${esc(c.plu)}" ${attr}="${esc(c.plu)}" type="text" inputmode="decimal" value="${esc(valor)}" placeholder="—" autocomplete="off" ${describe(c)} class="w-16 text-right tabular-nums ${U.INPUT}"${ocup(c) ? ' disabled' : ''}>`;
  const flex = html => `<div class="flex items-center justify-end gap-1">${html}</div>`;
  const NA = '<span class="text-gris" aria-label="No aplica">—</span>';

  // Margen de producción: input solo en minoristas y mayorista exclusivo; el mensaje de los códigos sin variante va acá.
  function celdaMargen(c) {
    if (M.esVariante(c)) return NA;
    return `${flex(inputPct(c, 'data-mp', 'm', txtMargen(c), 'Margen de producción') + btnIgualar(c))}${bloqueMsg(c)}`;
  }

  // Descuento sobre el minorista: input solo en variantes (el exclusivo no lleva descuento). conPlu: muestra el PLU del código al lado.
  function celdaDescuento(c, conPlu) {
    if (!M.esVariante(c)) return NA;
    const f = conPlu ? factorDe(c) : 1;
    const conv = f != null && f !== 1 ? ` <span title="${esc(textoConversion(c))}">${esc(indicadorConversion(c, f))}</span>` : '';
    const plu = conPlu ? `<span class="text-[11px] text-gris tabular-nums">${esc(c.plu)}${conv}</span>` : '';
    return `${flex(plu + inputPct(c, 'data-desc', 'd', txtDesc(c), 'Descuento sobre el minorista') + btnIgualar(c))}${bloqueMsg(c)}`;
  }

  // Precio de venta calculado + color según suba/baje respecto del validado (o de SIGA). El estado va también en title y sr-only.
  const ESTADO_PRECIO = {
    validado: { clase: 'bg-ok/10 text-ok', texto: '✓ validado' },
    baja: { clase: 'bg-crit/10 text-crit', texto: '↓ baja' },
    sube: { clase: 'bg-warn/10 text-warn', texto: '↑ sube' },
    igual: { clase: '', texto: '= SIGA' },
  };
  const claseCeldaPrecio = e => `${TD} text-right tabular-nums ${e ? ESTADO_PRECIO[e].clase : ''}`;
  const estadoVivo = (c, txt, txtD, base) => M.estadoPrecioProduccion(M.precioProduccionVivo(c, txt, est.margenLocales, est.ivaPct, txtD, base), c);
  // Factor de unidad de una variante respecto de su minorista (1 si no hay conversión).
  const factorDe = c => { const min = M.esVariante(c) && codigo(c.variante.deMinorista); return min ? M.factorUnidad(c, min) : 1; };
  const kgTxt = n => M.num(n);
  // La dirección de la conversión la fija la venta del minorista (no la magnitud de f, que con kgMP < 1 engaña).
  const porKgDelMinorista = c => { const min = M.esVariante(c) && codigo(c.variante.deMinorista); return !!min && M.ventaDe(min) === 'kg'; };
  const indicadorConversion = (c, f) => (porKgDelMinorista(c) ? `×${kgTxt(f)} kg` : `÷${kgTxt(1 / f)} kg`);
  // Explica la conversión de la base por kg a precio por unidad (o al revés). '' si no hay conversión.
  function textoConversion(c) {
    const f = factorDe(c);
    if (f == null || f === 1 || c.baseMinorista == null) return '';
    return porKgDelMinorista(c) ?`Base: ${M.dinero(c.baseMinorista)}/kg del minorista × ${kgTxt(f)} kg = ${M.dinero(c.precioSinDescuento)} por unidad`
      : `Base: ${M.dinero(c.baseMinorista)} por unidad del minorista ÷ ${kgTxt(1 / f)} kg = ${M.dinero(c.precioSinDescuento)}/kg`;
  }
  const textoBase = c => (M.esVariante(c) ? (c.baseDescuento === 'precio-minorista' ? 'Base: precio final calculado del minorista' : 'Base: precio final SIGA del minorista') : '');
  // Base viva de una variante: sigue el margen del minorista (tipeado si hay input, si no el guardado). undefined = la del servidor.
  function baseViva(c) {
    const min = M.esVariante(c) && codigo(c.variante.deMinorista);
    return min ? M.baseVarianteViva(c, min, valoresFila(min.plu).m, est.margenLocales, est.ivaPct) : undefined;
  }
  // Referencia en la unidad del minorista ("$X/kg" o "$X/u") cuando la variante vende en otra unidad. '' si no aplica.
  function equivalente(c, precio) {
    const min = M.esVariante(c) && codigo(c.variante.deMinorista);
    const eq = min ? M.precioEquivalenteMinorista(precio, M.factorUnidad(c, min)) : null;
    return eq == null ? '' : `${M.dinero(eq)}${M.ventaDe(min) === 'kg' ? '/kg' : '/u'}`;
  }
  function celdaPrecio(c, txt, txtD, base) {
    const precio = M.precioProduccionVivo(c, txt, est.margenLocales, est.ivaPct, txtD, base);
    const e = M.estadoPrecioProduccion(precio, c);
    const v = c.validadoProduccion;
    const val = v && v.fecha ? `validado ${String(v.fecha).slice(0, 10)}${v.precio != null ? ` · ${montoKg(c, v.precio)}` : ''}` : '';
    const tit = precio == null && M.esVariante(c) && M.sinBase(c) ? 'El minorista no tiene precio en SIGA' : [e ? ESTADO_PRECIO[e].texto : '', `SIGA ${montoKg(c, c.precioSiga)}`, textoBase(c), textoConversion(c), val].filter(Boolean).join(' · ');
    const eq = equivalente(c, precio);
    const lineaEq = eq ? `<span class="block text-[11px] text-gris tabular-nums">${esc(eq)}</span>` : '';
    return `<span class="inline-flex items-center justify-end gap-1"><span class="font-semibold" title="${esc(tit)}">${esc(precio == null ? '—' : montoKg(c, precio))}<span class="sr-only"> ${esc(tit)}</span>${lineaEq}${eq ? `<span class="sr-only">, equivale a ${esc(eq)}</span>` : ''}</span>${btnValidar(c)}</span>`;
  }
  const tdPrecio = c => `<td id="p2m-pt-${esc(c.plu)}" class="${claseCeldaPrecio(estadoVivo(c, txtMargen(c), txtDesc(c)))}">${celdaPrecio(c, txtMargen(c), txtDesc(c))}</td>`;
  const tdVariante = v => (v ? `<td class="${TD} text-right">${celdaDescuento(v, true)}</td>${tdPrecio(v)}` : `<td class="${TD} text-right">${NA}</td><td class="${TD}"></td>`);

  // Una fila por minorista, con su primer pack y su primer bulto en columnas; el resto (exclusivo, huérfanos, pack/bulto repetido) va a «otros».
  // Devuelve estructuras nuevas, no toca la lista.
  function agrupar(codigos) {
    const porPlu = (x, y) => String(x.plu).localeCompare(String(y.plu), undefined, { numeric: true });
    const bases = codigos.filter(c => !M.esMayorista(c));
    const exclusivos = codigos.filter(M.esExclusivo);
    const grupos = bases.map(base => {
      const hijos = codigos.filter(c => c.variante && c.variante.deMinorista === base.plu).sort(porPlu);
      return { base, pack: hijos.find(c => c.variante.tipo === 'pack') || null, bulto: hijos.find(c => c.variante.tipo === 'bulto') || null };
    });
    const usados = new Set(grupos.flatMap(g => [g.base, g.pack, g.bulto]).filter(Boolean).map(c => c.plu));
    return { grupos, exclusivos, sueltos: codigos.filter(c => !usados.has(c.plu) && !M.esExclusivo(c)) };
  }

  function filaGrupo(g) {
    const b = g.base;
    const plus = [b, g.pack, g.bulto].filter(Boolean).map(c => c.plu).join(' ');
    const nombre = b.nombre || '—';
    return `<tr data-mp-fila="${esc(b.plu)}" data-mp-codigos="${esc(plus)}" class="hover:bg-bg/60">
      <th scope="row" class="${TD} text-left font-normal max-w-[18rem] truncate whitespace-nowrap" title="${esc(`${b.plu} · ${nombre}`)}"><span class="font-semibold tabular-nums">${esc(b.plu)}</span> ${esc(nombre)}</th>
      <td class="${TD} text-right tabular-nums whitespace-nowrap">${esc(montoKg(b, b.costoVenta))}</td>
      <td class="${TD} text-right">${celdaMargen(b)}</td>
      ${tdPrecio(b)}${tdVariante(g.pack)}${tdVariante(g.bulto)}</tr>`;
  }

  function filaOtro(c) {
    const nombre = c.nombre || '—';
    return `<tr data-mp-fila="${esc(c.plu)}" data-mp-codigos="${esc(c.plu)}" class="hover:bg-bg/60">
      <th scope="row" class="${TD} text-left font-semibold tabular-nums">${esc(c.plu)}</th>
      <td class="${TD} max-w-[16rem] truncate whitespace-nowrap" title="${esc(nombre)}">${esc(nombre)}<span class="block text-[11px] text-gris">${esc(M.tipoTexto(c))}</span></td>
      <td class="${TD} text-right tabular-nums whitespace-nowrap">${esc(montoKg(c, c.costoVenta))}</td>
      <td class="${TD} text-right">${celdaMargen(c)}</td>
      <td class="${TD} text-right">${celdaDescuento(c, false)}</td>${tdPrecio(c)}</tr>`;
  }

  const tabla = (titulo, cab, filas) => `<div class="overflow-x-auto"><table class="w-full text-sm"><caption class="sr-only">${titulo}</caption><thead><tr>${cab.map(([t, a]) => `<th scope="col" class="${U.TH} ${a} whitespace-nowrap">${t}</th>`).join('')}</tr></thead><tbody>${filas.join('')}</tbody></table></div>`;

  function cuerpo() {
    if (est.cargando) return '<p class="p-6 text-sm text-gris">Cargando márgenes…</p>';
    if (est.error) return `<div class="p-3">${U.aviso('error', est.error)}<button type="button" data-mp-reintentar class="${U.BTN_SEC} mt-2">Reintentar</button></div>`;
    if (!est.codigos.length) return '<p class="p-6 text-sm text-gris">Todavía no hay códigos cargados. Crealos en la pestaña Códigos.</p>';
    const { grupos, exclusivos, sueltos } = agrupar(est.codigos);
    const R = 'text-right';
    const principal = grupos.length ? tabla('Márgenes de producción por producto minorista', [['Producto minorista', ''], ['Costo', R], ['Margen', R], ['Precio final', R], ['Descuento pack', R], ['Precio pack', R], ['Descuento bulto', R], ['Precio bulto', R]], grupos.map(filaGrupo)) : '';
    const cabOtros = [['PLU', ''], ['Producto', ''], ['Costo', R], ['Margen', R], ['Descuento', R], ['Precio final', R]];
    const seccion = (titulo, caption, lista) => (lista.length ? `<h3 class="text-sm font-semibold mt-5 mb-1 px-1">${titulo}</h3>${tabla(caption, cabOtros, lista.map(filaOtro))}` : '');
    return principal + seccion('Mayorista exclusivo', 'Mayorista exclusivo: margen directo sobre el costo', exclusivos) + seccion('Pack y bulto sin lugar en la tabla', 'Pack y bulto sin lugar en la tabla', sueltos);
  }

  function pintar() {
    const raiz = el('p2Margenes');
    if (!raiz) return;
    const banner = !est.sigaDisponible && !est.cargando ? '<div class="mb-3">' + U.aviso('warn', 'No se pudo leer SIGA: no se muestran los precios de SIGA ni se puede igualar a SIGA por ahora.') + '</div>' : '';
    const aviso = est.aviso ? `<div class="mb-3">${U.aviso(est.aviso.tipo, est.aviso.texto)}</div>` : '';
    raiz.innerHTML = `<p class="text-xs text-gris mb-3 max-w-3xl">Precio final = costo × (1 + margen + ${esc(M.pct(est.margenLocales))} de locales), sin IVA. El pack y el bulto aplican un % de descuento sobre el precio final del minorista de su fila (convertido a su unidad en pesables); con «=» se calcula ese % para llegar al precio de SIGA. El mayorista exclusivo (en su sección) va a costo × (1 + margen), sin descuento ni margen de locales. Podés superar el precio de SIGA: se avisa antes de guardar. El precio se pinta de rojo si baja y de amarillo si sube respecto del valor validado (o de SIGA si todavía no hay uno), y de verde al validar. «=» iguala a SIGA, «✓» valida. Enter o salir del campo guarda.</p>${banner}${aviso}${cuerpo()}`;
  }

  // Repinta el <tr> que contiene el código (su grupo entero) y devuelve el foco donde estaba.
  function pintarFila(plu, refoco = false) {
    const tr = [...document.querySelectorAll('[data-mp-fila]')].find(n => n.dataset.mpCodigos.split(' ').includes(plu));
    if (!tr) return;
    const { grupos, exclusivos, sueltos } = agrupar(est.codigos);
    const g = grupos.find(x => x.base.plu === tr.dataset.mpFila);
    const o = [...exclusivos, ...sueltos].find(x => x.plu === tr.dataset.mpFila);
    if (!g && !o) return;
    const foco = refoco ? [`p2m-m-${plu}`, `p2m-d-${plu}`] : [];
    const ae = document.activeElement;
    const previo = ae && tr.contains(ae) && ae.id && !foco.includes(ae.id) ? { id: ae.id, valor: ae.value } : null;
    tr.insertAdjacentHTML('beforebegin', g ? filaGrupo(g) : filaOtro(o));
    tr.remove();
    const i = foco.map(id => document.getElementById(id)).find(Boolean);
    if (i) { i.focus(); i.select(); return; }
    const p = previo && document.getElementById(previo.id);
    if (p && !p.disabled) { p.value = previo.valor; p.focus(); alEscribir(p); } // otro input de la fila: conserva lo tipeado
  }

  // ── carga ──────────────────────────────────────────────────────────────────────────────────────
  async function traer(dueno) {
    const d = await api.general.listar();
    if (!est.dueno || est.dueno.tipo !== dueno.tipo || est.dueno.id !== dueno.id) return false;
    setEst({ codigos: M.filtrarPorDueno(d.codigos, dueno), ivaPct: d.ivaPct, margenLocales: d.margenLocales == null ? 25 : d.margenLocales, sigaDisponible: d.sigaDisponible !== false, cargando: false, error: null });
    return true;
  }
  async function cargar(mostrarCarga) {
    const yo = ++token;
    const dueno = est.dueno;
    if (mostrarCarga) { setEst({ cargando: true, error: null }); pintar(); }
    try { await traer(dueno); } catch (err) { if (yo === token) setEst({ cargando: false, error: api.mensajeCodigo(err) }); }
    if (yo === token) pintar();
  }

  /** @param {{tipo:string, id:string|null}} d dueño del editor abierto */
  function montar(d) {
    if (!el('p2Margenes')) return;
    if (!d.id) { el('p2Margenes').innerHTML = `<p class="p-6 text-sm text-gris">Guardá la ${d.tipo === 'receta' ? 'receta' : 'familia'} primero para ver y editar los márgenes de sus códigos.</p>`; return; }
    est = { ...est, dueno: { tipo: d.tipo, id: d.id }, codigos: [], filaEst: {}, ocupado: [], aviso: null, error: null };
    cargar(true);
  }

  // ── acciones ───────────────────────────────────────────────────────────────────────────────────
  async function fallar(plu, err) {
    const texto = api.mensajeCodigo(err);
    if (api.esConflictoVersion(err)) { // otra persona lo cambió: se recarga y se avisa
      try { await traer(est.dueno); } catch (_e) { /* queda la lista anterior */ }
      marcarFila(plu, null);
      setEst({ aviso: { tipo: 'warn', texto } });
      return pintar();
    }
    marcarFila(plu, { tipo: 'error', texto });
  }

  async function accionFila(plu, textoOk, fn, refoco = false) {
    if (est.ocupado.includes(plu)) return;
    setEst({ ocupado: [...est.ocupado, plu], aviso: null });
    marcarFila(plu, { tipo: 'info', texto: 'Guardando…' });
    pintarFila(plu);
    try {
      await fn(codigo(plu));
      await traer(est.dueno);
      marcarFila(plu, { tipo: 'ok', texto: textoOk });
    } catch (err) { await fallar(plu, err); }
    setEst({ ocupado: est.ocupado.filter(p => p !== plu) });
    if (est.aviso) return pintar();
    // El margen de un minorista mueve el precio de sus variantes: se repintan sin recargar.
    est.codigos.filter(x => x.variante && x.variante.deMinorista === plu).forEach(x => pintarFila(x.plu));
    pintarFila(plu, refoco);
  }

  async function guardarMargen(plu, txt, refoco) {
    const c = codigo(plu);
    if (!c || est.ocupado.includes(plu)) return;
    const m = M.parsearMargen(txt);
    if (!m.ok) { marcarFila(plu, { tipo: 'error', texto: m.error }); return pintarFila(plu, true); }
    if (m.valor === c.margenProduccion) { marcarFila(plu, null); return pintarFila(plu, refoco); }
    const dTxt = valoresFila(plu).d;
    const chk = M.chequearSigaProduccion(c, txt, est.margenLocales, est.ivaPct, dTxt);
    let forzar = false;
    if (chk.supera) { // advertencia, no bloqueo: se pide confirmación y se manda forzar:true
      const precio = M.precioProduccionVivo(c, txt, est.margenLocales, est.ivaPct, dTxt);
      forzar = await confirmar(`El precio calculado ${montoKg(c, precio)} supera el de SIGA ${montoKg(c, c.precioSiga)}. ¿Guardar igual?`, { textoOk: 'Guardar igual' });
      if (!forzar) { marcarFila(plu, null); return pintarFila(plu, true); } // vuelve al valor guardado
    }
    const cambios = cambiosVariantes(c, txt);
    if (cambios.length) { // el minorista validado es la base de sus variantes: se recalculan y hay que revalidarlas
      const lista = cambios.map(x => `${x.tipo === 'pack' ? 'Pack' : 'Bulto'} PLU ${x.plu} ${M.dinero(x.antes)} → ${M.dinero(x.despues)}`).join(' · ');
      const ok = await confirmar(`Cambiar el margen recalcula: ${lista}. Vas a tener que revalidarlos.`, { textoOk: 'Guardar y recalcular' });
      if (!ok) { marcarFila(plu, null); return pintarFila(plu, true); }
    }
    return accionFila(plu, 'Guardado', x => api.general.margenProduccion(plu, m.valor, x.actualizado, forzar), refoco);
  }

  // Variantes con base 'precio-minorista' cuyo precio cambia al guardar el margen tipeado del minorista.
  function cambiosVariantes(min, txt) {
    return est.codigos.filter(v => v.variante && v.variante.deMinorista === min.plu && v.baseDescuento === 'precio-minorista').map(v => ({
      plu: v.plu, tipo: v.variante.tipo,
      antes: M.precioProduccionVivo(v, '', est.margenLocales, est.ivaPct),
      despues: M.precioProduccionVivo(v, '', est.margenLocales, est.ivaPct, undefined, M.baseVarianteViva(v, min, txt, est.margenLocales, est.ivaPct)),
    })).filter(x => x.despues != null && x.antes !== x.despues);
  }

  async function guardarDescuento(plu, txt, refoco) {
    const c = codigo(plu);
    if (!c || est.ocupado.includes(plu)) return;
    const d = M.parsearDescuento(txt);
    if (!d.ok) { marcarFila(plu, { tipo: 'error', texto: d.error }); return pintarFila(plu, true); }
    if (d.valor === (c.descuentoPct == null ? null : c.descuentoPct)) { marcarFila(plu, null); return pintarFila(plu, refoco); }
    const mTxt = valoresFila(plu).m;
    const chk = M.chequearSigaProduccion(c, mTxt, est.margenLocales, est.ivaPct, txt);
    let forzar = false;
    if (chk.supera) {
      const precio = M.precioProduccionVivo(c, mTxt, est.margenLocales, est.ivaPct, txt);
      forzar = await confirmar(`El precio calculado ${montoKg(c, precio)} supera el de SIGA ${montoKg(c, c.precioSiga)}${c.descuentoMin == null ? '' : ` (descuento mínimo ${M.pct(c.descuentoMin)})`}. ¿Guardar igual?`, { textoOk: 'Guardar igual' });
      if (!forzar) { marcarFila(plu, null); return pintarFila(plu, true); }
    }
    return accionFila(plu, 'Guardado', x => api.general.descuento(plu, d.valor, x.actualizado, forzar), refoco);
  }

  function validar(plu) {
    return accionFila(plu, 'Validado', x => api.general.validarProduccion(plu, x.actualizado));
  }

  async function igualar(plu) {
    const c = codigo(plu);
    if (!c) return;
    const que = M.esVariante(c) ? 'el descuento' : 'el margen de producción';
    const locales = M.esMayorista(c) ? '' : ` (con el margen de locales de ${M.pct(est.margenLocales)})`;
    const ok = await confirmar(`Igualar el PLU ${plu} a SIGA: se calcula ${que} una sola vez para que el precio final sea ${montoKg(c, c.precioSiga)}${locales}. Después queda fijo: si cambia el costo, el precio se mueve. ¿Igualar?`, { textoOk: 'Igualar a SIGA' });
    if (ok) accionFila(plu, M.esVariante(c) ? 'Descuento igualado a SIGA' : 'Margen igualado a SIGA', x => api.general.igualarProduccion(plu, x.actualizado));
  }

  // Mientras se tipea: precio calculado en vivo y marca de inválido si supera SIGA (sin tocar el input).
  function alEscribir(t) {
    const plu = t.dataset.mp || t.dataset.desc;
    const c = codigo(plu);
    if (!c) return;
    const v = valoresFila(plu);
    const chk = M.chequearSigaProduccion(c, v.m, est.margenLocales, est.ivaPct, v.d);
    const err = document.getElementById(`p2m-e-${plu}`);
    const pt = document.getElementById(`p2m-pt-${plu}`);
    const base = baseViva(c);
    if (pt) { pt.className = claseCeldaPrecio(estadoVivo(c, v.m, v.d, base)); pt.innerHTML = celdaPrecio(c, v.m, v.d, base); }
    if (t.dataset.mp) { // el margen del minorista mueve el precio de su pack y bulto con base calculada
      est.codigos.filter(x => x.variante && x.variante.deMinorista === plu && x.baseDescuento === 'precio-minorista').forEach(x => {
        const td = document.getElementById(`p2m-pt-${x.plu}`);
        const bx = baseViva(x);
        const dx = valoresFila(x.plu).d;
        if (td) { td.className = claseCeldaPrecio(estadoVivo(x, '', dx, bx)); td.innerHTML = celdaPrecio(x, '', dx, bx); }
      });
    }
    if (err) { err.textContent = chk.supera ? `${chk.texto} (se pide confirmar al guardar)` : ''; err.className = `block text-[11px] ${chk.supera ? 'text-warn' : 'text-gris'}`; err.setAttribute('role', 'status'); }
  }

  let enlazado = false;
  function iniciar() {
    const raiz = el('panel-prod2'); // panel entero: Solo etiquetado monta los márgenes fuera de #p2Detalle
    if (enlazado || !raiz) return;
    enlazado = true;
    const guardar = (t, refoco) => (t.dataset.mp ? guardarMargen(t.dataset.mp, t.value, refoco) : guardarDescuento(t.dataset.desc, t.value, refoco));
    raiz.addEventListener('input', ev => { if (ev.target.dataset && (ev.target.dataset.mp || ev.target.dataset.desc)) alEscribir(ev.target); });
    raiz.addEventListener('change', ev => { if (ev.target.dataset && (ev.target.dataset.mp || ev.target.dataset.desc)) guardar(ev.target, false); });
    raiz.addEventListener('keydown', ev => {
      const plu = ev.target.dataset && (ev.target.dataset.mp || ev.target.dataset.desc);
      if (!plu || !['Enter', 'Escape'].includes(ev.key)) return;
      ev.preventDefault();
      if (ev.key === 'Enter') return guardar(ev.target, true);
      marcarFila(plu, null); // Escape: vuelve al valor guardado
      pintarFila(plu, true);
    });
    raiz.addEventListener('click', ev => {
      const b = ev.target.closest('[data-mp-igualar],[data-mp-validar],[data-mp-reintentar]');
      if (!b) return;
      if (b.dataset.mpIgualar) igualar(b.dataset.mpIgualar); else if (b.dataset.mpValidar) validar(b.dataset.mpValidar); else cargar(true);
    });
  }
  iniciar();

  P.margenes = { montar };
})();
