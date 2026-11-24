// ── Precios · Producción › Recetas: "Importar de SIGA" (fórmula de un PLU → ingredientes de la receta) ──────────
// Script clásico después de precios_prod_receta_editor.js (usa prrTxt/prrCambio/prrBaseMp/prrAvisoRec/prrPedir/esc/btnCls/btnPrim).
// Las cantidades de SIGA son por 1 unidad del producto: se cargan tal cual, en la unidad que venga.

// ── Puros ───────────────────────────────────────────────────────────────────────
// Mezcla los componentes de SIGA con ed.items. modo 'reemplazar' = sólo la fórmula; 'agregar' = además lo que ya había.
// Una variante nunca importa PLUs que la base ya hereda (omitidosBase). Devuelve { items, importados, omitidosBase }.
function mezclarFormula(items, componentes, { modo, esVar, baseMp }) {
  const heredados = new Set(esVar ? (baseMp || []).map(m => String(m.plu)) : []);
  const previos = modo === 'agregar' ? items : [];
  const vistos = new Set(previos.map(it => it.plu));
  const nuevos = [];
  let omitidosBase = 0;
  for (const c of componentes || []) {
    const plu = String(c.plu);
    if (heredados.has(plu)) { omitidosBase++; continue; }
    if (vistos.has(plu)) continue;
    vistos.add(plu);
    nuevos.push({ plu, cant: prrTxt(c.cantidad), unidad: c.unidad === 'u' ? 'u' : 'kg', nombre: c.nombre || null });
  }
  return { items: [...previos, ...nuevos], importados: nuevos.length, omitidosBase };
}
function textoImportado(f, importados, omitidosBase) {
  if (!importados) return `No se importó nada de «${f.nombre}» (PLU ${f.plu}): todos sus ingredientes ya están en la receta${omitidosBase ? ' o los hereda la base' : ''}.`;
  return `Importados ${importados} ingrediente${importados === 1 ? '' : 's'} de «${f.nombre}» (PLU ${f.plu}). Cantidades por unidad de SIGA: completá cuántos kg rinde la tanda y revisá las cantidades.`
    + (omitidosBase ? ` Se omitieron ${omitidosBase} que la base ya hereda.` : '');
}

// ── Render y conexión ───────────────────────────────────────────────────────────
const htmlImportarSiga = () => `<button type="button" class="${btnCls}" id="prrImpAbrir" aria-expanded="false" aria-controls="prrImpPanel">Importar de SIGA…</button>`;
const htmlImportarPanel = () => '<div id="prrImpPanel" class="prr-barra" hidden></div>';
const prrImpCampo = () => `<label class="text-sm">Código (PLU) de SIGA <input class="prr-in num" id="prrImpPlu" type="text" inputmode="numeric" pattern="[0-9]*" style="width:8rem" autocomplete="off"></label>
  <button type="button" class="${btnPrim}" id="prrImpTraer">Traer fórmula</button><button type="button" class="${btnCls}" id="prrImpCancelar">Cancelar</button>
  <span id="prrImpEstado" class="text-sm text-gris" role="status" aria-live="polite"></span>`;

function conectarImportarSiga(id, ed, repintar) {
  const abrir = $prr('prrImpAbrir'), panel = $prr('prrImpPanel');
  const cerrar = () => { panel.hidden = true; panel.innerHTML = ''; abrir.setAttribute('aria-expanded', 'false'); abrir.focus(); };
  const aplicar = (f, modo) => {
    const m = mezclarFormula(ed.items, f.componentes, { modo, esVar: ed.esVar, baseMp: prrBaseMp() });
    prrCambio(ed, () => { ed.items = m.items; if (!String(ed.nombre || '').trim()) ed.nombre = f.nombre || ''; });
    repintar();
    prrAvisoRec(textoImportado(f, m.importados, m.omitidosBase), false);
  };
  const preguntar = f => {
    panel.innerHTML = `<span class="text-sm" role="alert">La receta ya tiene ingredientes propios. ¿Qué hacemos con los ${f.componentes.length} de «${esc(f.nombre)}»?</span>
      <button type="button" class="${btnPrim}" id="prrImpReemp">Reemplazar</button><button type="button" class="${btnCls}" id="prrImpAgr">Agregar los que faltan</button>
      <button type="button" class="${btnCls}" id="prrImpCancelar">Cancelar</button>`;
    $prr('prrImpReemp').onclick = () => aplicar(f, 'reemplazar');
    $prr('prrImpAgr').onclick = () => aplicar(f, 'agregar');
    $prr('prrImpCancelar').onclick = cerrar;
    $prr('prrImpReemp').focus();
  };
  const traer = async () => {
    const plu = $prr('prrImpPlu').value.trim();
    if (!/^\d+$/.test(plu)) { prrAvisoRec('Escribí un código (PLU) numérico de SIGA.'); return; }
    prrAvisoRec('');
    $prr('prrImpTraer').disabled = true;
    $prr('prrImpEstado').textContent = 'Buscando…';
    try {
      const r = await prrPedir('GET', '/api/precios/produccion/siga/formula/' + encodeURIComponent(plu));
      if (!r.ok) { prrAvisoRec(r.datos.error || 'No se pudo traer la fórmula de SIGA.'); return; }
      const f = r.datos, comps = Array.isArray(f.componentes) ? f.componentes : [];
      if (!comps.length) { prrAvisoRec(`La fórmula del PLU ${plu} no tiene ingredientes.`); return; }
      const fo = { plu: String(f.plu || plu), nombre: f.nombre || `PLU ${plu}`, componentes: comps };
      if (ed.items.length) preguntar(fo); else aplicar(fo, 'reemplazar');
    } finally { // red caída o 503: el botón queda reutilizable
      const b = document.getElementById('prrImpTraer'), s = document.getElementById('prrImpEstado');
      if (b) b.disabled = false;
      if (s) s.textContent = '';
    }
  };
  abrir.onclick = () => {
    if (!panel.hidden) { cerrar(); return; }
    panel.innerHTML = prrImpCampo(); panel.hidden = false; abrir.setAttribute('aria-expanded', 'true');
    $prr('prrImpTraer').onclick = traer;
    $prr('prrImpCancelar').onclick = cerrar;
    $prr('prrImpPlu').focus();
  };
  panel.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
    else if (e.key === 'Enter' && e.target.id === 'prrImpPlu') { e.preventDefault(); if (!$prr('prrImpTraer').disabled) traer(); }
  });
}

if (typeof module === 'object' && module.exports) module.exports = { mezclarFormula, textoImportado };
