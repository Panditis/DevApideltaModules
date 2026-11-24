// ── Precios · Producción › Presentaciones › Pack / Bulto: asignar y quitar vínculos ─────────────────────────────────
// Script clásico, después de precios_prod_global_pack.js (que lo invoca al pintar). Usa prg, $prg, prgAviso, prgRefrescarEstados,
// prrPedir, urlProd, esc, campoCls, htmlBuscadorSiga/conectarBuscadorSiga (precios_produccion.js) y las funciones puras
// prgChequearAsignacion / prgTipoPackSugerido (datos). Estado en prg: pbEd (editor abierto), pbQuitar (confirmación de quitar),
// pbOcupado, pbError/pbReint (aviso con Reintentar), pbVinc (caché de GET pack-bulto/vinculos, se invalida tras cada cambio).
// Contrato: PUT /api/precios/pack-bulto/vinculo/:packPlu { basePlu, tipo } (el pack/bulto es :plu, el código es basePlu); DELETE igual.

const API_PB_PROD = '/api/precios/pack-bulto';
const PRG_TIPO_ASIGNAR = { pack: 'Pack', bulto: 'Bulto' };
const urlVinculoPB = plu => `${API_PB_PROD}/vinculo/${encodeURIComponent(plu)}`;
const mismoGrupoPB = (x, g) => !!x && x.plu === String(g.plu) && x.prod === String(g.productoId);

function htmlEditorPB(g) {
  if (!mismoGrupoPB(prg.pbEd, g)) return '';
  const opt = t => `<option value="${t}">${PRG_TIPO_ASIGNAR[t]}</option>`;
  return `<tr class="bg-bg/60" id="prgPbEditor"><td colspan="9" class="p-2"><div class="flex flex-wrap items-center gap-2">
    ${htmlBuscadorSiga('prgPbBusca', 'Código del pack o bulto (PLU o nombre)…')}
    <span id="prgPbElegido" class="text-sm text-gris">sin elegir</span>
    <select id="prgPbTipo" class="${campoCls}" aria-label="Tipo">${opt('pack')}${opt('bulto')}</select>
    <button type="button" id="prgPbOk" class="px-3 py-1 rounded-lg bg-verde text-white text-sm hover:bg-verdeHover disabled:opacity-40" disabled>Asignar</button>
    <button type="button" id="prgPbNo" class="px-2 py-1 text-sm text-gris hover:text-ink">Cancelar</button>
    <span id="prgPbMsg" class="text-sm w-full" role="status" aria-live="polite"></span></div></td></tr>`;
}

// Celda de acción de una fila de pack/bulto: Quitar (manual, con confirmación inline) o etiqueta "de SIGA".
function htmlAccionPB(g, r) {
  if (r.origen !== 'manual') return '<span class="text-gris text-xs" title="Este vínculo sale de SIGA: se administra allá">de SIGA</span>';
  const q = prg.pbQuitar;
  if (mismoGrupoPB(q, g) && q.pack === String(r.plu)) {
    if (prg.pbOcupado) return '<span class="text-gris text-xs"><span class="spin"></span> Guardando…</span>';
    return '<span class="text-xs">¿Quitar? <button type="button" class="prr-lk prg-pb-quitar-si text-crit">Sí, quitar</button> <button type="button" class="prr-lk prg-pb-quitar-no">No</button></span>';
  }
  return `<button type="button" class="prr-lk prg-pb-quitar" data-plu="${esc(g.plu)}" data-prod="${esc(g.productoId)}" data-pack="${esc(r.plu)}"${prg.pbOcupado ? ' disabled' : ''}>Quitar</button>`;
}

// Tras guardar: vuelve a pedir el costeo del producto (los demás quedan como están) y repinta. Si falla, avisa con Reintentar.
async function prgPbRefrescar(productoId) {
  const r = await prrPedir('GET', urlProd(productoId));
  prg.pbOcupado = false; prg.pbEd = null; prg.pbQuitar = null; prg.pbVinc = null;
  if (r.ok) { prg.det[productoId] = r.datos; prg.pbError = ''; prg.pbReint = null; }
  else { prg.pbError = `El cambio se guardó, pero no se pudo recalcular el costo (${r.datos.error}).`; prg.pbReint = productoId; }
  if ($prg('prgCuerpo')) prgRefrescarEstados(); // precios_prod_global_grilla.js: repinta Pack / Bulto si está a la vista
}

async function prgPbVinculos() {
  if (prg.pbVinc) return null;
  const r = await prrPedir('GET', `${API_PB_PROD}/vinculos`);
  if (!r.ok) return r.datos.error || 'No se pudo consultar los vínculos actuales';
  prg.pbVinc = r.datos.vinculos || [];
  return null;
}

function conectarEditorPB() {
  const ed = prg.pbEd;
  const msg = (t, crit) => { const m = $prg('prgPbMsg'); if (m) { m.textContent = t; m.className = `text-sm w-full ${crit ? 'text-crit' : 'text-gris'}`; } };
  const ok = $prg('prgPbOk'), tipo = $prg('prgPbTipo'), cerrar = () => { prg.pbEd = null; prgPintarCuerpo(); };
  const bloquear = b => { ok.disabled = b; tipo.disabled = b; $prg('prgPbNo').disabled = b; $prg('prgPbBusca').disabled = b; };
  conectarBuscadorSiga('prgPbBusca', el => {
    ed.base = el; ed.confirmado = false;
    $prg('prgPbElegido').textContent = `${el.plu} · ${el.nombre}`;
    tipo.value = prgTipoPackSugerido(el.nombre);
    ok.disabled = false; ok.textContent = 'Asignar'; msg('');
    tipo.focus();
  }, { deshabilitado: plu => (String(plu) === ed.plu ? 'es este mismo código' : null) });
  $prg('prgPbNo').onclick = cerrar;
  $prg('prgPbEditor').onkeydown = e => {
    if (e.key === 'Escape') { if (!tipo.disabled) { e.preventDefault(); cerrar(); } }
    else if (e.key === 'Enter' && e.target === tipo && !ok.disabled) { e.preventDefault(); ok.click(); }
  };
  ok.onclick = async () => {
    bloquear(true); msg('Verificando…');
    const falla = await prgPbVinculos();
    if (falla) { bloquear(false); msg(falla, true); return; }
    const chk = prgChequearAsignacion(ed.plu, ed.base && ed.base.plu, prg.pbVinc);
    if (!chk.ok) { bloquear(false); msg(chk.motivo, true); return; }
    if (chk.mueveDe && !ed.confirmado) {
      ed.confirmado = true; bloquear(false); ok.textContent = 'Sí, mover';
      msg(`Ya es pack/bulto de ${chk.mueveDe.basePlu} (${chk.mueveDe.baseNombre}): al asignarlo se mueve a este código.`, true);
      return;
    }
    ok.textContent = 'Guardando…'; msg('');
    const r = await prrPedir('PUT', urlVinculoPB(ed.base.plu), { basePlu: ed.plu, tipo: tipo.value });
    if (!r.ok) { bloquear(false); ok.textContent = ed.confirmado ? 'Sí, mover' : 'Asignar'; msg(r.datos.error || 'No se pudo asignar', true); return; }
    prg.pbOcupado = true;
    await prgPbRefrescar(ed.prod);
  };
  $prg('prgPbBusca').focus();
}

async function quitarVinculoPB() {
  const q = prg.pbQuitar;
  prg.pbOcupado = true; prgPintarCuerpo();
  const r = await prrPedir('DELETE', urlVinculoPB(q.pack));
  if (!r.ok) { prg.pbOcupado = false; prg.pbQuitar = null; prg.pbError = `No se pudo quitar el vínculo: ${r.datos.error || 'error desconocido'}`; prg.pbReint = null; prgPintarCuerpo(); return; }
  await prgPbRefrescar(q.prod);
}

function conectarAsignarPB() {
  const cuerpo = $prg('prgCuerpo');
  cuerpo.querySelectorAll('.prg-pb-asignar').forEach(b => {
    b.onclick = () => { prg.pbEd = { plu: b.dataset.plu, prod: b.dataset.prod, base: null, confirmado: false }; prg.pbQuitar = null; prg.pbError = ''; prgPintarCuerpo(); };
  });
  cuerpo.querySelectorAll('.prg-pb-quitar').forEach(b => {
    b.onclick = () => { prg.pbQuitar = { plu: b.dataset.plu, prod: b.dataset.prod, pack: b.dataset.pack }; prg.pbEd = null; prg.pbError = ''; prgPintarCuerpo(); };
  });
  const si = cuerpo.querySelector('.prg-pb-quitar-si'), no = cuerpo.querySelector('.prg-pb-quitar-no');
  if (si) si.onclick = quitarVinculoPB;
  if (no) no.onclick = () => { prg.pbQuitar = null; prgPintarCuerpo(); };
  const re = $prg('prgPbReint');
  if (re) re.onclick = async () => { prg.pbOcupado = true; re.disabled = true; await prgPbRefrescar(prg.pbReint); };
  if (prg.pbEd && $prg('prgPbEditor')) conectarEditorPB();
}
