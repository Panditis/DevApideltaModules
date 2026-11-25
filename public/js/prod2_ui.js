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
    subtotal: lista => Math.round(((lista || []).reduce((t, i) => t + (numero(i.importe) || 0), 0) + Number.EPSILON) * 100) / 100,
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
      const fila = (it, i) => {
        const n = i + 1;
        const nom = it.concepto.trim() ? `concepto ${esc(it.concepto.trim())}` : `concepto ${n}`;
        const d = `data-cc-campo="${o.campo}" data-i="${i}"`;
        return `<tr>
          <td class="${P.ui.TD}"><input class="${P.ui.INPUT} w-full" ${d} data-cc="concepto" maxlength="${MAX_CONCEPTO}" autocomplete="off" value="${esc(it.concepto)}" aria-label="Concepto ${n}"></td>
          <td class="${P.ui.TD} w-32"><input class="${P.ui.INPUT} w-full text-right tabular-nums" ${d} data-cc="importe" inputmode="decimal" autocomplete="off" value="${esc(it.importe)}" aria-label="Importe en $/kg del concepto ${n}"></td>
          <td class="${P.ui.TD} w-10 text-right"><button type="button" class="${P.ui.BTN_QUITAR}" data-cc-accion="quitar" data-cc-campo="${o.campo}" data-i="${i}" aria-label="Quitar ${nom}">✕</button></td>
        </tr>`;
      };
      const cuerpo = lista.length ? lista.map(fila).join('')
        : '<tr><td colspan="3" class="px-2 py-4 text-sm text-gris">Sin conceptos: agregá el primero</td></tr>';
      return `<section aria-labelledby="${o.id}" class="mt-5 rounded-xl border border-borde p-3">
        <h3 id="${o.id}" class="font-disp text-sm font-bold text-ink">${o.titulo}</h3>
        <p class="text-xs text-gris mb-2">${o.ayuda}</p>
        <table class="w-full text-sm"><caption class="sr-only">${o.titulo}</caption>
          <thead><tr><th scope="col" class="${P.ui.TH}">Concepto</th><th scope="col" class="${P.ui.TH} text-right">$/kg</th><th scope="col" class="${P.ui.TH}"><span class="sr-only">Acciones</span></th></tr></thead>
          <tbody>${cuerpo}</tbody></table>
        <div class="mt-2"><button type="button" class="${P.ui.BTN_SEC}" data-cc-accion="agregar" data-cc-campo="${o.campo}"${lista.length >= MAX_ITEMS ? ' disabled' : ''}>Agregar concepto</button></div>
        <dl class="mt-3 text-sm"><div class="flex justify-between"><dt class="text-gris">Subtotal de conceptos</dt><dd class="tabular-nums" data-cc-sub="${o.campo}"></dd></div></dl></section>`;
    },
    // Repinta los subtotales de root sin tocar los inputs. campos = nombres de listas del borrador.
    pintarSub(root, b, campos) {
      for (const c of campos) {
        const n = root.querySelector(`[data-cc-sub="${c}"]`);
        if (n) n.textContent = `$ ${fmtMoney(conceptos.subtotal(b[c]))} /kg`;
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
})();
