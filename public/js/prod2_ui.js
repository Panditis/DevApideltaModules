// Producción v2 · constantes de estilo (clases Tailwind del theme) y helpers de presentación compartidos.
// Script clásico: cuelga todo de window.Prod2. Usa esc() de precios_comun.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const FOCO = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-verde';
  const AVISO = {
    ok: 'bg-ok/10 text-ok', error: 'bg-crit/10 text-crit', warn: 'bg-warn/10 text-warn', info: 'bg-verde/10 text-ink',
  };

  P.ui = {
    BTN_PRIM: `px-3 py-1.5 rounded-lg bg-verde text-white text-sm font-semibold hover:bg-verdeHover disabled:opacity-50 disabled:cursor-not-allowed ${FOCO}`,
    BTN_SEC: `px-3 py-1.5 rounded-lg border border-borde bg-white text-sm hover:bg-bg disabled:opacity-50 disabled:cursor-not-allowed ${FOCO}`,
    BTN_PELIGRO: `px-3 py-1.5 rounded-lg border border-crit/40 bg-white text-crit text-sm hover:bg-crit/10 disabled:opacity-50 ${FOCO}`,
    BTN_QUITAR: `w-8 h-8 rounded-lg text-gris hover:text-crit hover:bg-crit/10 ${FOCO}`,
    INPUT: 'px-2 py-1 rounded-lg border border-borde bg-white text-sm focus:outline-none focus:border-verde focus:ring-2 focus:ring-verde/20',
    CHIP: 'inline-block px-1.5 py-0.5 rounded text-[11px] font-semibold',
    TH: 'text-left text-[11px] font-bold uppercase tracking-wide text-gris px-2 py-2 border-b border-borde',
    TD: 'px-2 py-1.5 border-t border-borde/50 align-middle',

    // Bloque de aviso. Los errores van con role=alert; el resto, status.
    aviso(tipo, texto) {
      const rol = tipo === 'error' ? 'alert' : 'status';
      return `<div role="${rol}" class="px-3 py-2 rounded-lg text-sm ${AVISO[tipo] || AVISO.info}">${esc(texto)}</div>`;
    },
    // Cantidad es-AR sin ceros de más: 0.5 → "0,5", 12 → "12".
    cant: n => new Intl.NumberFormat('es-AR', { maximumFractionDigits: 3 }).format(n),
    // Resumen de cabecera con el costo/kg (usa fmtMoney de precios_comun.js).
    htmlResumen(costoKg, falta = '') {
      const money = n => (n == null ? '—' : `$ ${fmtMoney(n)}`);
      const celda = (txt, v) => `<span class="block text-[11px] uppercase tracking-wide text-gris">${txt}</span>
        <b class="block text-xl font-bold tabular-nums ${v == null ? 'text-gris' : 'text-verde'}">${money(v)} <span class="text-xs font-normal text-gris">/kg</span></b>`;
      return `<div class="flex justify-end"><div>${celda('Costo por kg', costoKg)}</div></div>${falta}`;
    },
    fecha(iso) {
      const d = new Date(iso);
      return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-AR');
    },
  };

  // ── lista de conceptos de costo ($/kg), compartida por receta (costosIndirectos) y familia (costosEnvasado) ──
  // Una lista de { concepto, importe } colgada del borrador en el campo que se indique. Reglas del backend:
  // concepto no vacío (máx 60), único sin distinguir mayúsculas, importe >= 0 (vacío = 0), máx 30 ítems.
  const MAX_ITEMS = 30;
  const MAX_CONCEPTO = 60;
  const sv = v => (v == null ? '' : String(v));
  const numero = v => P.costeo.num(v);
  const okImporte = v => sv(v).trim() === '' || (numero(v) != null && numero(v) >= 0);

  const conceptos = {
    // Entidad del backend → lista de strings. Acepta la forma vieja { minorista, mayorista } (usa minorista).
    aLista(v) {
      const l = Array.isArray(v) ? v : (v && Array.isArray(v.minorista) ? v.minorista : []);
      return l.map(i => ({ concepto: sv(i.concepto), importe: sv(i.importe) }));
    },
    aPayload: lista => lista.map(i => ({ concepto: i.concepto.trim(), importe: sv(i.importe).trim() === '' ? 0 : numero(i.importe) })),
    subtotal: lista => Math.round((lista || []).reduce((t, i) => t + (numero(i.importe) || 0), 0) * 100) / 100,
    validar(lista, titulo) {
      const errores = [];
      const vistos = new Set();
      if (lista.length > MAX_ITEMS) errores.push(`${titulo}: máximo ${MAX_ITEMS} conceptos.`);
      lista.forEach((it, n) => {
        const c = it.concepto.trim();
        if (!c) errores.push(`${titulo}: el concepto ${n + 1} no tiene nombre.`);
        else if (c.length > MAX_CONCEPTO) errores.push(`${titulo}: «${c}» supera los ${MAX_CONCEPTO} caracteres.`);
        else if (vistos.has(c.toLowerCase())) errores.push(`${titulo}: el concepto «${c}» está repetido.`);
        vistos.add(c.toLowerCase());
        if (!okImporte(it.importe)) errores.push(`${titulo} · ${c || n + 1}: el importe debe ser un número mayor o igual a 0.`);
      });
      return errores;
    },
    // Borrador → borrador nuevo con la lista `campo` cambiada.
    agregar: (b, campo) => (b[campo].length >= MAX_ITEMS ? b : { ...b, [campo]: [...b[campo], { concepto: '', importe: '' }] }),
    quitar: (b, campo, i) => ({ ...b, [campo]: b[campo].filter((_, n) => n !== i) }),
    cambiar: (b, campo, i, k, valor) => ({ ...b, [campo]: b[campo].map((it, n) => (n === i ? { ...it, [k]: valor } : it)) }),

    // o = { campo, id, titulo, ayuda }
    html(b, o) {
      const lista = b[o.campo];
      const u = o.unidad || 'kg';
      const fila = (it, i) => {
        const n = i + 1;
        const nom = it.concepto.trim() ? `concepto ${esc(it.concepto.trim())}` : `concepto ${n}`;
        const d = `data-cc-campo="${o.campo}" data-i="${i}"`;
        return `<tr>
          <td class="${P.ui.TD}"><input class="${P.ui.INPUT} w-full" ${d} data-cc="concepto" maxlength="${MAX_CONCEPTO}" autocomplete="off" value="${esc(it.concepto)}" aria-label="Concepto ${n}"></td>
          <td class="${P.ui.TD} w-32"><input class="${P.ui.INPUT} w-full text-right tabular-nums" ${d} data-cc="importe" inputmode="decimal" autocomplete="off" value="${esc(it.importe)}" aria-label="Importe en $/${u} del concepto ${n}"></td>
          <td class="${P.ui.TD} w-10 text-right"><button type="button" class="${P.ui.BTN_QUITAR}" data-cc-accion="quitar" data-cc-campo="${o.campo}" data-i="${i}" aria-label="Quitar ${nom}">✕</button></td>
        </tr>`;
      };
      const cuerpo = lista.length ? lista.map(fila).join('')
        : '<tr><td colspan="3" class="px-2 py-4 text-sm text-gris">Sin conceptos: agregá el primero</td></tr>';
      return `<section aria-labelledby="${o.id}" class="mt-5 rounded-xl border border-borde p-3">
        <h3 id="${o.id}" class="font-disp text-sm font-bold text-ink">${o.titulo}</h3>
        <p class="text-xs text-gris mb-2">${o.ayuda}</p>
        <table class="w-full text-sm"><caption class="sr-only">${o.titulo}</caption>
          <thead><tr><th scope="col" class="${P.ui.TH}">Concepto</th><th scope="col" class="${P.ui.TH} text-right">$/${u}</th><th scope="col" class="${P.ui.TH}"><span class="sr-only">Acciones</span></th></tr></thead>
          <tbody>${cuerpo}</tbody></table>
        <div class="mt-2"><button type="button" class="${P.ui.BTN_SEC}" data-cc-accion="agregar" data-cc-campo="${o.campo}"${lista.length >= MAX_ITEMS ? ' disabled' : ''}>Agregar concepto</button></div>
        <dl class="mt-3 text-sm"><div class="flex justify-between"><dt class="text-gris">Subtotal de conceptos</dt><dd class="tabular-nums" data-cc-sub="${o.campo}"></dd></div></dl></section>`;
    },
    // Repinta los subtotales de root sin tocar los inputs. campos = nombres de listas del borrador.
    pintarSub(root, b, campos, unidad = 'kg') {
      for (const c of campos) {
        const n = root.querySelector(`[data-cc-sub="${c}"]`);
        if (n) n.textContent = `$ ${fmtMoney(conceptos.subtotal(b[c]))} /${unidad}`;
      }
    },
    // acc = { editar(fn), estructura(fn, foco) }; fn recibe y devuelve el borrador entero.
    enlazar(root, acc) {
      root.addEventListener('input', ev => {
        const d = ev.target.dataset;
        if (d.cc) acc.editar(b => conceptos.cambiar(b, d.ccCampo, Number(d.i), d.cc, ev.target.value));
      });
      root.addEventListener('click', ev => {
        const el = ev.target.closest('[data-cc-accion]');
        if (!el) return;
        const { ccAccion, ccCampo, i } = el.dataset;
        const boton = `[data-cc-accion="agregar"][data-cc-campo="${ccCampo}"]`;
        if (ccAccion === 'agregar') {
          const n = root.querySelectorAll(`input[data-cc="concepto"][data-cc-campo="${ccCampo}"]`).length;
          acc.estructura(b => conceptos.agregar(b, ccCampo), `[data-cc="concepto"][data-cc-campo="${ccCampo}"][data-i="${n}"]`);
        } else acc.estructura(b => conceptos.quitar(b, ccCampo, Number(i)), boton);
      });
    },
  };
  P.ui.conceptos = conceptos;

  // ── mano de obra y máquinas (spec prod2_mo_maquinas) ──
  // Borrador: manoObraHoras (string) y tiemposMaquina [{ maquinaId, horas }] (strings). Horas por lote en la receta, cada 100 kg en la familia.
  // El catálogo (máquinas con costoHora y consumo + MO $/h y energía $/kWh) sale del GET liviano de Fraccionado; la fórmula es la de
  // costoTiempos de lib/prod2_costeo.js (mismo redondeo): MO = h × $/h; máquina = h × kWh/h × $/kWh + h × $/h de la máquina.
  const KG_FAMILIA = 100;
  const MAX_MAQUINAS = 30;
  const BASE_CFG = '/api/precios/config/esquema/fraccionado';
  const cat = { maquinas: [], compartidos: {}, ok: false };
  // Sin permiso de Configuración: último costeo guardado (del GET de la receta/familia) y la firma de horas/máquinas con que se guardó.
  let guardado = null;
  const firmaT = b => `${horasDe(b.manoObraHoras)}|${(b.tiemposMaquina || []).filter(m => horasDe(m.horas)).map(m => `${m.maquinaId}:${horasDe(m.horas)}`).sort().join(',')}`;
  const horasDe = v => { const n = numero(v); return n != null && n > 0 ? n : 0; };
  const r2 = n => Math.round(n * 100) / 100; // igual que redondear2 del back (sin EPSILON)
  const dinero = n => (n == null ? '—' : `$ ${fmtMoney(n)}`);
  const nombreMaq = id => (cat.maquinas.find(m => m.id === id) || {}).nombre || id;
  const AVISOS_T = {
    costoHora: 'Falta el costo por hora de mano de obra en Costos compartidos (Configuración): no suma mano de obra.',
    valorEnergia: 'Falta el valor del kWh en Costos compartidos (Configuración): las máquinas con consumo se calcularon sin energía.',
    recalculaAlGuardar: 'Cambiaste horas o máquinas: el costo de mano de obra y máquinas se recalcula al guardar (se muestran los valores guardados).',
  };
  const avisoT = a => {
    if (a.startsWith('sinConsumo:')) return `La máquina ${nombreMaq(a.slice(11))} no tiene consumo cargado: solo suma su costo por hora.`;
    if (a.startsWith('maquinaInexistente:')) return `La máquina ${a.slice(19)} ya no existe en Fraccionado: no suma costo.`;
    return AVISOS_T[a] || a;
  };

  const tiempos = {
    KG_FAMILIA,
    avisoT,
    // Siempre resuelve (nunca tira): si falla, cat.ok = false y el costo con horas queda sin calcular.
    async cargar() {
      try {
        const res = await fetch(BASE_CFG);
        const d = await res.json().catch(() => null);
        if (!res.ok || !d) throw new Error('catálogo');
        cat.maquinas = (d.maquinas || []).map(m => ({ id: m.id, nombre: m.nombre, costoHora: m.costoHora, consumoKwhHora: m.consumoKwhHora }));
        cat.compartidos = d.compartidos || {};
        cat.ok = true;
      } catch (_e) { cat.ok = false; }
      return cat;
    },
    // Entidad del backend → campos del borrador.
    aBorrador(d) {
      // catalogoEquipos [{id, nombre}] (sin costos) alcanza para el selector si cargar() no pudo leer la config.
      if (!cat.ok && Array.isArray(d.catalogoEquipos)) cat.maquinas = d.catalogoEquipos.map(m => ({ id: m.id, nombre: m.nombre }));
      const b = {
        manoObraHoras: sv(d.manoObraHoras),
        tiemposMaquina: (Array.isArray(d.tiemposMaquina) ? d.tiemposMaquina : []).map(m => ({ maquinaId: sv(m.maquinaId), horas: sv(m.horas) })),
      };
      guardado = d.costeo ? { costeo: d.costeo, firma: firmaT(b) } : null;
      return b;
    },
    aPayload: b => ({
      manoObraHoras: sv(b.manoObraHoras).trim() === '' ? null : numero(b.manoObraHoras),
      tiemposMaquina: (b.tiemposMaquina || []).map(m => ({ maquinaId: m.maquinaId, horas: sv(m.horas).trim() === '' ? 0 : numero(m.horas) })),
    }),
    validar(bor) {
      const b = { ...bor, tiemposMaquina: bor.tiemposMaquina || [] };
      const errores = [];
      const ok = v => sv(v).trim() === '' || (numero(v) != null && numero(v) >= 0);
      if (!ok(b.manoObraHoras)) errores.push('Mano de obra: las horas deben ser un número mayor o igual a 0.');
      if (b.tiemposMaquina.length > MAX_MAQUINAS) errores.push(`Máquinas: máximo ${MAX_MAQUINAS}.`);
      const vistas = new Set();
      b.tiemposMaquina.forEach((m, n) => {
        if (!m.maquinaId) errores.push(`Máquina ${n + 1}: elegí la máquina.`);
        else if (vistas.has(m.maquinaId)) errores.push(`Máquinas: ${nombreMaq(m.maquinaId)} está repetida.`);
        vistas.add(m.maquinaId);
        if (!ok(m.horas)) errores.push(`Máquina ${n + 1}: las horas deben ser un número mayor o igual a 0.`);
      });
      return errores;
    },
    // kg = kg netos del lote (receta) o KG_FAMILIA. → { manoObra, tiemposMaquina, manoObraKg, maquinasKg, crudoKg, avisos }; crudoKg sin redondear.
    calcular(bor, kg) {
      const b = { ...bor, tiemposMaquina: bor.tiemposMaquina || [] };
      const porKg = v => (kg > 0 ? v / kg : 0);
      const avisos = [];
      const h = horasDe(b.manoObraHoras);
      const usadas = b.tiemposMaquina.filter(m => horasDe(m.horas));
      if (!cat.ok) { // sin costos: valores del último GET; si cambiaron horas o máquinas, se avisa que se recalcula al guardar
        const c = (guardado && guardado.costeo) || {};
        const moKg = c.manoObraKg || 0;
        const maqKg = c.maquinasKg || 0;
        const cambio = firmaT(b) !== (guardado ? guardado.firma : firmaT({}));
        return { manoObra: null, tiemposMaquina: [], manoObraKg: moKg, maquinasKg: maqKg, avisos: cambio ? ['recalculaAlGuardar'] : [], crudoKg: moKg + maqKg, sinCatalogo: false };
      }
      const costoHora = cat.compartidos.costoHora ?? null;
      const valorKwh = cat.compartidos.valorEnergiaKwh ?? null;
      if (h && cat.ok && costoHora == null) avisos.push('costoHora');
      const moCrudo = h * (costoHora ?? 0);
      const manoObra = h ? { horas: h, costoHora, importe: r2(moCrudo), importeKg: r2(porKg(moCrudo)) } : null;
      const crudas = !cat.ok ? [] : usadas.map(({ maquinaId, horas }) => {
        const m = cat.maquinas.find(x => x.id === maquinaId);
        const hs = horasDe(horas);
        if (!m) { avisos.push(`maquinaInexistente:${maquinaId}`); return { maquinaId, nombre: maquinaId, horas: hs, energia: 0, maquina: 0, crudo: 0 }; }
        const consumo = Number.isFinite(m.consumoKwhHora) && m.consumoKwhHora > 0 ? m.consumoKwhHora : null;
        if (consumo == null) avisos.push(`sinConsumo:${maquinaId}`);
        else if (valorKwh == null) avisos.push('valorEnergia');
        const energia = consumo == null ? 0 : hs * consumo * (valorKwh ?? 0);
        const maquina = hs * (Number.isFinite(m.costoHora) ? m.costoHora : 0);
        return { maquinaId, nombre: m.nombre, horas: hs, energia: r2(energia), maquina: r2(maquina), crudo: energia + maquina };
      });
      const maqCrudo = crudas.reduce((t, m) => t + m.crudo, 0);
      const tiemposMaquina = crudas.map(({ crudo, ...m }) => ({ ...m, importe: r2(crudo), importeKg: r2(porKg(crudo)) }));
      return { manoObra, tiemposMaquina, manoObraKg: r2(porKg(moCrudo)), maquinasKg: r2(porKg(maqCrudo)), avisos: [...new Set(avisos)], crudoKg: porKg(moCrudo + maqCrudo), sinCatalogo: false };
    },

    // Sección del editor. o = { id, base: prefijo de ids, lote: 'por lote' | 'cada 100 kg' }
    html(bor, o) {
      const b = { ...bor, tiemposMaquina: bor.tiemposMaquina || [] };
      const usados = new Set(b.tiemposMaquina.map(m => m.maquinaId));
      const opcion = (v, t, sel) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(t)}</option>`;
      const select = (m, i) => {
        const libres = cat.maquinas.filter(x => x.id === m.maquinaId || !usados.has(x.id));
        const huerfana = m.maquinaId && !cat.maquinas.some(x => x.id === m.maquinaId) ? [opcion(m.maquinaId, `${m.maquinaId} (no existe)`, m.maquinaId)] : [];
        return `<select class="${P.ui.INPUT} w-full" data-t-maq="maquinaId" data-i="${i}" aria-label="Máquina ${i + 1}">${opcion('', 'Elegí una máquina…', m.maquinaId)}${libres.map(x => opcion(x.id, x.nombre || x.id, m.maquinaId)).join('')}${huerfana.join('')}</select>`;
      };
      const fila = (m, i) => `<tr>
        <td class="${P.ui.TD}">${select(m, i)}</td>
        <td class="${P.ui.TD} w-32"><input class="${P.ui.INPUT} w-full text-right tabular-nums" data-t-maq="horas" data-i="${i}" type="number" min="0" step="any" inputmode="decimal" autocomplete="off" value="${esc(m.horas)}" aria-label="Horas de la máquina ${i + 1} (${o.lote})"></td>
        <td class="${P.ui.TD} w-10 text-right"><button type="button" class="${P.ui.BTN_QUITAR}" data-t-accion="quitar" data-i="${i}" aria-label="Quitar máquina ${i + 1}">✕</button></td></tr>`;
      const cuerpo = b.tiemposMaquina.length ? b.tiemposMaquina.map(fila).join('') : '<tr><td colspan="3" class="px-2 py-4 text-sm text-gris">Sin máquinas: agregá la primera</td></tr>';
      const sinLista = !cat.maquinas.length ? (!cat.ok ? '<p class="text-xs text-warn mt-2" role="status">No se pudo leer la lista de máquinas de Fraccionado.</p>' : '<p class="text-xs text-gris mt-2">No hay máquinas cargadas: se crean en Configuración › Costeo Fraccionado.</p>') : '';
      const sinMas = b.tiemposMaquina.length >= MAX_MAQUINAS || cat.maquinas.every(x => usados.has(x.id));
      return `<section aria-labelledby="${o.id}" class="mt-5 rounded-xl border border-borde p-3">
        <h3 id="${o.id}" class="font-disp text-sm font-bold text-ink">Mano de obra y máquinas</h3>
        <p class="text-xs text-gris mb-2">Horas ${o.lote}. La mano de obra usa el costo hora y la energía el valor del kWh de Costos compartidos (Configuración); cada máquina suma su costo por hora y su consumo.</p>
        <div class="max-w-[16rem]"><label for="${o.base}-mo" class="block text-xs font-semibold text-gris mb-1">Mano de obra (horas ${o.lote})</label>
          <input id="${o.base}-mo" class="${P.ui.INPUT} w-full text-right tabular-nums" data-t="manoObraHoras" type="number" min="0" step="any" inputmode="decimal" autocomplete="off" value="${esc(b.manoObraHoras)}"></div>
        <table class="w-full text-sm mt-3"><caption class="sr-only">Máquinas (horas ${o.lote})</caption>
          <thead><tr><th scope="col" class="${P.ui.TH}">Máquina</th><th scope="col" class="${P.ui.TH} text-right">Horas ${o.lote}</th><th scope="col" class="${P.ui.TH}"><span class="sr-only">Acciones</span></th></tr></thead>
          <tbody>${cuerpo}</tbody></table>
        <div class="mt-2"><button type="button" class="${P.ui.BTN_SEC}" data-t-accion="agregar"${sinMas ? ' disabled' : ''}>Agregar máquina</button></div>${sinLista}</section>`;
    },
    // acc = { editar(fn), estructura(fn, foco) }
    enlazar(root, acc) {
      const cambiarMaq = (b, i, k, v) => ({ ...b, tiemposMaquina: b.tiemposMaquina.map((m, n) => (n === i ? { ...m, [k]: v } : m)) });
      root.addEventListener('input', ev => {
        const d = ev.target.dataset;
        if (d.t === 'manoObraHoras') acc.editar(b => ({ ...b, manoObraHoras: ev.target.value }));
        else if (d.tMaq === 'horas') acc.editar(b => cambiarMaq(b, Number(d.i), 'horas', ev.target.value));
        else if (d.tMaq === 'maquinaId') { // repinta: las otras filas dejan de ofrecer la ya elegida
          acc.estructura(b => cambiarMaq(b, Number(d.i), 'maquinaId', ev.target.value), `[data-t-maq="maquinaId"][data-i="${d.i}"]`);
        }
      });
      root.addEventListener('click', ev => {
        const el = ev.target.closest('[data-t-accion]');
        if (!el) return;
        if (el.dataset.tAccion === 'agregar') {
          const n = root.querySelectorAll('select[data-t-maq="maquinaId"]').length;
          acc.estructura(b => (b.tiemposMaquina.length >= MAX_MAQUINAS ? b : { ...b, tiemposMaquina: [...b.tiemposMaquina, { maquinaId: '', horas: '' }] }), `[data-t-maq="maquinaId"][data-i="${n}"]`);
        } else acc.estructura(b => ({ ...b, tiemposMaquina: b.tiemposMaquina.filter((_, n) => n !== Number(el.dataset.i)) }), '[data-t-accion="agregar"]');
      });
    },

    // Filas del desglose: "Mano de obra" y "Máquinas" siempre, con el detalle por máquina. fila(k, v) viene del desglose que las usa.
    filasDesglose(T, fila) {
      const det = T.tiemposMaquina.map(m => `<tr><th scope="row" class="text-left font-normal text-xs text-gris py-0.5 pr-4 pl-4">${esc(m.nombre || m.maquinaId)} · ${esc(P.ui.cant(m.horas))} h · energía ${dinero(m.energia)} + máquina ${dinero(m.maquina)}</th><td class="text-right text-xs tabular-nums text-gris pl-4">${dinero(m.importeKg)} /kg</td></tr>`).join('');
      const mo = T.manoObra ? ` (${esc(P.ui.cant(T.manoObra.horas))} h)` : '';
      return `${fila(`+ Mano de obra${mo}`, `${dinero(T.manoObraKg)} /kg`)}${fila('+ Máquinas', `${dinero(T.maquinasKg)} /kg`)}${det}`;
    },
    htmlAvisos: avisos => (avisos.length ? `<ul class="mt-2 text-xs text-warn" role="status">${avisos.map(a => `<li>${esc(avisoT(a))}</li>`).join('')}</ul>` : ''),
  };
  P.ui.tiempos = tiempos;
})();
