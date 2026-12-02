// Producción v2 · tab Márgenes del editor de receta / familia: margen de producción de cada código del dueño (base y variantes).
// Consume GET /general filtrado por dueño. El margen de locales es de solo lectura (se cambia en Configuración). Lógica pura en
// prod2_general_modelo.js. Pinta dentro de #p2Margenes; lo monta P.margenes.montar({tipo,id}) desde prod2_recetas.js / prod2_familias.js.
// Usa esc(), confirmar() de precios_comun.js / precios_config.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const { api, genModelo: M, ui: U } = P;
  const el = id => document.getElementById(id);
  const BTN_FILA = 'px-2 py-1 rounded-lg border border-borde bg-white text-xs hover:bg-bg disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-verde';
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
  // Mensaje de la fila + precio calculado en vivo: van en la celda del margen, o en la del descuento si la variante no tiene input de margen.
  function bloqueMsg(c) {
    const msg = est.filaEst[c.plu];
    const clase = msg && msg.tipo === 'error' ? 'text-crit' : (msg && msg.tipo === 'ok' ? 'text-ok' : 'text-gris');
    return `<span id="p2m-e-${esc(c.plu)}" data-mp-error="${esc(c.plu)}" role="${msg && msg.tipo === 'error' ? 'alert' : 'status'}" class="block text-[11px] min-h-[1rem] ${clase}">${msg ? esc(msg.texto) : ''}</span>
      <span id="p2m-c-${esc(c.plu)}" data-mp-calc="${esc(c.plu)}" class="block text-[11px] text-gris tabular-nums">${textoCalculado(c, txtMargen(c), txtDesc(c))}</span>`;
  }
  const describe = c => `aria-describedby="p2m-c-${esc(c.plu)} p2m-e-${esc(c.plu)}"`;

  function celdaMargen(c) {
    if (M.esVariante(c)) return '<span class="text-gris" aria-label="No aplica">—</span>';
    return `<label for="p2m-m-${esc(c.plu)}" class="sr-only">Margen de producción del PLU ${esc(c.plu)}, en porcentaje</label>
      <input id="p2m-m-${esc(c.plu)}" data-mp="${esc(c.plu)}" type="text" inputmode="decimal" value="${esc(txtMargen(c))}" placeholder="—" autocomplete="off" ${describe(c)} class="w-20 text-right tabular-nums ${U.INPUT}"${est.ocupado.includes(c.plu) ? ' disabled' : ''}>
      ${bloqueMsg(c)}`;
  }

  // Base de la variante: precio SIGA del minorista sin IVA, en una línea chica.
  const lineaBase = c => `<span class="block text-[11px] text-gris tabular-nums">${c.precioSinDescuento == null ? 'Minorista sin precio SIGA' : `sobre ${esc(M.dinero(c.precioSinDescuento))} s/IVA`}</span>`;

  // Descuento sobre el minorista: input solo en mayoristas (variantes y exclusivo); los minoristas no tienen.
  function celdaDescuento(c) {
    if (!M.esMayorista(c)) return '<span class="text-gris" aria-label="No aplica">—</span>';
    return `<label for="p2m-d-${esc(c.plu)}" class="sr-only">Descuento del PLU ${esc(c.plu)} sobre el minorista, en porcentaje</label>
      <input id="p2m-d-${esc(c.plu)}" data-desc="${esc(c.plu)}" type="text" inputmode="decimal" value="${esc(txtDesc(c))}" placeholder="—" autocomplete="off" ${describe(c)} class="w-20 text-right tabular-nums ${U.INPUT}"${est.ocupado.includes(c.plu) ? ' disabled' : ''}>
      ${M.esVariante(c) ? `${lineaBase(c)}${bloqueMsg(c)}` : (c.descuentoMin != null ? `<span class="block text-[11px] text-gris">mín. ${esc(M.pct(c.descuentoMin))} para igualar SIGA</span>` : '')}`;
  }

  // «Precio calculado $ X» y la diferencia vs SIGA (en vivo mientras se tipea). Texto plano: se escapa al usarlo.
  function textoCalculado(c, txt, txtD) {
    const precio = M.precioProduccionVivo(c, txt, est.margenLocales, est.ivaPct, txtD);
    if (precio == null) return '';
    const dif = M.diferencia(precio, c.precioSiga);
    return esc(`Precio calculado ${montoKg(c, precio)}${dif ? ` · ${M.textoDif(dif)} vs SIGA` : ''}`);
  }

  // Precio de venta calculado + color según suba/baje respecto del validado (o de SIGA). Siempre con texto, no solo color.
  const ESTADO_PRECIO = {
    validado: { clase: 'bg-ok/10 text-ok', texto: '✓ validado' },
    baja: { clase: 'bg-crit/10 text-crit', texto: '↓ baja' },
    sube: { clase: 'bg-warn/10 text-warn', texto: '↑ sube' },
    igual: { clase: '', texto: '= SIGA' },
  };
  const claseCeldaPrecio = (e, c) => `${U.TD}${M.esVariante(c) ? ' !py-0.5' : ''} text-right tabular-nums ${e ? ESTADO_PRECIO[e].clase : ''}`;
  function celdaPrecio(c, txt, txtD) {
    const precio = M.precioProduccionVivo(c, txt, est.margenLocales, est.ivaPct, txtD);
    const e = M.estadoPrecioProduccion(precio, c);
    const v = c.validadoProduccion;
    const validado = v && v.fecha ? `<span class="block text-[11px] text-gris">Validado ${esc(String(v.fecha).slice(0, 10))}${v.precio != null ? ` · ${esc(montoKg(c, v.precio))}` : ''}</span>` : '';
    return `<span class="font-semibold">${esc(precio == null ? '—' : montoKg(c, precio))}</span>${e ? `<span class="block text-[11px] font-semibold">${ESTADO_PRECIO[e].texto}</span>` : ''}<span class="block text-[11px] text-gris">SIGA ${esc(montoKg(c, c.precioSiga))}</span>${validado}`;
  }

  function acciones(c) {
    const ocup = est.ocupado.includes(c.plu);
    const may = M.esMayorista(c);
    const sinB = M.sinBase(c);
    const off = ocup || c.costoVenta == null || c.precioSiga == null || sinB;
    const tip = c.precioSiga == null ? 'Este código no tiene precio de venta en SIGA' : (c.costoVenta == null ? 'Falta costo' : (sinB ? (M.esVariante(c) ? 'El minorista no tiene precio en SIGA' : 'Falta el margen de producción') : (may ? 'Calcula el descuento para llegar al precio de SIGA' : 'Calcula el margen de producción para llegar al precio de SIGA')));
    const offV = ocup || c.costoVenta == null || sinB || (may && c.descuentoPct == null);
    const tipV = offV && !ocup ? 'Falta el costo, el precio base o margen, o el descuento' : 'Fija el margen y el costo actuales como valores validados: el precio se pinta de rojo si baja y de amarillo si sube respecto de este.';
    const btn = M.esVariante(c) ? BTN_FILA.replace('py-1', 'py-0.5') : BTN_FILA;
    return `<button type="button" data-mp-igualar="${esc(c.plu)}" title="${esc(tip)}" class="${btn}"${off ? ' disabled' : ''}>Igualar a SIGA</button>
      <button type="button" data-mp-validar="${esc(c.plu)}" title="${esc(tipV)}" class="${BTN_FILA}"${offV ? ' disabled' : ''}>Validar</button>`;
  }

  // Pack/bulto: código secundario, compacto y sangrado bajo su minorista.
  function filaVariante(c) {
    const tipo = c.variante.tipo === 'bulto' ? 'Bulto' : 'Pack';
    const td = `${U.TD} !py-0.5`;
    const gris = '<span class="text-gris" aria-label="No aplica">—</span>';
    return `<tr data-mp-fila="${esc(c.plu)}" data-mp-variante="${esc(c.variante.deMinorista)}" class="bg-bg/40 text-xs hover:bg-bg/60">
      <th scope="row" class="${td} pl-6 text-left font-semibold tabular-nums"><span aria-hidden="true" class="text-gris font-normal">↳ </span>${esc(c.plu)}</th>
      <td class="${td}">${esc(c.nombre || '—')} <span class="inline-block rounded-full border border-borde bg-white px-1.5 text-[10px] font-semibold text-gris">${tipo}</span><span class="text-[11px] text-gris"> de ${esc(c.variante.deMinorista)}</span></td>
      <td class="${td} text-right text-gris">= minorista</td>
      <td class="${td} text-right">${celdaMargen(c)}</td>
      <td class="${td} text-right">${celdaDescuento(c)}</td>
      <td class="${td} text-right">${gris}</td>
      <td id="p2m-pt-${esc(c.plu)}" class="${claseCeldaPrecio(M.estadoPrecioProduccion(M.precioProduccionVivo(c, txtMargen(c), est.margenLocales, est.ivaPct, txtDesc(c)), c), c)}">${celdaPrecio(c, txtMargen(c), txtDesc(c))}</td>
      <td class="${td} whitespace-nowrap">${acciones(c)}</td></tr>`;
  }

  function fila(c) {
    if (M.esVariante(c)) return filaVariante(c);
    return `<tr data-mp-fila="${esc(c.plu)}" class="hover:bg-bg/60">
      <th scope="row" class="${U.TD} text-left font-semibold tabular-nums">${esc(c.plu)}</th>
      <td class="${U.TD}">${esc(c.nombre || '—')}<span class="block text-[11px] text-gris">${esc(M.tipoTexto(c))}</span></td>
      <td class="${U.TD} text-right tabular-nums">${esc(montoKg(c, c.costoVenta))}</td>
      <td class="${U.TD} text-right">${celdaMargen(c)}</td>
      <td class="${U.TD} text-right">${celdaDescuento(c)}</td>
      <td class="${U.TD} text-right tabular-nums">${M.esMayorista(c) ? '<span class="text-gris" aria-label="No aplica">—</span>' : esc(M.pct(est.margenLocales))}</td>
      <td id="p2m-pt-${esc(c.plu)}" class="${claseCeldaPrecio(M.estadoPrecioProduccion(M.precioProduccionVivo(c, txtMargen(c), est.margenLocales, est.ivaPct, txtDesc(c)), c), c)}">${celdaPrecio(c, txtMargen(c), txtDesc(c))}</td>
      <td class="${U.TD} whitespace-nowrap">${acciones(c)}</td></tr>`;
  }

  // Cada pack/bulto va bajo su minorista (pack antes que bulto, luego PLU); los huérfanos al final. Devuelve una copia.
  function ordenar(codigos) {
    const esBase = c => !M.esVariante(c);
    const bases = new Set(codigos.filter(esBase).map(c => c.plu));
    const rank = c => (c.variante.tipo === 'bulto' ? 1 : 0);
    const hijos = b => codigos.filter(c => c.variante && c.variante.deMinorista === b).sort((x, y) => rank(x) - rank(y) || String(x.plu).localeCompare(String(y.plu), undefined, { numeric: true }));
    const huerfanos = codigos.filter(c => M.esVariante(c) && !bases.has(c.variante.deMinorista));
    return [...codigos.filter(esBase).flatMap(c => [c, ...hijos(c.plu)]), ...huerfanos];
  }

  function cuerpo() {
    if (est.cargando) return '<p class="p-6 text-sm text-gris">Cargando márgenes…</p>';
    if (est.error) return `<div class="p-3">${U.aviso('error', est.error)}<button type="button" data-mp-reintentar class="${U.BTN_SEC} mt-2">Reintentar</button></div>`;
    if (!est.codigos.length) return '<p class="p-6 text-sm text-gris">Todavía no hay códigos cargados. Crealos en la pestaña Códigos.</p>';
    const cab = [['PLU', ''], ['Producto', ''], ['Costo de la presentación', 'text-right'], ['Margen de producción', 'text-right'], ['Descuento %', 'text-right'], ['Margen de locales', 'text-right'], ['Precio de venta', 'text-right'], ['Acciones', '']]
      .map(([t, a]) => `<th scope="col" class="${U.TH} ${a} whitespace-nowrap">${t}</th>`).join('');
    return `<div class="overflow-x-auto"><table class="w-full text-sm"><caption class="sr-only">Márgenes de producción de los códigos</caption><thead><tr>${cab}</tr></thead><tbody>${ordenar(est.codigos).map(fila).join('')}</tbody></table></div>`;
  }

  function pintar() {
    const raiz = el('p2Margenes');
    if (!raiz) return;
    const banner = !est.sigaDisponible && !est.cargando ? '<div class="mb-3">' + U.aviso('warn', 'No se pudo leer SIGA: no se muestran los precios de SIGA ni se puede igualar a SIGA por ahora.') + '</div>' : '';
    const aviso = est.aviso ? `<div class="mb-3">${U.aviso(est.aviso.tipo, est.aviso.texto)}</div>` : '';
    raiz.innerHTML = `<p class="text-xs text-gris mb-3 max-w-3xl">El precio se calcula sumando el margen de producción y el de locales sobre el costo. Los mayoristas no llevan margen de locales: el mayorista exclusivo suma su margen de producción al costo y aplica su descuento; las filas con ↳ son packs y bultos: descuentan sobre el precio de SIGA (sin IVA) del minorista de arriba. Podés poner un margen que supere el precio de SIGA: se avisa antes de guardar. El precio se pinta de rojo si baja y de amarillo si sube respecto del valor validado (o de SIGA si todavía no hay uno), y de verde al validar. Validar fija el margen y el costo. Enter o salir del campo guarda.</p>${banner}${aviso}${cuerpo()}`;
  }

  function pintarFila(plu, refoco = false) {
    const c = codigo(plu);
    const tr = [...document.querySelectorAll('[data-mp-fila]')].find(n => n.dataset.mpFila === plu);
    if (!c || !tr) return;
    tr.insertAdjacentHTML('beforebegin', fila(c));
    tr.remove();
    if (refoco) { const i = document.getElementById(`p2m-m-${plu}`) || document.getElementById(`p2m-d-${plu}`); if (i) { i.focus(); i.select(); } }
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
    if (!d.id) { el('p2Margenes').innerHTML = `<p class="p-6 text-sm text-gris">Guardá la ${d.tipo === 'familia' ? 'familia' : 'receta'} primero para ver y editar los márgenes de sus códigos.</p>`; return; }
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
    return accionFila(plu, 'Guardado', x => api.general.margenProduccion(plu, m.valor, x.actualizado, forzar), refoco);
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
    const que = M.esMayorista(c) ? 'el descuento' : 'el margen de producción';
    const ok = await confirmar(`Igualar el PLU ${plu} a SIGA: se calcula ${que} una sola vez para que el precio final sea ${montoKg(c, c.precioSiga)} ${M.esMayorista(c) ? '' : ` (con el margen de locales de ${M.pct(est.margenLocales)})`}. Después queda fijo: si cambia el costo, el precio se mueve. ¿Igualar?`, { textoOk: 'Igualar a SIGA' });
    if (ok) accionFila(plu, M.esMayorista(c) ? 'Descuento igualado a SIGA' : 'Margen igualado a SIGA', x => api.general.igualarProduccion(plu, x.actualizado));
  }

  // Mientras se tipea: precio calculado en vivo y marca de inválido si supera SIGA (sin tocar el input).
  function alEscribir(t) {
    const plu = t.dataset.mp || t.dataset.desc;
    const c = codigo(plu);
    if (!c) return;
    const v = valoresFila(plu);
    const chk = M.chequearSigaProduccion(c, v.m, est.margenLocales, est.ivaPct, v.d);
    const calc = document.getElementById(`p2m-c-${plu}`);
    const err = document.getElementById(`p2m-e-${plu}`);
    if (calc) calc.innerHTML = textoCalculado(c, v.m, v.d);
    const pt = document.getElementById(`p2m-pt-${plu}`);
    if (pt) { pt.className = claseCeldaPrecio(M.estadoPrecioProduccion(M.precioProduccionVivo(c, v.m, est.margenLocales, est.ivaPct, v.d), c), c); pt.innerHTML = celdaPrecio(c, v.m, v.d); }
    if (err) { err.textContent = chk.supera ? `${chk.texto} (se pide confirmar al guardar)` : ''; err.className = `block text-[11px] min-h-[1rem] ${chk.supera ? 'text-warn' : 'text-gris'}`; err.setAttribute('role', 'status'); }
  }

  let enlazado = false;
  function iniciar() {
    const raiz = el('p2Detalle');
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
