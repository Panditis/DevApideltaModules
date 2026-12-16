// Producción v2 · HTML de la pestaña Códigos: barra de acciones, tabla (variantes anidadas bajo su minorista,
// checkbox por código) y desglose de costeo por código (base o código base + insumos, "Sin costo" en los faltantes).
// Funciones puras estado → HTML; los eventos los maneja prod2_codigos.js (atributos data-cod*).
// Usa esc() y fmtMoney() de precios_comun.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const U = P.ui;
  const M = P.codModelo;
  const money = n => (n == null ? '—' : `$ ${fmtMoney(n)}`);
  const SIN_COSTO = `<span class="${U.CHIP} bg-crit/10 text-crit">Sin costo</span>`;
  const TIPO_CHIP = { minorista: 'bg-verde/10 text-verde', 'mayorista exclusivo': 'bg-warn/10 text-warn' };

  const etiquetado = d => M.esEtiquetado(d);
  const nombreDe = (c, plu) => (c.nombres || {})[plu] || ((c.fuentes || {})[plu] || {}).nombre || null;

  function fuenteTxt(c) {
    const f = c.fuente || {};
    if (f.tipo === 'etiquetado') return 'Producto + insumos';
    const origen = f.tipo === 'familia' ? 'Familia' : 'Receta';
    return f.costoKg == null ? `${origen} (sin costo)` : `${origen} · ${money(f.costoKg)}/kg`;
  }

  function usoTxt(c) {
    if (c.variante) return `vinculado a ${esc(c.variante.deMinorista)}`;
    if (etiquetado(c.dueno)) return c.manoObraMin == null ? '—' : `${fmtMoney(c.manoObraMin)} min`;
    return c.kgMP == null ? '—' : `${fmtMoney(c.kgMP)} kg`;
  }

  function insumosTxt(c) {
    if (!(c.insumos || []).length) return '<span class="text-gris">—</span>';
    return c.insumos.map(i => `${esc(i.cantidad)} × ${esc(nombreDe(c, i.plu) || i.plu)} <span class="text-gris">(${esc(i.rol)})</span>`).join(', ');
  }

  // ── desglose de costeo ─────────────────────────────────────────────────────────────────────────
  // Mano de obra de un código etiquetado ($ = min/unid × costo hora, calculado por el backend en costeo.manoObra).
  function filaManoObra(c, fila) {
    const mo = c.costeo.manoObra;
    if (!etiquetado(c.dueno) || !mo) return '';
    return fila('Mano de obra', `${fmtMoney(mo.cantidad)} min`, mo.costoUnit, mo.importe);
  }

  // Costos extra de la familia de etiquetado (importe por unidad, calculado por el backend en costeo.extras).
  function filaExtras(c) {
    const x = c.costeo.extras;
    if (!etiquetado(c.dueno) || !x) return '';
    const nombre = esc(x.familia || (c.dueno && c.dueno.nombre) || '');
    const lineas = (x.lineas || []).map(l => `<li class="flex justify-between gap-4"><span>${esc(l.concepto)}</span><span class="tabular-nums">${money(l.importe)}</span></li>`).join('');
    const rotulo = `Costos extra (familia ${nombre})`;
    const celda = lineas ? `<details><summary class="cursor-pointer">${rotulo}</summary><ul class="mt-1 text-xs text-gris">${lineas}</ul></details>` : rotulo;
    return `<tr><td class="${U.TD}">${celda}</td><td class="${U.TD}"></td><td class="${U.TD}"></td><td class="${U.TD} text-right tabular-nums">${x.importe == null ? SIN_COSTO : money(x.importe)}</td></tr>`;
  }

  // Fila del producto etiquetado: fuente usada (Sistema / Última compra dd/mm / Manual), chips "hoy" y "auto", la otra fuente en gris
  // y el cambio rápido de fuente (PUT del código, sin abrir el form). Con costo manual no hay nada que elegir.
  function conceptoProducto(c, base) {
    const manual = base.fuenteBase === 'manual' || (base.fuenteBase === undefined && c.costoManual != null);
    const nombre = `Producto ${esc(base.plu || c.plu)}`;
    if (manual) return `${nombre} (costo manual)`;
    if (!base.fuenteBase) return nombre;
    const uc = base.fuenteBase === 'ultimaCompra';
    const fecha = base.fechaUltimaCompra ? M.fechaCorta(base.fechaUltimaCompra) : '';
    const chip = (t, cls) => ` <span class="${U.CHIP} ${cls}">${t}</span>`;
    const otra = uc ? ['Sistema', base.costoSistema] : ['Última compra', base.costoUltimaCompra];
    const fuente = uc ? `Última compra${fecha ? ` (${fecha})` : ''}` : 'Sistema';
    const btn = (v, t) => {
      const act = (c.fuenteCosto || null) === v;
      return `<button type="button" class="${U.BTN_SEC} !px-2 !py-0.5 text-xs${act ? ' font-bold' : ''}" data-cod="fuente-costo" data-plu="${esc(c.plu)}" data-fuente="${v || 'auto'}" aria-pressed="${act}">${t}</button>`;
    };
    return `${nombre} (${fuente})${base.ingresoHoy ? chip('hoy', 'bg-verde/10 text-verde') : ''}${base.automatico ? chip('auto', 'bg-bg text-gris border border-borde') : ''}
      <div class="text-xs text-gris">${otra[0]}: ${otra[1] == null ? 'sin dato' : money(otra[1])}</div>
      <div class="flex flex-wrap gap-1 mt-1" role="group" aria-label="Fuente del costo del producto">${btn(null, 'Auto')}${btn('sistema', 'Sistema')}${btn('ultimaCompra', 'Última compra')}</div>`;
  }

  function lineasDesglose(c) {
    const { base, lineas } = c.costeo;
    const concepto = etiquetado(c.dueno) && base.tipo !== 'codigoBase' ? conceptoProducto(c, base)
      : base.tipo === 'codigoBase' ? `Código base ${esc(base.plu)}` : base.tipo === 'mp' ? `${c.fuente && c.fuente.tipo === 'familia' ? 'Materia prima' : 'Receta'} (kg usados)` : `Base${base.plu ? ` ${esc(base.plu)}` : ''} (datos anteriores)`; // tolera caché vieja con base 'minorista'
    const fila = (txt, cant, cu, imp) => `<tr><td class="${U.TD}">${txt}</td><td class="${U.TD} text-right tabular-nums">${esc(cant)}</td>
      <td class="${U.TD} text-right tabular-nums">${cu == null ? SIN_COSTO : money(cu)}</td><td class="${U.TD} text-right tabular-nums">${imp == null ? SIN_COSTO : money(imp)}</td></tr>`;
    const ins = lineas.map(l => fila(`${esc(nombreDe(c, l.plu) || '—')} · PLU ${esc(l.plu)} · ${esc(l.rol)}`, l.cantidad, l.costoUnit, l.importe));
    return [fila(concepto, base.cantidad, base.costoUnit, base.importe), ...ins, filaExtras(c), filaManoObra(c, fila)].join('');
  }

  // ── costo de fraccionado (calculado por el backend con el costeo de Fraccionado; solo lectura) ──
  const AVISOS_FR = {
    maquinaInexistente: 'La máquina marcada ya no existe en el costeo de Fraccionado: no suma costo.',
    valorEnergia: 'Falta el valor del kWh en Costos compartidos: se calculó sin energía.',
    sinBobina: 'Este peso no tiene bobina configurada en Fraccionado: no suma bolsa.',
    sinCostoBobina: 'La bobina no tiene costo cargado en Fraccionado: no suma bolsa.',
    sinBolsa: 'Este peso no tiene bolsa ni bobina configurada en Fraccionado: no suma bolsa.',
    costoHora: 'Falta el costo por hora de mano de obra en Costos compartidos: no suma mano de obra.',
  };
  const ROL_FR = { maquina: 'Máquina', energia: 'Energía', mo: 'Mano de obra', insumo: 'Insumo' };
  const avisoFr = a => (a.startsWith('sinCosto:') ? `El insumo ${a.slice(9)} no tiene costo: no suma.` : AVISOS_FR[a] || a);
  const avisosFr = c => ((c.fraccionadoCosto && c.fraccionadoCosto.avisos) || []).map(avisoFr);

  // Lo que suma el fraccionado va como filas del costeo (así la tabla cierra con el costo del código). Los insumos
  // 'propios' no se repiten: ya son las filas de insumos del código.
  function filasFraccionado(c) {
    const f = c.fraccionadoCosto;
    if (!f) return '';
    const modo = f.tipo === 'maquina' ? 'máquina' : 'manual';
    return f.lineas.filter(l => l.origen !== 'propios').map(l => `<tr><td class="${U.TD}">Fraccionado (${modo}) · ${esc(l.nombre || ROL_FR[l.rol] || l.rol)}</td>
      <td class="${U.TD} text-right tabular-nums">${l.rol === 'insumo' ? esc(l.cantidad) : `${esc(l.cantidad)} min`}</td>
      <td class="${U.TD} text-right tabular-nums">${money(l.costoUnit)}${l.rol === 'insumo' ? '' : '/h'}</td><td class="${U.TD} text-right tabular-nums">${money(l.importe)}</td></tr>`).join('');
  }

  function notaFraccionado(c) {
    const f = c.fraccionadoCosto;
    if (!f) return '';
    const suma = f.lineas.some(l => l.origen !== 'propios');
    const propios = f.lineas.some(l => l.origen === 'propios');
    const nota = !suma && !propios ? 'Fraccionado: sin líneas, no suma costo.'
      : propios ? 'Fraccionado manual con insumos propios: los insumos son los de arriba, no se suman dos veces.' : '';
    const avisos = avisosFr(c).map(t => `<div class="mt-2">${U.aviso('warn', t)}</div>`).join('');
    return `${nota ? `<p class="mt-2 px-2 text-xs text-gris">${nota}</p>` : ''}${avisos}`;
  }

  const avisosEtiq = c => (etiquetado(c.dueno) ? (c.costeo.avisos || []) : []).filter(a => a === 'costoHora')
    .map(() => `<div class="mt-2">${U.aviso('warn', AVISOS_FR.costoHora)}</div>`).join('');

  function desglose(c) {
    const cab = ['Concepto', 'Cantidad', 'Costo unit.', 'Importe'].map((h, n) => `<th scope="col" class="${U.TH}${n ? ' text-right' : ''}">${h}</th>`).join('');
    return `<table class="w-full text-sm"><caption class="sr-only">Costeo del código ${esc(c.plu)}</caption><thead><tr>${cab}</tr></thead>
      <tbody>${lineasDesglose(c)}${filasFraccionado(c)}</tbody>
      <tfoot><tr><th scope="row" colspan="3" class="px-2 pt-2 text-right font-bold">Costo del código</th>
      <td class="px-2 pt-2 text-right font-bold tabular-nums text-verde">${c.costeo.costo == null ? SIN_COSTO : money(c.costeo.costo)}</td></tr></tfoot></table>${notaFraccionado(c)}${avisosEtiq(c)}`;
  }

  // ── tabla ──────────────────────────────────────────────────────────────────────────────────────
  function acciones(c) {
    const b = (txt, cod, extra = '') => `<button type="button" class="${U.BTN_SEC} !px-2 !py-1 text-xs" data-cod="${cod}" data-plu="${esc(c.plu)}"${extra}>${txt}</button>`;
    const traer = !c.variante && c.tipo === 'minorista' ? b('Traer bulto/pack', 'variantes') : '';
    const editar = c.variante ? (etiquetado(c.dueno) ? '' : b('Cambiar venta', 'venta')) : b('Editar', 'editar'); // la variante solo cambia cómo se vende
    return `<div class="flex flex-wrap gap-1 justify-end">${traer}${editar}
      <button type="button" class="${U.BTN_QUITAR} !w-auto px-2 text-xs" data-cod="quitar" data-plu="${esc(c.plu)}" aria-label="Quitar código ${esc(c.plu)}">Quitar</button></div>`;
  }

  // Botón de desplegar las variantes de un minorista + contador + aviso de "Sin costo" y selección si están ocultas.
  function desplegable(c, est, res) {
    if (!res) return '';
    const abierto = est.abiertos.includes(c.plu);
    const ids = est.lista.filter(v => v.variante && v.variante.deMinorista === c.plu).map(v => `p2-var-${v.plu}`).join(' ');
    const sel = est.lista.filter(v => v.variante && v.variante.deMinorista === c.plu && est.seleccion.includes(v.plu)).length;
    const ocultas = abierto ? '' : `${res.sinCosto ? ` <span class="${U.CHIP} bg-crit/10 text-crit">${res.sinCosto} sin costo</span>` : ''}${sel ? ` <span class="${U.CHIP} bg-verde/10 text-verde">${sel} seleccionada${sel === 1 ? '' : 's'}</span>` : ''}`;
    return `<button type="button" class="w-6 h-6 mr-1 rounded text-gris hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-verde" data-cod="ver-variantes" data-plu="${esc(c.plu)}" aria-expanded="${abierto}" aria-controls="${esc(ids)}" aria-label="${abierto ? 'Ocultar' : 'Mostrar'} bulto y pack de ${esc(c.plu)}"><span aria-hidden="true" class="inline-block transition-transform ${abierto ? 'rotate-90' : ''}">▸</span></button>
      <span class="text-xs font-normal text-gris">${M.textoVariantes(res.total)}</span>${ocultas}`;
  }

  function filaCodigo({ c, nivel }, est, res) {
    const abierto = est.expandidos.includes(c.plu);
    const oculta = !M.estaVisible({ c, nivel }, est.abiertos);
    const tipo = M.etiquetaTipo(c);
    const sangria = nivel ? '<span aria-hidden="true" class="text-gris mr-1">↳</span>' : '';
    const costo = c.costeo.costo == null ? SIN_COSTO : money(c.costeo.costo);
    const fila = `<tr${nivel ? ` id="p2-var-${esc(c.plu)}"` : ''}${oculta ? ' hidden' : ''} class="${nivel ? 'bg-bg/50' : ''}">
      <td class="${U.TD} w-8"><input type="checkbox" data-cod-sel="${esc(c.plu)}"${est.seleccion.includes(c.plu) ? ' checked' : ''} aria-label="Seleccionar código ${esc(c.plu)}"></td>
      <th scope="row" class="${U.TD} text-left font-semibold tabular-nums whitespace-nowrap">${sangria}${esc(c.plu)}${nivel ? '' : desplegable(c, est, res)}</th>
      <td class="${U.TD}">${c.nombre ? esc(c.nombre) : '—'}</td>
      <td class="${U.TD}"><span class="${U.CHIP} ${TIPO_CHIP[tipo] || 'bg-bg text-gris border border-borde'}">${esc(tipo)}</span></td>
      <td class="${U.TD} whitespace-nowrap">${usoTxt(c)}</td>
      <td class="${U.TD} text-xs">${insumosTxt(c)}</td>
      <td class="${U.TD} text-right tabular-nums whitespace-nowrap"><button type="button" class="underline decoration-dotted rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-verde" data-cod="costeo" data-plu="${esc(c.plu)}" aria-expanded="${abierto}" aria-label="Ver costeo del código ${esc(c.plu)}">${costo}</button>${avisosFr(c).length ? ` <span class="${U.CHIP} bg-warn/10 text-warn" title="${esc(avisosFr(c).join(' '))}">Fraccionado: aviso</span>` : ''}</td>
      <td class="${U.TD} text-xs text-gris">${fuenteTxt(c)}</td>
      <td class="${U.TD}">${acciones(c)}</td></tr>`;
    const detalle = abierto && !oculta ? `<tr><td></td><td colspan="8" class="px-2 pb-3">${desglose(c)}</td></tr>` : '';
    return fila + detalle;
  }

  const tipoDe = est => (est.dueno && est.dueno.tipo) || 'receta';
  // Texto del dueño en frases ("Códigos de la receta"): la familia de etiquetado se dice "familia".
  const duenoFrase = est => (tipoDe(est) === 'etiquetado' ? 'familia' : tipoDe(est));

  function tabla(est) {
    const filas = M.agrupar(est.lista);
    const resumen = M.resumenVariantes(est.lista);
    const todos = filas.length > 0 && filas.every(({ c }) => est.seleccion.includes(c.plu));
    const cab = [['Todos', true], ['PLU'], ['Producto'], ['Tipo'], [{ familia: 'Kg de materia prima', etiquetado: 'Mano de obra' }[tipoDe(est)] || 'Kg de receta'], ['Insumos'], ['Costo', 'der'], ['Fuente del costo'], ['']].map(([h, esTodos]) => {
      if (esTodos === true) return `<th scope="col" class="${U.TH} w-8"><input type="checkbox" data-cod-todos${todos ? ' checked' : ''} aria-label="Seleccionar todos los códigos"></th>`;
      return `<th scope="col" class="${U.TH}${esTodos === 'der' ? ' text-right' : ''}">${h || '<span class="sr-only">Acciones</span>'}</th>`;
    }).join('');
    return `<div class="overflow-x-auto"><table class="w-full text-sm"><caption class="sr-only">Códigos de la ${duenoFrase(est)}</caption><thead><tr>${cab}</tr></thead>
      <tbody>${filas.map(f => filaCodigo(f, est, resumen[f.c.plu])).join('')}</tbody></table></div>`;
  }

  function barra(est) {
    const n = est.seleccion.length;
    const hayVariantes = est.lista.some(c => c.variante);
    const global = hayVariantes ? `<button type="button" class="${U.BTN_SEC}" data-cod="abrir-todo">Expandir todo</button>
        <button type="button" class="${U.BTN_SEC}" data-cod="cerrar-todo">Contraer todo</button>` : '';
    return `<div class="flex items-center gap-2 flex-wrap mb-3">
      <h3 class="font-disp text-sm font-bold text-ink">Códigos de la ${duenoFrase(est)}</h3>
      <div class="ml-auto flex gap-2 flex-wrap">${global}
        <button type="button" class="${U.BTN_SEC}" data-cod="masivo"${n ? '' : ' disabled'}>Aplicar juego de insumos…${n ? ` (${n})` : ''}</button>
        <button type="button" class="${U.BTN_PRIM}" data-cod="nuevo">Agregar código</button>
      </div></div>`;
  }

  // est = { cargando, error, lista, seleccion, expandidos (costeo abierto), abiertos (minoristas con variantes visibles), mensaje, sucio }
  function html(est) {
    const msg = est.mensaje ? `<div class="mb-3">${U.aviso(est.mensaje.tipo, est.mensaje.texto)}</div>` : '';
    const sucio = est.sucio ? `<div class="mb-3">${U.aviso('info', `La ${duenoFrase(est)} tiene cambios sin guardar: los costos de los códigos usan la versión guardada.`)}</div>` : '';
    let cuerpo;
    if (est.cargando && !est.lista.length) cuerpo = '<p class="py-4 text-sm text-gris">Cargando códigos…</p>';
    else if (est.error) cuerpo = `${U.aviso('error', est.error)}<button type="button" class="${U.BTN_SEC} mt-2" data-cod="recargar">Reintentar</button>`;
    else if (!est.lista.length) cuerpo = `<p class="py-4 text-sm text-gris">La ${duenoFrase(est)} todavía no tiene códigos. Agregá el primero con «Agregar código».</p>`;
    else cuerpo = tabla(est);
    return `${msg}${sucio}${barra(est)}${cuerpo}`;
  }

  const htmlSinGuardar = (tipo = 'receta') => U.aviso('info', `Guardá la ${tipo === 'etiquetado' ? 'familia' : tipo} para poder crear sus códigos.`);

  P.codVista = { html, htmlSinGuardar, desglose };
})();
