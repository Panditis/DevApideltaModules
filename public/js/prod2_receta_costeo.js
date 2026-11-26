// Producción v2 · costeo de una receta en el cliente: la misma fórmula que lib/prod2_costeo.js
//   costo/kg = (ingredientes + insumos del lote + MO y máquinas del lote) ÷ (rinde × (1 − merma/100)) + indirectos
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
  const r2 = n => Math.round(n * 100) / 100;
  // Fila de subreceta: { recetaId, cantidad, unidad:'kg' } (sin plu). Su costo viene de la línea rol:'receta' del GET.
  const esSub = i => i != null && 'recetaId' in i;
  const claveSub = id => `receta:${id}`;
  const money = n => (n == null ? '—' : `$ ${fmtMoney(n)}`);

  // GET /recetas/:id → Map plu → { costoUnit, fuente, nombre } (nombre: nombres[plu] o fuentes[plu].nombre; null → "—").
  function costosDeReceta(receta) {
    const lineas = (receta && receta.costeo && receta.costeo.lineas) || [];
    const fuentes = (receta && receta.fuentes) || {};
    const nombres = (receta && receta.nombres) || {}; // plu → nombre|null (null también si SIGA no respondió)
    return new Map(lineas.map(l => {
      if (l.rol === 'receta') return [claveSub(l.recetaId), { costoUnit: l.costoUnit, fuente: null, nombre: l.nombre || null }];
      const f = fuentes[l.plu] || {};
      return [String(l.plu), { costoUnit: l.costoUnit, fuente: f.fuente || null, nombre: nombres[l.plu] || f.nombre || null }];
    }));
  }

  function linea(item, costos, tipo) {
    const sub = esSub(item);
    const plu = sub ? '' : String(item.plu ?? '').trim();
    const c = costos.get(sub ? claveSub(item.recetaId) : plu);
    const cant = num(item.cantidad);
    const costoUnit = c && c.costoUnit != null ? c.costoUnit : null;
    return {
      tipo, plu, sub, recetaId: sub ? String(item.recetaId) : null, conocido: Boolean(c), costoUnit, fuente: c ? c.fuente : null, nombre: c ? c.nombre : null,
      importe: costoUnit == null || cant == null ? null : r2(cant * costoUnit),
    };
  }

  // Suma de cantidades de ingredientes por unidad (no mezcla kg con unid) + suma de importes (null si falta alguno).
  function totalesIng(items, lineas) {
    const sum = u => r2(items.filter(i => i.unidad === u).reduce((s, i) => s + (num(i.cantidad) || 0), 0));
    return { kg: sum('kg'), unid: sum('unid'), importe: lineas.some(l => l.importe == null) ? null : r2(lineas.reduce((s, l) => s + l.importe, 0)) };
  }

  function calcular(b, costos, recetas = []) {
    const ing = b.ingredientes.map(i => linea(i, costos, 'ing'));
    const ins = b.insumos.map(i => linea(i, costos, 'ins'));
    const todas = [...ing, ...ins];
    const sinImporte = todas.filter(l => l.importe == null);
    const faltantes = sinImporte.filter(l => !l.sub).map(l => l.plu || 'sin PLU');
    const nomReceta = l => l.nombre || (recetas.find(r => r.id === l.recetaId) || {}).nombre || 'sin elegir';
    const faltantesReceta = sinImporte.filter(l => l.sub).map(nomReceta);
    const subtotalLote = r2(todas.reduce((s, l) => s + (l.importe || 0), 0));
    const rinde = num(b.rindeKg);
    const kgNetos = rinde == null ? 0 : rinde * (1 - (num(b.mermaPct) || 0) / 100);
    const materiaKg = sinImporte.length || !(kgNetos > 0) ? null : subtotalLote / kgNetos;
    const indirectosKg = P.ui.conceptos.subtotal(b.costosIndirectos);
    const tiempos = P.ui.tiempos.calcular(b, kgNetos); // MO y máquinas (horas por lote ÷ kg netos)
    const sinCosto = materiaKg == null || tiempos.sinCatalogo;
    return {
      ing, ins, totalIng: totalesIng(b.ingredientes, ing), subtotalLote, kgNetos, indirectosKg, tiempos,
      materiaKg: materiaKg == null ? null : r2(materiaKg), faltantes, faltantesReceta,
      costoKg: sinCosto ? null : r2(subtotalLote / kgNetos + tiempos.crudoKg + indirectosKg), // un solo redondeo, como el back
    };
  }

  // ── vistas (HTML de las celdas que se repintan al tipear) ──────────────────────────────────────
  function chipFuente(l) {
    if (!l.conocido) return '<span class="text-xs text-gris">Se valúa al guardar</span>';
    const fuente = l.sub ? `<span class="${CHIP} bg-verde/10 text-verde">Receta</span>` : l.fuente ? `<span class="${CHIP} bg-verde/10 text-verde">${esc(FUENTE[l.fuente] || l.fuente)}</span>` : '';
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
    const aviso = t => `<span class="block text-xs text-crit max-w-[16rem]">${esc(t)}</span>`;
    const falta = (calc.faltantes.length ? aviso(`Falta costo de: ${calc.faltantes.join(', ')}`) : '')
      + calc.faltantesReceta.map(n => aviso(`La receta ${n} no tiene costo`)).join('');
    return P.ui.htmlResumen(calc.costoKg, falta);
  }

  function htmlDesglose(calc) {
    const fila = (k, v) => `<tr><th scope="row" class="text-left font-normal text-gris py-1 pr-4">${k}</th><td class="text-right tabular-nums pl-4">${v}</td></tr>`;
    return `<table class="text-sm"><caption class="sr-only">Desglose del costo por kg</caption>
      <tbody>
      ${fila('Ingredientes e insumos por kg neto', money(calc.materiaKg))}
      ${P.ui.tiempos.filasDesglose(calc.tiempos, fila)}
      ${fila('+ Costos indirectos', money(calc.indirectosKg))}
      <tr><th scope="row" class="text-left font-bold pt-2 pr-4">= Costo por kg</th>
      <td class="text-right font-bold tabular-nums pt-2 pl-4 text-verde">${money(calc.costoKg)}</td></tr></tbody></table>
      <p class="text-xs text-gris mt-2">Kg netos por lote (rinde − merma): ${calc.kgNetos > 0 ? fmtMoney(calc.kgNetos) : '—'}. Lote: ${money(calc.subtotalLote)}.</p>${P.ui.tiempos.htmlAvisos(calc.tiempos.avisos)}`;
  }

  function textoTotalCant(t) {
    const partes = [];
    if (t.kg > 0 || t.unid === 0) partes.push(`${fmtMoney(t.kg)} kg`);
    if (t.unid > 0) partes.push(`${fmtMoney(t.unid)} unid`);
    return partes.join(' + ');
  }

  function vista(clave, calc) {
    if (clave === 'ing-total-cant') return textoTotalCant(calc.totalIng);
    if (clave === 'ing-total-imp') return money(calc.totalIng.importe);
    if (clave === 'resumen') return htmlResumen(calc);
    if (clave === 'desglose') return htmlDesglose(calc);
    const [tipo, campo, i] = clave.split('-');
    const l = calc[tipo] && calc[tipo][Number(i)];
    return l ? CELDAS[campo](l) : '';
  }

  // Repinta todos los [data-calc] de root con el cálculo actual del borrador.
  function pintar(root, borrador, costos, recetas) {
    const calc = calcular(borrador, costos, recetas);
    root.querySelectorAll('[data-calc]').forEach(el => { el.innerHTML = vista(el.dataset.calc, calc); });
    P.ui.conceptos.pintarSub(root, borrador, ['costosIndirectos']);
    return calc;
  }

  P.costeo = { esSub, calcular, totalesIng, textoTotalCant, pintar, costosDeReceta, num, FUENTE };
})();
