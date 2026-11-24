// ── Precios · Producción › Presentaciones (vista global): sub-pestaña Pack / Bulto ──────────────────────────────────
// Script clásico, después de precios_prod_global_acciones.js. Restituye la pestaña Pack / Bulto del modal #mBase retirado en F2:
// por cada código filtrado con costo calculado, sus pack/bulto vinculados: el sugerido sin y con IVA (motor del esquema, GET productos/:id →
// presentaciones[plu].esquema), el vigente de SIGA, Δ% y el margen total. Se asignan y quitan acá (los manuales;
// precios_prod_global_pack_asignar.js); los de SIGA se administran en SIGA / Configuración › General › Pack/Bulto. "Validar todos" (barra de arriba) rige también acá: valida los códigos filtrados.

const PRG_TIPO_PB = { pack: 'Pack', bulto: 'Bulto' };

function htmlPackBulto() {
  const filas = prgFiltradas().filter(f => f.plu != null && !f.sinSiga);
  const ids = prgProductosDe(filas), carga = prgEstadoCarga(ids, prg.det);
  const donde = `<p class="prr-pie" style="border:0">Pack y bulto se asignan acá a cada código (así respetan el cálculo de pack y bulto); los marcados "de SIGA" se administran en SIGA
    o en <button type="button" class="prr-lk" id="prgIrConfigPB">Configuración › General › Pack / Bulto</button>. Los precios salen del costo de cada código con el margen de su canal.</p>`;
  if (carga.estado === 'cargando') return `<div class="prr-vacio"><span class="spin"></span> Calculando precios (${carga.cargados + carga.errores.length} de ${carga.total} productos)…</div>${donde}`;
  const aviso = carga.errores.length ? `<div class="prr-aviso crit" role="alert">No se pudo calcular el costo de ${carga.errores.length} de ${carga.total} producto${carga.total === 1 ? '' : 's'} (${esc([...new Set(carga.errores.map(e => e.error))].join('; '))}): sus pack y bulto no se muestran. <button type="button" class="prr-lk" id="prgReintCostos">Reintentar</button></div>` : '';
  const grupos = prgFilasPackBulto(filas, prgDetDe, { todos: true });
  const err = prg.pbError ? `<div class="prr-aviso crit" role="alert">${esc(prg.pbError)}${prg.pbReint ? ' <button type="button" class="prr-lk" id="prgPbReint">Reintentar</button>' : ''}</div>` : '';
  if (!grupos.length) return `${aviso}<div class="prr-vacio">Ningún código${prg.modo !== 'todas' || prg.q || prg.clase !== 'todas' ? ' del filtro' : ''} tiene el costo calculado todavía.</div>${donde}`;
  const pct = n => (n == null ? '<span class="text-gris">—</span>' : `${String(+(+n).toFixed(1)).replace('.', ',')} %`);
  const pesos = n => (n == null ? '<span class="text-gris">—</span>' : '$ ' + fmtMoney(n));
  const cuerpo = grupos.map(g => `<tr class="prg-pb-grupo"><td colspan="9"><div class="flex flex-wrap items-center gap-2"><span><b class="tabular-nums">${esc(g.plu)}</b> ${esc(g.nombre)} <span class="text-gris">· ${esc(g.producto)} › ${esc(g.variedad || '—')}</span></span>
      <button type="button" class="prr-lk prg-pb-asignar ml-auto" data-plu="${esc(g.plu)}" data-prod="${esc(g.productoId)}"${prg.pbOcupado ? ' disabled' : ''}>Asignar pack/bulto</button></div></td></tr>`
    + htmlEditorPB(g)
    + (g.filas.length ? '' : '<tr><td colspan="9" class="text-gris text-sm">Sin pack ni bulto</td></tr>')
    + g.filas.map(r => `<tr><td><span class="prg-clase">${esc(PRG_TIPO_PB[r.tipo] || r.tipo)}</span> <b class="tabular-nums">${esc(r.plu)}</b></td>
      <td>${esc(r.nombre || '')}${r.faltante === 'unidades' ? ' <span class="prr-warn">sin unidades</span>' : ''}</td>
      <td class="num">${r.unidades == null ? '—' : esc(fmtNum(r.unidades))}</td><td class="num">${pesos(r.neto)}</td><td class="num"><b>${pesos(r.conIva)}</b></td><td class="num">${pesos(r.vigente)}</td>
      <td class="num">${r.deltaPct == null ? '<span class="text-gris">—</span>' : `<span class="${claseDelta(r.estado)}">${esc(fmtPct(r.deltaPct))}</span>`}</td>
      <td class="num" title="Precio sin IVA ÷ costo de mercadería − 1 (con IVA: ${r.margenIvaPct == null ? '—' : esc(String(r.margenIvaPct).replace('.', ',')) + ' %'})">${pct(r.margenNetoPct)}</td>
      <td class="num">${htmlAccionPB(g, r)}</td></tr>`).join('')).join('');
  return `${aviso}${err}<table class="prr-t"><caption class="sr-only">Pack y bulto de los códigos filtrados</caption>
    <thead><tr><th>Pack / Bulto</th><th>Nombre</th><th class="num">Unidades</th><th class="num">Sugerido sin IVA</th><th class="num">Sugerido con IVA</th>
      <th class="num" title="El vigente de SIGA de pack/bulto es el precio sin IVA">Vigente sin IVA</th><th class="num" title="Sugerido sin IVA vs vigente">Δ%</th><th class="num">Margen total</th><th></th></tr></thead>
    <tbody>${cuerpo}</tbody></table>${donde}`;
}
function conectarPackBulto() {
  const re = document.getElementById('prgReintCostos');
  if (re) re.onclick = () => { prgCargarDets(); prgPintarCuerpo(); }; // vuelve a pedir sólo los productos con error
  conectarAsignarPB(); // precios_prod_global_pack_asignar.js
  const b = document.getElementById('prgIrConfigPB');
  if (b) b.onclick = () => { salirDeProduccion(); activarTab('general'); }; // precios_produccion.js / precios_config.js
}

