// Producción v2 · costeo de una receta en el cliente: la misma fórmula que lib/prod2_costeo.js
//   costo/kg = (ingredientes + insumos del lote) ÷ (rinde × (1 − merma/100)) + conceptos del canal $/kg (minorista y mayorista)
// con los costos unitarios que devolvió el último GET /recetas/:id (no consulta SIGA: un PLU nuevo se
// valora al guardar). Usa esc() y fmtMoney() de precios_comun.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const FUENTE = { reventa: 'Reventa', fraccionado: 'Fraccionado', siga: 'SIGA' };
  const CHIP = 'inline-block px-1.5 py-0.5 rounded text-[11px] font-semibold';

  const num = v => {
    const s = String(v ?? '').trim().replace(',', '.');
    const n = Number(s);
    return s !== '' && Number.isFinite(n) ? n : null;
  };
  const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const money = n => (n == null ? '—' : `$ ${fmtMoney(n)}`);

  // GET /recetas/:id → Map plu → { costoUnit, fuente, nombre } (nombre: nombres[plu] o fuentes[plu].nombre; null → "—").
  function costosDeReceta(receta) {
    const lineas = (receta && receta.costeo && receta.costeo.lineas) || [];
    const fuentes = (receta && receta.fuentes) || {};
    const nombres = (receta && receta.nombres) || {}; // plu → nombre|null (null también si SIGA no respondió)
    return new Map(lineas.map(l => {
      const f = fuentes[l.plu] || {};
      return [String(l.plu), { costoUnit: l.costoUnit, fuente: f.fuente || null, nombre: nombres[l.plu] || f.nombre || null }];
    }));
  }

  function linea(item, costos, tipo) {
    const plu = String(item.plu ?? '').trim();
    const c = costos.get(plu);
    const cant = num(item.cantidad);
    const costoUnit = c && c.costoUnit != null ? c.costoUnit : null;
    return {
      tipo, plu, conocido: Boolean(c), costoUnit, fuente: c ? c.fuente : null, nombre: c ? c.nombre : null,
      importe: costoUnit == null || cant == null ? null : r2(cant * costoUnit),
    };
  }

  function calcular(b, costos) {
    const ing = b.ingredientes.map(i => linea(i, costos, 'ing'));
    const ins = b.insumos.map(i => linea(i, costos, 'ins'));
    const todas = [...ing, ...ins];
    const faltantes = todas.filter(l => l.importe == null).map(l => l.plu || 'sin PLU');
    const subtotalLote = r2(todas.reduce((s, l) => s + (l.importe || 0), 0));
    const rinde = num(b.rindeKg);
    const kgNetos = rinde == null ? 0 : rinde * (1 - (num(b.mermaPct) || 0) / 100);
    const sub = P.canal.subtotales(b.costosIndirectos);
    const materiaKg = faltantes.length || !(kgNetos > 0) ? null : subtotalLote / kgNetos;
    const costo = k => (materiaKg == null ? null : r2(materiaKg + sub[k]));
    return {
      ing, ins, subtotalLote, kgNetos, indirectosKg: sub.minorista, indirectosKgMayorista: sub.mayorista,
      materiaKg: materiaKg == null ? null : r2(materiaKg), costoKg: costo('minorista'), costoKgMayorista: costo('mayorista'), faltantes,
    };
  }

  // ── vistas (HTML de las celdas que se repintan al tipear) ──────────────────────────────────────
  function chipFuente(l) {
    if (!l.conocido) return '<span class="text-xs text-gris">Se valúa al guardar</span>';
    const fuente = l.fuente ? `<span class="${CHIP} bg-verde/10 text-verde">${esc(FUENTE[l.fuente] || l.fuente)}</span>` : '';
    const falta = l.costoUnit == null ? `<span class="${CHIP} bg-crit/10 text-crit">Sin costo</span>` : '';
    return `${fuente} ${falta}`.trim();
  }

  const CELDAS = {
    nom: l => (l.nombre ? esc(l.nombre) : '—'),
    cu: l => money(l.costoUnit),
    imp: l => money(l.importe),
    fu: chipFuente,
  };

  function htmlResumen(calc) {
    const falta = calc.faltantes.length
      ? `<span class="block text-xs text-crit max-w-[16rem]">Falta costo de: ${esc(calc.faltantes.join(', '))}</span>` : '';
    return P.canal.htmlResumen(calc.costoKg, calc.costoKgMayorista, falta);
  }

  function htmlDesglose(calc) {
    const fila = (k, v, v2) => `<tr><th scope="row" class="text-left font-normal text-gris py-1 pr-4">${k}</th><td class="text-right tabular-nums pl-4">${v}</td><td class="text-right tabular-nums pl-4">${v2}</td></tr>`;
    return `<table class="text-sm"><caption class="sr-only">Desglose del costo por kg por canal</caption>
      <thead><tr><td></td><th scope="col" class="text-right text-[11px] uppercase text-gris pl-4">Minorista</th><th scope="col" class="text-right text-[11px] uppercase text-gris pl-4">Mayorista</th></tr></thead><tbody>
      ${fila('Ingredientes e insumos por kg neto', money(calc.materiaKg), money(calc.materiaKg))}
      ${fila('+ Conceptos', money(calc.indirectosKg), money(calc.indirectosKgMayorista))}
      <tr><th scope="row" class="text-left font-bold pt-2 pr-4">= Costo por kg</th>
      <td class="text-right font-bold tabular-nums pt-2 pl-4 text-verde">${money(calc.costoKg)}</td>
      <td class="text-right font-bold tabular-nums pt-2 pl-4 text-verde">${money(calc.costoKgMayorista)}</td></tr></tbody></table>
      <p class="text-xs text-gris mt-2">Kg netos por lote (rinde − merma): ${calc.kgNetos > 0 ? fmtMoney(calc.kgNetos) : '—'}. Lote: ${money(calc.subtotalLote)}.</p>`;
  }

  function vista(clave, calc) {
    if (clave === 'resumen') return htmlResumen(calc);
    if (clave === 'desglose') return htmlDesglose(calc);
    const [tipo, campo, i] = clave.split('-');
    const l = calc[tipo] && calc[tipo][Number(i)];
    return l ? CELDAS[campo](l) : '';
  }

  // Repinta todos los [data-calc] de root con el cálculo actual del borrador.
  function pintar(root, borrador, costos) {
    const calc = calcular(borrador, costos);
    root.querySelectorAll('[data-calc]').forEach(el => { el.innerHTML = vista(el.dataset.calc, calc); });
    P.canal.pintar(root, borrador.costosIndirectos, { minorista: calc.costoKg, mayorista: calc.costoKgMayorista });
    return calc;
  }

  P.costeo = { calcular, pintar, costosDeReceta, num, FUENTE };
})();
