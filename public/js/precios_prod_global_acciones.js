// ── Precios · Producción › Presentaciones (vista global): barra de acciones masivas y Validar ───────────────────────
// Script clásico, después de precios_prod_global_grilla.js. POST presentaciones/lote (contrato en precios_prod_global_datos.js):
// error de input → nada se guarda y cada fila culpable queda marcada; SIGA caído → 503 sin escribir; un 409 falla sólo a ese
// producto (se recarga y se avisa cuál). "Validar" y "Validar todos" (Envasado y Con receta) viven acá: por fila, sobre la
// selección o sobre todo lo filtrado.

function prgPintarMasiva() {
  const caja = $prg('prgMasiva');
  if (!caja) return;
  const sel = prgSeleccionadas(), n = sel.length;
  const paraValidar = prgParaValidar(prgFiltradas().filter(f => f.plu != null && !f.sinSiga), prgDetDe);
  const off = prg.ocupado || !prg.filas ? ' disabled' : '';
  const btn = (a, t) => `<button type="button" class="${btnCls}" data-accion="${a}"${n && !prg.ocupado ? '' : ' disabled'}>${t}</button>`;
  caja.innerHTML = `<div class="prg-masiva">
    <b role="status" aria-live="polite">${n ? `${n} seleccionada${n === 1 ? '' : 's'}` : 'Ninguna seleccionada'}</b>
    ${Object.entries(PRG_ACCIONES).map(([a, t]) => btn(a, t)).join('')}
    ${n ? '<button type="button" class="prr-lk" data-accion="limpiar">Quitar selección</button>' : '<span class="text-gris">Marcá filas con la casilla (o con Espacio) para actuar sobre varias a la vez.</span>'}
    <button type="button" class="${btnPrim} ml-auto" data-accion="validar-todos"${off}${paraValidar.length ? '' : ' disabled'} title="Guarda el costo actual de los códigos filtrados que están sin validar o con cambios">Validar todos (${paraValidar.length})</button></div>`;
  caja.querySelectorAll('[data-accion]').forEach(b => { b.onclick = () => prgClickAccion(b.dataset.accion); });
}
async function prgClickAccion(a) {
  const sel = prgSeleccionadas();
  prgAvisoCrit('');
  if (a === 'limpiar') { prg.sel = new Set(); prgActualizarSeleccion(); return; }
  if (a === 'validar-todos') {
    const filas = prgParaValidar(prgFiltradas().filter(f => f.plu != null && !f.sinSiga), prgDetDe);
    if (!filas.length) return;
    if (!(await confirmar(`Se guarda el costo actual de ${filas.length} código${filas.length === 1 ? '' : 's'} del filtro (sin validar o con cambios). ¿Validar todos?`, { textoOk: 'Validar todos' }))) return;
    await prgEjecutar('validar', filas);
  } else if (a === 'validar' || a === 'eliminar') {
    if (a === 'eliminar' && sel.length && !(await confirmar(`¿Eliminar ${sel.filter(f => f.plu != null).length} código(s) elegidos? Se pierden sus insumos y su validación. No se puede deshacer.`, { textoOk: 'Eliminar' }))) return;
    await prgEjecutar(a, sel);
  } else if (a === 'asignar-receta') await prgAsignarReceta(sel);
  else if (a === 'asignar-envase') {
    const v = await pedirCampos(`Asignar envase a ${sel.length} código${sel.length === 1 ? '' : 's'}`, [{ name: 'envasePlu', label: 'Código SIGA del envase (numérico)', required: true }], 'Asignar');
    if (v) await prgEjecutar(a, sel, { envasePlu: v.envasePlu });
  } else if (a === 'duplicar') {
    const filas = sel.filter(f => f.plu != null);
    const prueba = prgArmarLotes('duplicar', filas, prg.actualizados, { nuevos: filas.map(() => '0') });
    if (prueba.error && !/numérico|repetido/.test(prueba.error)) { prgAvisoCrit(prueba.error); return; }
    const nuevos = await prgPedirNuevosPlu(filas);
    if (nuevos) await prgEjecutar(a, filas, { nuevos });
  }
}
async function prgAsignarReceta(sel) {
  const prueba = prgArmarLotes('asignar-receta', sel, prg.actualizados, { recetaId: '_' }); // sólo para validar la selección
  if (prueba.error) { prgAvisoCrit(prueba.error); return; }
  const vars = prgVariedadesDe(prg.filas, sel[0].productoId);
  if (!vars.length) { prgAvisoCrit('Este producto todavía no tiene variedades: creá una en Recetas.'); return; }
  const v = await pedirCampos(`Asignar receta a ${sel.length} código${sel.length === 1 ? '' : 's'}`,
    [{ name: 'recetaId', label: 'Variedad (receta)', options: vars.map(x => [x.recetaId, x.nombre]), value: vars[0].recetaId }], 'Asignar');
  if (v) await prgEjecutar('asignar-receta', sel, { recetaId: v.recetaId });
}

// Diálogo de Duplicar: un código nuevo por línea, en el mismo orden que la lista de origen. → string[] | null
function prgPedirNuevosPlu(filas) {
  let d = $prg('dlgPrgDup');
  if (!d) {
    document.body.insertAdjacentHTML('beforeend', `<dialog id="dlgPrgDup" class="rounded-xl border border-borde shadow-fluent p-0 w-[min(92vw,460px)] bg-card text-ink backdrop:bg-ink/40" aria-labelledby="dlgPrgDupTit">
      <form method="dialog" class="p-5"><h3 id="dlgPrgDupTit" class="font-disp text-lg font-bold mb-2">Duplicar códigos</h3>
        <p class="text-sm text-gris mb-2">Cada copia lleva el peso, los insumos y los roles del original. Los códigos nuevos tienen que existir en SIGA.</p>
        <ol id="dlgPrgDupOrigen" class="text-sm mb-3 pl-5 list-decimal" style="max-height:140px;overflow:auto"></ol>
        <label class="block text-sm" for="dlgPrgDupTxt">Códigos nuevos (uno por línea, mismo orden)</label>
        <textarea id="dlgPrgDupTxt" class="mt-1 w-full px-2 py-1 rounded-lg border border-borde bg-white text-sm" rows="5" spellcheck="false"></textarea>
        <div id="dlgPrgDupErr" class="prr-err" role="alert"></div>
        <div class="flex justify-end gap-2 mt-4"><button value="cancelar" formnovalidate class="${btnCls}">Cancelar</button><button value="ok" id="dlgPrgDupOk" class="${btnPrim}">Duplicar</button></div></form></dialog>`);
    d = $prg('dlgPrgDup');
    d.addEventListener('keydown', e => { if (e.key === 'Escape') e.stopPropagation(); });
  }
  $prg('dlgPrgDupOrigen').innerHTML = filas.map(f => `<li><b class="tabular-nums">${esc(f.plu)}</b> ${esc(f.nombre || f.variante || '')}</li>`).join('');
  $prg('dlgPrgDupTxt').value = ''; $prg('dlgPrgDupErr').textContent = '';
  d.returnValue = '';
  // Valida antes de cerrar: líneas distintas de cantidad correcta y numéricas.
  $prg('dlgPrgDupOk').onclick = e => {
    const lineas = $prg('dlgPrgDupTxt').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const r = prgArmarLotes('duplicar', filas, prg.actualizados, { nuevos: lineas });
    if (r.error) { e.preventDefault(); $prg('dlgPrgDupErr').textContent = r.error; }
  };
  d.showModal();
  $prg('dlgPrgDupTxt').focus();
  return new Promise(res => d.addEventListener('close', () => {
    res(d.returnValue === 'ok' ? $prg('dlgPrgDupTxt').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : null);
  }, { once: true }));
}

// ── Ejecutar un lote ────────────────────────────────────────────────────────────
async function prgEjecutar(accion, filas, params = {}) {
  if (prg.ocupado) return;
  const armado = prgArmarLotes(accion, filas, prg.actualizados, params);
  if (armado.error) { prgAvisoCrit(armado.error); return; }
  prg.ocupado = true; prg.erroresLote = new Map();
  prgPintarMasiva();
  prgAvisoInfo(`${PRG_ACCIONES[accion]}: aplicando…`);
  let guardados = [], fallidos = [], actualizados = prg.actualizados, corte = null;
  for (const lote of armado.lotes) {
    const ids = Object.keys(lote.actualizados);
    const body = { ...lote, actualizados: Object.fromEntries(ids.map(id => [id, actualizados[id] ?? lote.actualizados[id]])) };
    const x = prgInterpretar(await prrPedir('POST', API_PROD + '/presentaciones/lote', body));
    if (x.tipo !== 'ok') { corte = x; break; }
    guardados = guardados.concat(x.guardados); fallidos = fallidos.concat(x.fallidos);
    actualizados = prgMezclarActualizados(actualizados, x.guardados);
  }
  prg.ocupado = false;
  if (guardados.length) { prgInvalidarDets(guardados.map(g => g.productoId)); prg.sel = new Set(); }
  if (corte) { await prgTrasCorte(corte, guardados.length); return; }
  prgInvalidarDets(fallidos.map(f => f.productoId));
  await prgCargar({ silencioso: true });
  prgAvisoCrit(prgTextoFallidos(fallidos, prgNombreDe));
  if (guardados.length) avisoExito(`${PRG_ACCIONES[accion]}: ${guardados.length} producto${guardados.length === 1 ? '' : 's'} actualizado${guardados.length === 1 ? '' : 's'}`);
  prgPintarMasiva();
}
// Lote cortado: errores de fila marcados junto al código (y grupo desplegado), o aviso de SIGA / red / conflicto.
async function prgTrasCorte(x, yaGuardados) {
  const previo = yaGuardados ? ' Los lotes anteriores sí se guardaron.' : '';
  if (x.tipo === 'errores') {
    prg.erroresLote = prgErroresPorFila(x.errores);
    const grupos = new Set((prg.filas || []).filter(f => prg.erroresLote.has(prgClaveItem(f.productoId, f.plu))).map(prgClaveGrupo));
    grupos.forEach(g => prg.plegados.delete(g));
    if (yaGuardados) await prgCargar({ silencioso: true }); else prgPintarCuerpo();
    prgAvisoCrit(`${x.msg} (${x.errores.length} fila${x.errores.length === 1 ? '' : 's'} marcada${x.errores.length === 1 ? '' : 's'} abajo).${previo}`);
    const p = document.querySelector('#prgCuerpo [aria-invalid=true]') || document.querySelector('#prgCuerpo .prr-err:not(:empty)');
    if (p && p.focus) { const tr = p.closest('tr'); (p.matches('input') ? p : tr).focus(); }
  } else {
    if (x.tipo === 'conflicto' || yaGuardados) await prgCargar({ silencioso: true });
    prgAvisoCrit(x.msg + (x.tipo === 'siga' || x.tipo === 'red' ? ' No se guardó nada.' : '') + previo);
  }
  prgPintarMasiva();
}
