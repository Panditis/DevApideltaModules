// ── Precios · Producción › Recetas: pestaña Receta (base o variante con herencia y delta; en modo independiente, receta completa) ──
// Script clásico después de precios_prod_recetas.js. La base guarda sus materias primas; una variante guarda sólo el delta
// sobre la base: extras (filas propias), sobrescribe { plu: cantidad } y quita [plu]. El costo/kg en vivo usa la misma
// cuenta que lib/precios_produccion.js (línea redondeada a 2 decimales, costoKg = lote ÷ (rinde × (1 − merma))); los costos
// por unidad salen del server (costosDeDetalle). Sin costo conocido (ingrediente recién agregado) el vivo espera al guardado.
// Modo independiente (ed.indep): cada variedad es una receta completa (esVar=false: sin heredado/sobrescrito/quitado, body sin varianteDe).

// ── Puros ───────────────────────────────────────────────────────────────────────
const prrNum = v => {
  const t = String(v ?? '').trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const prrR2 = n => Math.round(n * 100) / 100;
const prrTxt = n => (n == null ? '' : String(n).replace('.', ','));
const prrKg = fs => fs.filter(f => f.unidad === 'kg').reduce((s, f) => s + (prrNum(f.cant) || 0), 0);

// Filas de la tabla. Base: sus materias primas. Variante: las de la base (heredada | sobrescrita | quitada) + extras propias.
// baseMp = materias primas guardadas de la base [{plu,cantidad,unidad}]; costoDe(plu) → { nombre, costoUnit } | undefined.
function filasReceta(ed, baseMp, costoDe) {
  const arma = (f, origen, extra = {}) => {
    const c = costoDe(f.plu) || {}, cant = prrNum(f.cant);
    return { plu: f.plu, nombre: f.nombre || c.nombre || null, unidad: f.unidad, cant: f.cant, origen, costoUnit: c.costoUnit ?? null,
      importe: c.costoUnit != null && cant > 0 ? prrR2(c.costoUnit * cant) : null, ...extra };
  };
  if (!ed.esVar) return ed.items.map((it, i) => arma(it, 'propia', { i }));
  const heredadas = (baseMp || []).map(b => {
    const base = { plu: String(b.plu), unidad: b.unidad || 'kg', nombre: null };
    if (ed.quita.includes(base.plu)) return arma({ ...base, cant: prrTxt(b.cantidad) }, 'quitada', { baseCant: b.cantidad });
    if (Object.hasOwn(ed.sob, base.plu)) return arma({ ...base, cant: ed.sob[base.plu] }, 'sobrescrita', { baseCant: b.cantidad });
    return arma({ ...base, cant: prrTxt(b.cantidad) }, 'heredada', { baseCant: b.cantidad });
  });
  return [...heredadas, ...ed.items.map((it, i) => arma(it, 'propia', { i }))];
}
// Rinde efectivo: el explícito; una variante sin rinde propio = rinde base + Δkg de sus filas (misma cuenta que el server).
function rindeEfectivo(ed, baseDef, filas) {
  const exp = prrNum(ed.rend);
  if (exp > 0) return exp;
  if (!ed.esVar || !baseDef) return null;
  const baseKg = (baseDef.materiasPrimas || []).filter(m => (m.unidad || 'kg') === 'kg').reduce((s, m) => s + m.cantidad, 0);
  const deBase = prrKg(filas.filter(f => f.origen === 'heredada' || f.origen === 'sobrescrita'));
  return Number(baseDef.rendimientoKg) + ((deBase - baseKg) + prrKg(filas.filter(f => f.origen === 'propia')));
}
const mermaEfectiva = (ed, baseDef) => { const m = prrNum(ed.merma); return m != null ? m : ed.esVar && baseDef && baseDef.mermaPct != null ? baseDef.mermaPct : 0; };
function costoVivo(filas, rend, merma) {
  const activas = filas.filter(f => f.origen !== 'quitada');
  const faltan = activas.filter(f => f.importe == null).map(f => f.plu);
  if (faltan.length || !(rend > 0) || !(merma >= 0 && merma < 100)) return { costoBatch: null, costoKg: null, faltan };
  const costoBatch = prrR2(activas.reduce((s, f) => s + f.importe, 0));
  return { costoBatch, costoKg: prrR2(costoBatch / (rend * (1 - merma / 100))), faltan };
}
// Validación de cliente (el server manda): mensaje o ''.
function errorReceta(ed) {
  if (!String(ed.nombre || '').trim()) return 'Poné el nombre de la receta.';
  if (!ed.esVar && !ed.items.length) return ed.indep ? 'La receta necesita al menos un ingrediente (buscalo en SIGA).' : 'La receta base necesita al menos un ingrediente (buscalo en SIGA).';
  if (!ed.esVar && !(prrNum(ed.rend) > 0)) return 'Completá cuántos kg rinde una tanda (mayor a 0).';
  if (ed.esVar && ed.rend !== '' && !(prrNum(ed.rend) > 0)) return 'El rinde propio de la variedad tiene que ser mayor a 0 (o vacío para heredar).';
  const m = prrNum(ed.merma);
  if (ed.merma !== '' && !(m >= 0 && m < 100)) return 'La merma tiene que estar entre 0 y menos de 100 %.';
  const mal = ed.items.find(it => !(prrNum(it.cant) > 0));
  if (mal) return `Completá la cantidad de ${mal.nombre || mal.plu} (mayor a 0).`;
  const malS = Object.entries(ed.sob).find(([, v]) => !(prrNum(v) > 0));
  return malS ? `Completá la cantidad sobrescrita de ${malS[0]} (mayor a 0).` : '';
}
// Body del PUT. Una sobrescritura igual a la cantidad de la base no es delta: no se manda.
function bodyReceta2(ed, baseId, baseMp, actualizado) {
  const items = ed.items.map(it => ({ plu: it.plu, cantidad: prrNum(it.cant), unidad: it.unidad }));
  const opc = (k, t) => (prrNum(t) == null ? {} : { [k]: prrNum(t) });
  const comun = { nombre: ed.nombre.trim(), ...opc('rendimientoKg', ed.rend), ...opc('mermaPct', ed.merma), actualizado };
  if (!ed.esVar) return { ...comun, materiasPrimas: items };
  const base = new Map((baseMp || []).map(b => [String(b.plu), b.cantidad]));
  const sobrescribe = Object.fromEntries(Object.entries(ed.sob).filter(([k, v]) => !ed.quita.includes(k) && prrNum(v) !== base.get(k)).map(([k, v]) => [k, prrNum(v)]));
  return { ...comun, varianteDe: baseId, extras: items, sobrescribe, quita: ed.quita };
}

// Texto del botón de baja del pie ('' = sin botón): una variedad independiente nueva se descarta (no existe en el server).
const prrTextoBorrar = ed => (ed.indep ? (ed.nueva ? 'Descartar variedad nueva' : 'Eliminar variedad') : ed.nueva ? '' : ed.esVar ? 'Eliminar variedad' : 'Eliminar receta base');

// ── Estado de edición ───────────────────────────────────────────────────────────
function prrEdDe(id) {
  if (prr.eds[id]) return prr.eds[id];
  const def = (prr.det.definicion.recetas || {})[id];
  const costo = costosDeDetalle(prr.det);
  const lista = def ? (def.varianteDe ? def.extras || [] : def.materiasPrimas || []) : [];
  prr.eds[id] = {
    id, nombre: def ? def.nombre : (prr.borradores[id] || prr.det.definicion.nombre || ''), esVar: !!(def && def.varianteDe), nueva: !def, indep: modoDeDetalle(prr.det) === 'independiente',
    rend: prrTxt(def && def.rendimientoKg), merma: prrTxt(def && def.mermaPct),
    items: lista.map(it => ({ plu: String(it.plu), cant: prrTxt(it.cantidad), unidad: it.unidad || 'kg', nombre: (costo.get(String(it.plu)) || {}).nombre || null })),
    sob: Object.fromEntries(Object.entries((def && def.sobrescribe) || {}).map(([k, v]) => [k, prrTxt(v)])),
    quita: [...((def && def.quita) || [])], sucio: false,
  };
  return prr.eds[id];
}
const prrBaseMp = () => { const e = estructuraProducto(prr.det); return e.baseId ? prr.det.definicion.recetas[e.baseId].materiasPrimas || [] : []; };
const prrBaseDef = () => { const e = estructuraProducto(prr.det); return e.baseId ? prr.det.definicion.recetas[e.baseId] : null; };
// Costo/kg que muestra el encabezado: el guardado (server) si no hay cambios; en vivo si los hay.
function prrCalculo(id) {
  const ed = prrEdDe(id), filas = filasReceta(ed, prrBaseMp(), plu => costosDeDetalle(prr.det).get(plu));
  const baseDef = prrBaseDef(), rend = rindeEfectivo(ed, baseDef, filas), merma = mermaEfectiva(ed, baseDef);
  const vivo = costoVivo(filas, rend, merma);
  const guardado = prr.det.recetas[id] ? prr.det.recetas[id].costoKg : null;
  return { ed, filas, rend, merma, vivo, mostrar: ed.sucio ? vivo.costoKg : guardado, esperaGuardado: ed.sucio && vivo.costoKg == null };
}

// ── Render ──────────────────────────────────────────────────────────────────────
const TAGS_ORIGEN = { heredada: '<span class="prr-tag">heredado</span>', sobrescrita: '<span class="prr-tag s">sobrescrito</span>', quitada: '<span class="prr-tag">quitado</span>' };
function htmlFilaReceta(f, ed, k) {
  const n = f.nombre ? `${esc(f.nombre)} <span class="text-gris tabular-nums">(${esc(f.plu)})</span>` : `<span class="tabular-nums">${esc(f.plu)}</span>`;
  const editable = f.origen === 'propia' || f.origen === 'sobrescrita';
  const campo = f.origen === 'propia' ? `data-f="cant" data-i="${f.i}"` : `data-f="sob" data-plu="${esc(f.plu)}"`;
  const cant = editable ? `<input class="prr-in num" ${campo} inputmode="decimal" value="${esc(f.cant)}" aria-label="Cantidad de ${esc(f.nombre || f.plu)}">`
    : `<input class="prr-in num" value="${esc(f.cant)}" readonly tabindex="-1" aria-label="Cantidad heredada de ${esc(f.nombre || f.plu)}">`;
  const nom = esc(f.nombre || f.plu), acc = (a, txt, cls = '') => `<button type="button" class="prr-lk ${cls}" data-a="${a}" data-plu="${esc(f.plu)}" data-i="${f.i ?? ''}" aria-label="${txt} ${nom}">${txt}</button>`;
  const acciones = {
    propia: acc('quitar', 'Quitar', 'peligro'), heredada: acc('sobrescribir', 'Sobrescribir') + acc('quitarHer', 'Quitar', 'peligro'),
    sobrescrita: acc('volver', 'Volver a base'), quitada: acc('restaurar', 'Restaurar'),
  }[f.origen];
  const baseNota = f.origen === 'sobrescrita' ? `<div class="prr-nom">base: ${esc(prrTxt(f.baseCant))}</div>` : '';
  return `<tr class="prr-${f.origen === 'propia' || f.origen === 'sobrescrita' ? 'propia' : f.origen}" data-plu="${esc(f.plu)}" data-origen="${f.origen}">
    <td><span class="prr-nombre-t">${n}</span>${TAGS_ORIGEN[f.origen] || ''}</td><td>${cant}${baseNota}</td><td>${esc(f.unidad)}</td>
    <td class="num" data-c="costo">${f.costoUnit != null ? fmtMoney(f.costoUnit) : '—'}</td>
    <td class="num" data-c="imp">${f.origen === 'quitada' ? '—' : f.importe != null ? fmtMoney(f.importe) : '—'}</td><td class="acc">${acciones}</td></tr>`;
}
function htmlEditorReceta(id) {
  const c = prrCalculo(id), ed = c.ed, est = estructuraProducto(prr.det);
  const usan = presentacionesQueUsan(prr.det, id);
  const hereda = ed.esVar ? (k, v) => `placeholder="${v != null ? 'hereda: ' + esc(prrTxt(v)) : 'hereda'}"` : () => '';
  const rendPh = ed.esVar ? `placeholder="${c.rend != null ? 'por defecto: ' + esc(prrTxt(Math.round(c.rend * 1000) / 1000)) : 'hereda'}"` : 'placeholder="ej. 104"';
  const nHer = ed.esVar ? poContar(c.filas) : 0, ocultar = nHer > 0 && poLeer(PO_CLAVE_RECETA); // sólo visual: c.filas sigue completo
  const filas = poVisibles(c.filas, ocultar).map(f => htmlFilaReceta(f, ed)).join('') + poHtmlResumen(nHer, ocultar, 6);
  const vacio = !c.filas.length ? `<tr><td colspan="6" class="prr-vacio">${ed.esVar ? 'Sin filas: heredá de la base o agregá un ingrediente propio.' : 'Todavía no hay ingredientes: buscá uno en SIGA para empezar.'}</td></tr>` : '';
  const textoBorrar = prrTextoBorrar(ed);
  return `<div class="prr-caja" data-receta="${esc(id)}">
    <div class="prr-campos">
      <label>Nombre<input class="prr-in" style="width:15rem" data-f="nombre" value="${esc(ed.nombre)}" maxlength="60"></label>
      <label>Rinde (kg por tanda)<input class="prr-in num" style="width:8rem" data-f="rend" inputmode="decimal" value="${esc(ed.rend)}" ${rendPh}></label>
      <label>Merma global (%)<input class="prr-in num" style="width:7rem" data-f="merma" inputmode="decimal" value="${esc(ed.merma)}" ${hereda('merma', prrBaseDef() && prrBaseDef().mermaPct)} ${ed.esVar ? '' : 'placeholder="0"'}></label>
      <div class="prr-vivo" aria-live="polite">Costo por kg ${ed.sucio ? '(en vivo)' : ''}<b id="prrCostoKg">${c.mostrar != null ? '$ ' + fmtMoney(c.mostrar) : '—'}</b>
        <span id="prrCostoNota">${c.esperaGuardado ? 'Falta costo de algún ingrediente: se calcula al guardar' : ''}</span></div></div>
    <div id="prrAvisoRec"></div>
    <div class="prr-barra">${htmlBuscadorSiga('prrBusca', ed.esVar ? 'Agregar ingrediente propio (PLU o nombre de SIGA)…' : 'Agregar ingrediente (PLU o nombre de SIGA)…')}
      ${htmlImportarSiga()}
      <span class="ml-auto flex gap-2"><button type="button" class="${btnCls}" id="prrDescartar"${ed.sucio ? '' : ' disabled'}>Descartar cambios</button>
        <button type="button" class="${btnPrim}" id="prrGuardarRec"${ed.sucio ? '' : ' disabled'}>Guardar receta</button></span></div>
    ${htmlImportarPanel()}
    ${poHtmlControl(nHer, ocultar)}
    <table class="prr-t"><caption class="sr-only">Ingredientes de ${esc(ed.nombre)}</caption>
      <thead><tr><th>Ingrediente</th><th class="num" style="width:7.5rem">Cantidad</th><th style="width:3.5rem">Unidad</th><th class="num">$ / un</th><th class="num">Subtotal</th><th><span class="sr-only">Acciones</span></th></tr></thead>
      <tbody id="prrFilasRec">${filas}${vacio}</tbody></table>
    <div class="prr-pie"><span>Presentaciones que la usan: <b class="tabular-nums text-ink">${usan}</b>${usan ? ` · <a class="prr-lk" href="#produccion/${esc(encodeURIComponent(prr.id))}">verlas</a>` : ''}</span>
      ${textoBorrar ? `<button type="button" class="prr-lk peligro ml-auto" id="prrBorrarRec">${textoBorrar}</button>` : ''}</div></div>`;
}

// Actualiza importes y costo sin repintar (el foco queda en el campo que se está tipeando).
function prrActualizarVivo(id) {
  const c = prrCalculo(id);
  const trs = [...document.querySelectorAll('#prrFilasRec tr[data-plu]')]; // con heredadas ocultas no coinciden por posición: se emparejan por PLU
  poEmparejar(c.filas, trs.map(t => t.dataset.plu)).forEach((f, i) => {
    const tr = trs[i];
    if (!f) return;
    tr.querySelector('[data-c=imp]').textContent = f.origen === 'quitada' ? '—' : f.importe != null ? fmtMoney(f.importe) : '—';
  });
  $prr('prrCostoKg').textContent = c.mostrar != null ? '$ ' + fmtMoney(c.mostrar) : '—';
  $prr('prrCostoNota').textContent = c.esperaGuardado ? 'Falta costo de algún ingrediente: se calcula al guardar' : '';
  $prr('prrGuardarRec').disabled = $prr('prrDescartar').disabled = !c.ed.sucio;
  prrMarcarSucio();
}
const prrCambio = (ed, fn) => { fn(ed); ed.sucio = true; };

function conectarEditorReceta(id) {
  const raiz = document.querySelector(`[data-receta="${CSS.escape(id)}"]`), ed = prrEdDe(id);
  const repintar = foco => { $prr('prrPanel').innerHTML = htmlEditorReceta(id); conectarEditorReceta(id); prrMarcarSucio(); if (foco) { const e = $prr('prrPanel').querySelector(foco); if (e) e.focus(); } };
  raiz.addEventListener('input', e => {
    const f = e.target.dataset.f;
    if (!f) return;
    prrCambio(ed, () => {
      if (f === 'nombre' || f === 'rend' || f === 'merma') ed[f] = e.target.value;
      else if (f === 'cant') ed.items[Number(e.target.dataset.i)].cant = e.target.value;
      else if (f === 'sob') ed.sob[e.target.dataset.plu] = e.target.value;
    });
    prrActualizarVivo(id);
  });
  raiz.addEventListener('click', e => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const plu = b.dataset.plu, a = b.dataset.a;
    const baseCant = () => (prrBaseMp().find(m => String(m.plu) === plu) || {}).cantidad;
    prrCambio(ed, () => {
      if (a === 'quitar') ed.items = ed.items.filter((_, i) => i !== Number(b.dataset.i));
      else if (a === 'sobrescribir') ed.sob = { ...ed.sob, [plu]: prrTxt(baseCant()) };
      else if (a === 'volver') { const { [plu]: _x, ...resto } = ed.sob; ed.sob = resto; }
      else if (a === 'quitarHer') { const { [plu]: _x, ...resto } = ed.sob; ed.sob = resto; ed.quita = [...ed.quita, plu]; }
      else if (a === 'restaurar') ed.quita = ed.quita.filter(k => k !== plu);
    });
    repintar(a === 'sobrescribir' ? `[data-f=sob][data-plu="${CSS.escape(plu)}"]` : null);
  });
  conectarBuscadorSiga('prrBusca', ({ plu, nombre }) => {
    const hay = ed.items.some(it => it.plu === plu) || (ed.esVar && prrBaseMp().some(m => String(m.plu) === plu));
    if (hay) { avisar(`El PLU ${plu} ya está en la receta${ed.esVar ? ' (o la hereda de la base: sobrescribila en vez de agregarla)' : ''}.`); return; }
    prrCambio(ed, () => { ed.items = [...ed.items, { plu, cant: '', unidad: 'kg', nombre }]; });
    repintar(`[data-f=cant][data-i="${ed.items.length - 1}"]`);
  });
  conectarImportarSiga(id, ed, repintar);
  poConectar(raiz, PO_CLAVE_RECETA, repintar);
  $prr('prrGuardarRec').onclick = () => prrGuardarReceta(id);
  $prr('prrDescartar').onclick = () => { delete prr.eds[id]; $prr('prrPanel').innerHTML = htmlEditorReceta(id); conectarEditorReceta(id); prrMarcarSucio(); };
  const borrar = $prr('prrBorrarRec');
  if (borrar) borrar.onclick = () => prrBorrarReceta(id);
}

// ── Guardado ────────────────────────────────────────────────────────────────────
function prrAvisoRec(texto, crit = true) { const a = $prr('prrAvisoRec'); if (a) a.innerHTML = texto ? `<div class="prr-aviso${crit ? ' crit' : ''}" role="alert">${esc(texto)}</div>` : ''; }
async function prrGuardarReceta(id) {
  const ed = prr.eds[id], est = estructuraProducto(prr.det);
  const msg = errorReceta(ed);
  if (msg) { prrAvisoRec(msg); return; }
  const btn = $prr('prrGuardarRec');
  btn.disabled = true;
  const r = await prrPedir('PUT', urlProd(prr.id, '/recetas/' + encodeURIComponent(id)), bodyReceta2(ed, est.baseId, prrBaseMp(), prrActualizado()));
  if (r.ok) {
    delete prr.eds[id];
    if (ed.nueva) { prr.tab = id; const { [id]: _b, ...resto } = prr.borradores; prr.borradores = resto; }
    await prrRecargarProducto();
    avisoExito('Receta guardada');
    return;
  }
  btn.disabled = false;
  if (r.status === 409 && Array.isArray(r.datos.variantes)) { prrResolverHuerfanas(id, r.datos.variantes); return; }
  if (r.status === 409) { await avisar(`${r.datos.error}\nSe recarga el producto; tus cambios sin guardar de esta receta se descartan.`); delete prr.eds[id]; await prrRecargarProducto(); return; }
  prrAvisoRec(r.datos.error || 'No se pudo guardar la receta');
}
// La base quitó filas que variantes sobrescriben: ofrecer "convertir en fila propia" (la variante conserva su cantidad como
// extra) y reintentar la base, o cancelar sin tocar nada. Las variantes se reescriben desde lo guardado (no desde ediciones).
async function prrResolverHuerfanas(baseId, variantes) {
  const sucias = variantes.filter(v => prr.eds[v.id] && prr.eds[v.id].sucio);
  if (sucias.length) { await avisar(`Guardá o descartá primero los cambios de: ${sucias.map(v => v.nombre).join(', ')}.`); return; }
  const lista = variantes.map(v => `• ${v.nombre}: ${v.claves.join(', ')}`).join('\n');
  const ok = await confirmar(`La base ya no tiene filas que estas variedades sobrescribían:\n${lista}\n\n¿Convertirlas en filas propias de cada variedad (conservan su cantidad)? Cancelar deja todo como estaba.`, { textoOk: 'Convertir en fila propia' });
  if (!ok) return;
  const recetas = prr.det.definicion.recetas;
  let actualizado = prrActualizado();
  for (const v of variantes) {
    const def = recetas[v.id], sob = { ...(def.sobrescribe || {}) };
    const extras = [...(def.extras || [])];
    v.claves.forEach(k => {
      const b = (recetas[baseId].materiasPrimas || []).find(m => String(m.plu) === k);
      extras.push({ plu: k, cantidad: sob[k], unidad: (b && b.unidad) || 'kg' });
      delete sob[k];
    });
    const body = { nombre: def.nombre, varianteDe: baseId, extras, sobrescribe: sob, quita: def.quita || [], actualizado,
      ...(def.rendimientoKg != null ? { rendimientoKg: def.rendimientoKg } : {}), ...(def.mermaPct != null ? { mermaPct: def.mermaPct } : {}) };
    const r = await prrPedir('PUT', urlProd(prr.id, '/recetas/' + encodeURIComponent(v.id)), body);
    if (!r.ok) { await avisar(r.datos.error || 'No se pudo convertir la fila'); await prrRecargarProducto(); return; }
    actualizado = r.datos.actualizado;
    delete prr.eds[v.id];
  }
  await prrCargarDetalle();
  await prrGuardarReceta(baseId);
}
async function prrBorrarReceta(id) {
  const ed = prr.eds[id] || prrEdDe(id);
  if (ed.indep && ed.nueva) { // borrador nunca guardado: no hay nada que borrar en el server
    delete prr.eds[id]; delete prr.grids[id];
    const { [id]: _b, ...resto } = prr.borradores; prr.borradores = resto;
    prr.tab = estructuraProducto(prr.det).tabInicial;
    prrPintarLista(); prrPintarDerecha();
    return;
  }
  const usan = presentacionesQueUsan(prr.det, id), nom = ed.esVar || ed.indep ? 'la variedad' : 'la receta base';
  const aviso = usan ? `\n\nLa usan ${usan} código${usan === 1 ? '' : 's'}: no se puede eliminar hasta pasarlos a otra variedad.` : '';
  if (!(await confirmar(`¿Eliminar ${nom} “${ed.nombre}”? No se puede si la usan presentaciones${ed.esVar || ed.indep ? '' : ' o variedades'}.${aviso}`, { textoOk: 'Eliminar' }))) return;
  const r = await prrPedir('DELETE', urlProd(prr.id, '/recetas/' + encodeURIComponent(id)));
  if (!r.ok) { prrAvisoRec(r.datos.error || 'No se pudo eliminar'); return; }
  delete prr.eds[id]; delete prr.grids[id];
  prr.tab = null;
  await prrRecargarProducto();
  avisoExito(ed.indep ? 'Variedad eliminada' : 'Receta eliminada');
}

if (typeof module === 'object' && module.exports) {
  module.exports = { prrTextoBorrar, prrNum, filasReceta, rindeEfectivo, mermaEfectiva, costoVivo, errorReceta, bodyReceta2 };
}
