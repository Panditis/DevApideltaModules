// Producción v2 · costos por canal (Minorista / Mayorista), $/kg, con conceptos editables. Un solo componente
// que reutilizan la pestaña Costos de la receta (costosIndirectos) y el apartado de envasado de la familia
// (costosEnvasado). Forma: { minorista: [{ concepto, importe }], mayorista: [...] }.
// Lógica pura e inmutable (normalizar, validar, subtotal, agregar/quitar/copiar, payload) + HTML + eventos.
// Las mismas reglas que el backend: concepto no vacío (máx 60), único por lista sin distinguir mayúsculas,
// importe >= 0 (acepta coma; vacío = 0), máx 30 ítems por lista. Usa esc() y fmtMoney() de precios_comun.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const U = P.ui;
  const CANALES = [['minorista', 'Minorista'], ['mayorista', 'Mayorista']];
  const OTRO = { minorista: 'mayorista', mayorista: 'minorista' };
  const NOMBRE = { minorista: 'Minorista', mayorista: 'Mayorista' };
  const AYUDA = {
    minorista: 'Lo usan los códigos minoristas.',
    mayorista: 'Lo usan los códigos mayoristas y las variantes.',
  };
  const MAX_ITEMS = 30;
  const MAX_CONCEPTO = 60;

  const s = v => (v == null ? '' : String(v));
  const num = v => P.costeo.num(v);
  const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const money = n => (n == null ? '—' : `$ ${fmtMoney(n)}`);
  const vacio = v => s(v).trim() === '';
  const clave = c => s(c).trim().toLowerCase();

  // ── modelo ─────────────────────────────────────────────────────────────────────────────────────
  const ITEM_NUEVO = () => ({ concepto: '', importe: '' });
  const listaDe = (costos, canal) => (costos && Array.isArray(costos[canal]) ? costos[canal] : []);

  // Entidad del backend (o nada) → lista por canal con todo en strings. Una forma desconocida da listas vacías.
  function aBorrador(costos) {
    return Object.fromEntries(CANALES.map(([k]) => [k, listaDe(costos, k).map(i => ({ concepto: s(i.concepto), importe: s(i.importe) }))]));
  }

  // Suma de una lista en $/kg (importes inválidos cuentan 0), redondeada a 2 decimales.
  const subtotal = lista => r2((lista || []).reduce((t, i) => t + (num(i.importe) || 0), 0));
  const subtotales = costos => Object.fromEntries(CANALES.map(([k]) => [k, subtotal(listaDe(costos, k))]));

  const agregar = (costos, canal) => {
    const lista = listaDe(costos, canal);
    return lista.length >= MAX_ITEMS ? costos : { ...costos, [canal]: [...lista, ITEM_NUEVO()] };
  };
  const quitar = (costos, canal, i) => ({ ...costos, [canal]: listaDe(costos, canal).filter((_, n) => n !== i) });
  const cambiar = (costos, canal, i, campo, valor) => ({
    ...costos, [canal]: listaDe(costos, canal).map((it, n) => (n === i ? { ...it, [campo]: valor } : it)),
  });
  // Duplica la lista de `desde` en el otro canal (reemplaza la que hubiera).
  const copiar = (costos, desde) => ({ ...costos, [OTRO[desde]]: listaDe(costos, desde).map(i => ({ ...i })) });

  // Errores de cliente de las dos listas. `titulo` va de prefijo ("Costos indirectos", "Envasado").
  function validar(costos, titulo) {
    const errores = [];
    for (const [k, nombre] of CANALES) {
      const lista = listaDe(costos, k);
      const donde = `${titulo} · ${nombre}`;
      if (lista.length > MAX_ITEMS) errores.push(`${donde}: máximo ${MAX_ITEMS} conceptos.`);
      const vistos = new Set();
      lista.forEach((it, n) => {
        const c = s(it.concepto).trim();
        if (!c) errores.push(`${donde}: el concepto ${n + 1} no tiene nombre.`);
        else if (c.length > MAX_CONCEPTO) errores.push(`${donde}: «${c}» supera los ${MAX_CONCEPTO} caracteres.`);
        else if (vistos.has(clave(c))) errores.push(`${donde}: el concepto «${c}» está repetido.`);
        vistos.add(clave(c));
        if (!vacio(it.importe) && !(num(it.importe) != null && num(it.importe) >= 0)) {
          errores.push(`${donde} · ${c || n + 1}: el importe debe ser un número mayor o igual a 0.`);
        }
      });
    }
    return errores;
  }

  // Borrador → forma que espera el backend (importe vacío = 0). Siempre la forma nueva.
  const aPayload = costos => Object.fromEntries(CANALES.map(([k]) => [k,
    listaDe(costos, k).map(i => ({ concepto: s(i.concepto).trim(), importe: vacio(i.importe) ? 0 : num(i.importe) })),
  ]));

  // Costo/kg de un canal: materia prima por kg + conceptos. null si falta la materia prima.
  const costoCanal = (materiaKg, lista) => (materiaKg == null ? null : r2(materiaKg + subtotal(lista)));

  // ── HTML ───────────────────────────────────────────────────────────────────────────────────────
  function filaHtml(canal, it, i) {
    const n = i + 1;
    const nom = NOMBRE[canal].toLowerCase();
    const quitarTxt = vacio(it.concepto) ? `concepto ${n}` : `concepto ${esc(it.concepto.trim())}`;
    return `<tr>
      <td class="${U.TD}"><input class="${U.INPUT} w-full" data-cc="${canal}" data-i="${i}" data-k="concepto" maxlength="${MAX_CONCEPTO}" autocomplete="off" value="${esc(it.concepto)}" aria-label="Concepto ${n} (${nom})"></td>
      <td class="${U.TD} w-32"><input class="${U.INPUT} w-full text-right tabular-nums" data-cc="${canal}" data-i="${i}" data-k="importe" inputmode="decimal" autocomplete="off" value="${esc(it.importe)}" aria-label="Importe en $/kg del concepto ${n} (${nom})"></td>
      <td class="${U.TD} w-10 text-right"><button type="button" class="${U.BTN_QUITAR}" data-cc-accion="quitar" data-canal="${canal}" data-i="${i}" aria-label="Quitar ${quitarTxt} (${nom})">✕</button></td>
    </tr>`;
  }

  function bloqueHtml(id, costos, [canal, nombre]) {
    const lista = listaDe(costos, canal);
    const cuerpo = lista.length ? lista.map((it, i) => filaHtml(canal, it, i)).join('')
      : '<tr><td colspan="3" class="px-2 py-4 text-sm text-gris">Sin conceptos: agregá el primero</td></tr>';
    const lleno = lista.length >= MAX_ITEMS ? ' disabled' : '';
    const otro = NOMBRE[OTRO[canal]].toLowerCase();
    return `<section aria-labelledby="${id}-t-${canal}" class="rounded-xl border border-borde p-3">
      <h4 id="${id}-t-${canal}" class="font-disp text-sm font-bold text-ink">${nombre}</h4>
      <p class="text-xs text-gris mb-2">${AYUDA[canal]}</p>
      <table class="w-full text-sm"><caption class="sr-only">Conceptos de costo ${nombre.toLowerCase()} en $ por kg</caption>
        <thead><tr><th scope="col" class="${U.TH}">Concepto</th><th scope="col" class="${U.TH} text-right">$/kg</th><th scope="col" class="${U.TH}"><span class="sr-only">Acciones</span></th></tr></thead>
        <tbody>${cuerpo}</tbody></table>
      <div class="flex flex-wrap gap-2 mt-2">
        <button type="button" class="${U.BTN_SEC}" data-cc-accion="agregar" data-canal="${canal}"${lleno}>Agregar concepto</button>
        <button type="button" class="${U.BTN_SEC}" data-cc-accion="copiar" data-canal="${canal}">Copiar a ${otro}</button>
      </div>
      <dl class="mt-3 text-sm">
        <div class="flex justify-between"><dt class="text-gris">Subtotal de conceptos</dt><dd class="tabular-nums" data-cc-sub="${canal}"></dd></div>
        <div class="flex justify-between items-baseline pt-1"><dt class="font-bold text-ink">Costo por kg ${nombre.toLowerCase()}</dt><dd class="text-lg font-bold tabular-nums text-verde" data-cc-total="${canal}"></dd></div>
      </dl></section>`;
  }

  // costos = borrador de costos; o.id = prefijo de ids; o.titulo / o.ayuda = encabezado del apartado.
  function html(costos, o) {
    return `<section aria-labelledby="${o.id}-t" class="mt-5">
      <h3 id="${o.id}-t" class="font-disp text-sm font-bold text-ink">${o.titulo}</h3>
      <p class="text-xs text-gris mb-2">${o.ayuda} Los códigos mayoristas y las variantes usan el canal Mayorista; los minoristas, el Minorista.</p>
      <div class="grid grid-cols-[repeat(auto-fit,minmax(20rem,1fr))] gap-4">${CANALES.map(c => bloqueHtml(o.id, costos, c)).join('')}</div></section>`;
  }

  // Resumen de cabecera con los dos costos/kg.
  function htmlResumen(minorista, mayorista, falta = '') {
    const celda = (txt, v) => `<span class="block text-[11px] uppercase tracking-wide text-gris">${txt}</span>
      <b class="block text-xl font-bold tabular-nums ${v == null ? 'text-gris' : 'text-verde'}">${money(v)} <span class="text-xs font-normal text-gris">/kg</span></b>`;
    return `<div class="flex gap-4 justify-end"><div>${celda('Minorista', minorista)}</div><div>${celda('Mayorista', mayorista)}</div></div>${falta}`;
  }

  // Repinta subtotales y costo/kg de cada canal sin tocar los inputs. totales = { minorista, mayorista } (null = sin costo).
  function pintar(root, costos, totales) {
    const sub = subtotales(costos);
    for (const [k] of CANALES) {
      const a = root.querySelector(`[data-cc-sub="${k}"]`);
      const b = root.querySelector(`[data-cc-total="${k}"]`);
      if (a) a.textContent = `${money(sub[k])} /kg`;
      if (b) b.textContent = totales[k] == null ? '—' : `${money(totales[k])} /kg`;
    }
  }

  // ── eventos ────────────────────────────────────────────────────────────────────────────────────
  // acc = { editar(fn), estructura(fn, foco) }: fn recibe y devuelve el borrador de costos (el host lo mete en su borrador).
  function enlazar(root, acc) {
    root.addEventListener('input', ev => {
      const d = ev.target.dataset;
      if (ev.target.matches('[data-cc]')) acc.editar(c => cambiar(c, d.cc, Number(d.i), d.k, ev.target.value));
    });
    root.addEventListener('click', async ev => {
      const el = ev.target.closest('[data-cc-accion]');
      if (!el) return;
      const { ccAccion: accion, canal, i } = el.dataset;
      const boton = a => `[data-cc-accion="${a}"][data-canal="${canal}"]`;
      if (accion === 'agregar') {
        const n = root.querySelectorAll(`input[data-cc="${canal}"][data-k="concepto"]`).length;
        acc.estructura(c => agregar(c, canal), `[data-cc="${canal}"][data-i="${n}"][data-k="concepto"]`);
      } else if (accion === 'quitar') {
        acc.estructura(c => quitar(c, canal, Number(i)), boton('agregar'));
      } else if (accion === 'copiar') {
        const dest = OTRO[canal];
        const hay = root.querySelectorAll(`input[data-cc="${dest}"][data-k="concepto"]`).length > 0;
        if (hay && !(await confirmar(`¿Reemplazar los conceptos del canal ${NOMBRE[dest]} con los del ${NOMBRE[canal]}?`, { textoOk: 'Reemplazar' }))) return;
        acc.estructura(c => copiar(c, canal), boton('copiar'));
      }
    });
  }

  P.canal = {
    CANALES, MAX_ITEMS, MAX_CONCEPTO, aBorrador, subtotal, subtotales, agregar, quitar, cambiar, copiar,
    validar, aPayload, costoCanal, html, htmlResumen, pintar, enlazar,
  };
})();
