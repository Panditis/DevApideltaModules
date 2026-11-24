// ── Precios · Producción › Insumos: diálogo "Aplicar a los códigos que lo usan" ─────────────────────────────────────
// Script clásico. Puras (test/precios_prod_insumos_aplicar.test.js): piaBodySimulacion, piaBodyConfirmacion, piaProductosASellar,
// piaResumenCambios, piaTextoCambio, piaTextoOmitido, piaInterpretar, piaSelloDeRespuesta. UI: piaAplicar (usa esc, btnCls, btnPrim,
// campoCls de precios_comun/precios_produccion.js y prrPedir de precios_prod_recetas.js).
// Contrato: POST /api/precios/produccion/productos/:id/insumos/aplicar (docs/specs/2026-11-24-insumos-contrato-api.md, ruta 5).
//   Simulación (confirmar:false) → { simulacion:true, codigos, cambios:[{productoId,recetaId,plu,antes,despues,costoAntes,costoDespues}],
//   omitidos:[{id,recetaId,motivo}] }. Confirmar (confirmar:true + actualizados:{productoId:sello}) → { simulacion:false, codigos, guardados }.
//   409 = otro usuario cambió un producto (re-simular con sellos nuevos). 503 / status 0 = reintentable, no se escribió nada.
// Uso del host: piaAplicar({ productoId, recetaId, clase, que, plu, alcance, campos, alCerrar }) → Promise<{ aplicado }>.
//   Nada se escribe sin el botón "Confirmar y aplicar N códigos". alCerrar() se llama si se aplicó, para que el host recargue.

const PIA_API = '/api/precios/produccion/productos';
const PIA_CAMPOS = [['cantidad', 'Cantidad'], ['rol', 'Rol (envase, tapa, etiqueta)']];
const PIA_MOTIVOS = {
  'sobrescribe este insumo': 'sobrescribe este insumo (tiene su propio valor)',
  'tiene minutos propios': 'tiene minutos propios',
  'no tiene este insumo en su catálogo': 'no tiene este insumo en su catálogo',
  'sin minutos definidos': 'sin minutos definidos',
};

// ── Puras ───────────────────────────────────────────────────────────────────────
// Body de la simulación. recetaId solo con alcance 'variedad' en Con receta; plu y campos solo para insumos.
function piaBodySimulacion({ clase, que, plu, alcance, recetaId, campos }) {
  const b = { que, alcance, confirmar: false };
  if (que === 'insumo') {
    b.plu = String(plu);
    if (Array.isArray(campos) && campos.length) b.campos = campos.slice();
  }
  if (alcance === 'variedad' && clase !== 'envasado' && recetaId) b.recetaId = recetaId;
  return b;
}
// Body de confirmación: el de la simulación + confirmar:true + un sello por producto con cambios.
const piaBodyConfirmacion = (bodySim, sellos) => ({ ...bodySim, confirmar: true, actualizados: { ...sellos } });
// Productos distintos que aparecen en cambios (a cada uno hay que pedirle su sello).
const piaProductosASellar = cambios => [...new Set((cambios || []).map(c => c.productoId))];
// Sellos guardados al simular, recortados a los productos con cambios: es lo que se manda al confirmar (nunca sellos nuevos).
const piaSellosParaConfirmar = (cambios, sellos) => Object.fromEntries(piaProductosASellar(cambios).filter(id => sellos && sellos[id] != null).map(id => [id, sellos[id]]));
// Productos con cambios que no tienen sello guardado (la simulación vio un producto que no estaba al leer los sellos).
const piaProductosSinSello = (cambios, sellos) => piaProductosASellar(cambios).filter(id => !sellos || sellos[id] == null);
// Sello del producto a partir de GET productos/:id/insumos (200 sin error); null si no vino.
const piaSelloDeRespuesta = r => (r && r.ok && r.datos && typeof r.datos.actualizado === 'string' ? r.datos.actualizado : null);

// Δ% del costo; null si falta alguno o el de antes es 0.
function piaDeltaPct(antes, despues) {
  if (typeof antes !== 'number' || typeof despues !== 'number' || antes === 0) return null;
  return ((despues - antes) / antes) * 100;
}
const PIA_ETIQ = { cantidad: 'cantidad', rol: 'rol', minutos: 'min' };
const piaVal = v => (v == null ? '—' : String(v));
// "cantidad 1 → 2 · rol envase → tapa": solo los campos que cambian; sin diferencias → "sin cambios en el dato".
function piaTextoCambio(antes, despues) {
  const a = antes || {}, d = despues || {};
  const partes = Object.keys({ ...a, ...d }).filter(k => a[k] !== d[k] && PIA_ETIQ[k])
    .map(k => `${PIA_ETIQ[k]} ${piaVal(a[k])} → ${piaVal(d[k])}`);
  return partes.length ? partes.join(' · ') : 'sin cambios en el dato';
}
// Filas listas para pintar + resumen de costo (suma de los que tienen ambos costos).
function piaResumenCambios(cambios) {
  const filas = (cambios || []).map(c => ({
    productoId: c.productoId, recetaId: c.recetaId || null, plu: c.plu,
    texto: piaTextoCambio(c.antes, c.despues),
    costoAntes: c.costoAntes ?? null, costoDespues: c.costoDespues ?? null,
    deltaPct: piaDeltaPct(c.costoAntes, c.costoDespues),
  }));
  return { codigos: filas.length, filas };
}
// "Con miel: sobrescribe este insumo" (nombre = variedad si hay, si no el producto).
function piaTextoOmitido(o) {
  const quien = o.recetaId || o.id;
  return `${quien}: ${PIA_MOTIVOS[o.motivo] || o.motivo}`;
}
const piaTextoConflicto = productoId => `Otro usuario cambió ${productoId || 'un producto'}: recargá y volvé a simular`;

// Respuesta de prrPedir → { t, ... }. t: 'simulacion' | 'confirmado' | 'conflicto' | 'reintentar' | 'error'.
function piaInterpretar(r) {
  const d = (r && r.datos) || {}, status = r ? r.status : 0;
  if (status === 0 || status === 503) return { t: 'reintentar', msg: d.error || 'No se pudo completar, reintentá' };
  if (status === 409) return { t: 'conflicto', msg: piaTextoConflicto(d.productoId), productoId: d.productoId || null };
  if (d.error) return { t: 'error', msg: d.error };
  if (d.simulacion === true) return { t: 'simulacion', codigos: d.codigos ?? (d.cambios || []).length, cambios: d.cambios || [], omitidos: d.omitidos || [] };
  if (d.simulacion === false) return { t: 'confirmado', codigos: d.codigos ?? 0, guardados: d.guardados || [] };
  return { t: 'error', msg: status >= 400 ? `Error del servidor (${status})` : 'Respuesta inesperada del servidor' };
}

// ── UI ──────────────────────────────────────────────────────────────────────────
const piaFmtCosto = n => (n == null ? '—' : new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 }).format(n));
const piaFmtPct = p => (p == null ? '—' : `${p > 0 ? '+' : ''}${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 }).format(p)}%`);
const piaTitulo = (que, plu) => (que === 'minutos' ? 'Aplicar los minutos a los códigos' : `Aplicar el insumo ${plu} a los códigos que lo usan`);

function piaHtmlCampos(o, est) {
  if (o.que !== 'insumo') return '';
  return `<fieldset class="mb-3"><legend class="text-sm font-semibold mb-1">Qué aplicar</legend><div class="flex flex-wrap gap-x-5 gap-y-1">${
    PIA_CAMPOS.map(([k, t]) => `<label class="inline-flex items-center gap-2 text-sm"><input type="checkbox" class="accent-verde" data-campo="${k}"${est.campos.includes(k) ? ' checked' : ''}> ${esc(t)}</label>`).join('')
  }</div></fieldset>`;
}
function piaHtmlTabla(res) {
  const filas = res.filas.map(f => {
    const cls = f.deltaPct == null ? 'text-gris' : f.deltaPct > 0 ? 'text-crit' : f.deltaPct < 0 ? 'text-ok' : 'text-gris';
    return `<tr class="border-t border-borde"><td class="py-1.5 pr-3 tabular-nums"><b>${esc(f.plu)}</b> <span class="text-xs text-gris">${esc(f.recetaId ? `${f.productoId} › ${f.recetaId}` : f.productoId)}</span></td>
      <td class="py-1.5 pr-3">${esc(f.texto)}</td>
      <td class="py-1.5 pr-3 text-right tabular-nums whitespace-nowrap">${esc(piaFmtCosto(f.costoAntes))} → ${esc(piaFmtCosto(f.costoDespues))}</td>
      <td class="py-1.5 text-right tabular-nums font-semibold ${cls}">${esc(piaFmtPct(f.deltaPct))}</td></tr>`;
  }).join('');
  return `<div class="overflow-auto max-h-[40vh] border border-borde rounded-lg px-3"><table class="w-full text-sm">
    <thead class="text-left text-xs text-gris"><tr><th scope="col" class="py-1.5 pr-3">Código</th><th scope="col" class="py-1.5 pr-3">Cambio</th><th scope="col" class="py-1.5 pr-3 text-right">Costo</th><th scope="col" class="py-1.5 text-right">Δ%</th></tr></thead>
    <tbody>${filas}</tbody></table></div>`;
}
const piaHtmlOmitidos = om => (om.length ? `<details class="mt-3 text-sm"><summary class="cursor-pointer text-gris">${om.length} código${om.length === 1 ? '' : 's'} no se tocan</summary>
  <ul class="mt-1 list-disc pl-5 text-gris">${om.map(o => `<li>${esc(piaTextoOmitido(o))}</li>`).join('')}</ul></details>` : '');
const piaHtmlAviso = (msg, accion) => `<div role="alert" class="mt-3 p-3 rounded-lg bg-crit/10 text-crit text-sm flex items-center gap-3 flex-wrap"><span>${esc(msg)}</span>${
  accion ? `<button type="button" data-acc="${accion[0]}" class="${btnCls} ml-auto">${esc(accion[1])}</button>` : ''}</div>`;

// Cuerpo + pie según la fase. fase: 'cargando' | 'listo' | 'confirmar' | 'aplicando' | 'resultado'.
function piaHtmlDialogo(o, est) {
  const cerrar = `<button type="button" data-acc="cerrar" class="${btnCls}">Cerrar</button>`;
  let cuerpo = piaHtmlCampos(o, est), pie = cerrar;
  const sim = est.sim;
  if (est.fase === 'cargando' || est.fase === 'aplicando') {
    cuerpo += `<p class="p-6 text-center text-gris" role="status"><span class="spin"></span> ${est.fase === 'cargando' ? 'Simulando el cambio…' : 'Aplicando…'}</p>`;
    pie = est.fase === 'cargando' ? cerrar : '';
  } else if (est.fase === 'resultado') {
    cuerpo += `<p class="p-4 text-ok font-semibold" role="status">Se actualizaron ${est.codigos} código${est.codigos === 1 ? '' : 's'}.</p>`;
  } else if (sim) {
    const n = sim.codigos;
    const sinCampos = o.que === 'insumo' && !est.campos.length;
    cuerpo += n === 0
      ? '<p class="p-3 rounded-lg bg-gris/10 text-sm" role="status"><b>No cambia ningún código.</b> Nada para aplicar con esta selección.</p>'
      : `<p class="mb-2 text-sm" role="status"><b>Cambia ${n} código${n === 1 ? '' : 's'}.</b> Esto modifica el costo de esos códigos.</p>${piaHtmlTabla(piaResumenCambios(sim.cambios))}`;
    cuerpo += piaHtmlOmitidos(sim.omitidos);
    if (est.fase === 'confirmar') {
      cuerpo += `<div role="alertdialog" class="mt-3 p-3 rounded-lg bg-warn/10 text-sm"><b>Vas a cambiar los costos de ${n} código${n === 1 ? '' : 's'}.</b> Se guarda todo junto y no se puede deshacer desde acá.</div>`;
      pie = `<button type="button" data-acc="volver" class="${btnCls}">Volver</button><button type="button" data-acc="confirmar" class="${btnPrim}">Confirmar y aplicar ${n} código${n === 1 ? '' : 's'}</button>`;
    } else if (n > 0) {
      pie = `${cerrar}<button type="button" data-acc="aplicar" class="${btnPrim}"${sinCampos ? ' disabled' : ''}>Aplicar…</button>`;
    }
  }
  if (est.aviso) cuerpo += piaHtmlAviso(est.aviso.msg, est.aviso.accion);
  return { cuerpo, pie };
}

// Sellos de todos los productos con cambios: { ok:true, sellos } | { ok:false, r } con la primera respuesta fallida.
async function piaPedirSellos(ids) {
  const rs = await Promise.all(ids.map(id => prrPedir('GET', `${PIA_API}/${encodeURIComponent(id)}/insumos`)));
  const sellos = {};
  for (let i = 0; i < ids.length; i++) {
    const s = piaSelloDeRespuesta(rs[i]);
    if (s == null) return { ok: false, r: rs[i].ok ? { status: 200, ok: false, datos: { error: `No se pudo leer el sello de ${ids[i]}` } } : rs[i] };
    sellos[ids[i]] = s;
  }
  return { ok: true, sellos };
}

function piaAplicar(o) {
  return new Promise(resolve => {
    document.body.insertAdjacentHTML('beforeend', `<dialog class="rounded-xl border border-borde shadow-fluent p-0 w-[min(94vw,760px)] bg-card text-ink backdrop:bg-ink/40" aria-labelledby="piaTit">
      <div class="p-5"><h3 id="piaTit" class="font-disp text-lg font-bold mb-3"></h3><div class="pia-cuerpo"></div>
      <div class="pia-pie flex justify-end gap-2 mt-5"></div></div></dialog>`);
    const d = document.body.lastElementChild;
    d.querySelector('#piaTit').textContent = piaTitulo(o.que, o.plu);
    const est = { fase: 'cargando', campos: o.campos && o.campos.length ? o.campos.slice() : PIA_CAMPOS.map(c => c[0]), sim: null, aviso: null, codigos: 0 };
    let seq = 0, aplicado = false;

    const pintar = () => {
      const { cuerpo, pie } = piaHtmlDialogo(o, est);
      d.querySelector('.pia-cuerpo').innerHTML = cuerpo;
      d.querySelector('.pia-pie').innerHTML = pie;
      const f = d.querySelector('.pia-pie [data-acc]:last-child') || d.querySelector('[data-acc]');
      if (f && est.fase !== 'cargando') f.focus();
    };
    const bodySim = () => piaBodySimulacion({ ...o, campos: est.campos });
    const url = `${PIA_API}/${encodeURIComponent(o.productoId)}/insumos/aplicar`;

    // Sellos ANTES de la simulación que se muestra: descubre los productos con una simulación previa, lee sus sellos y re-simula.
    // Si el server cambia entre medio, la confirmación con estos sellos da 409 en vez de aplicar algo que el usuario no vio.
    async function simularConSellos() {
      const previa = piaInterpretar(await prrPedir('POST', url, bodySim()));
      if (previa.t !== 'simulacion') return { t: previa };
      const ids = piaProductosASellar(previa.cambios);
      const s = ids.length ? await piaPedirSellos(ids) : { ok: true, sellos: {} };
      if (!s.ok) return { t: piaInterpretar(s.r) };
      const t = piaInterpretar(await prrPedir('POST', url, bodySim()));
      if (t.t !== 'simulacion') return { t };
      if (piaProductosSinSello(t.cambios, s.sellos).length) return { t: { t: 'conflicto', msg: piaTextoConflicto(null) } };
      return { t, sellos: s.sellos };
    }
    async function simular() {
      const mi = ++seq;
      est.fase = 'cargando'; est.aviso = null; pintar();
      const { t, sellos } = await simularConSellos();
      if (mi !== seq) return;
      if (t.t === 'simulacion') { est.sim = t; est.sellos = sellos; est.fase = 'listo'; }
      else {
        est.sim = null; est.sellos = null; est.fase = 'listo';
        est.aviso = { msg: t.msg, accion: t.t === 'error' ? null : ['simular', t.t === 'conflicto' ? 'Volver a simular' : 'Reintentar'] };
      }
      pintar();
    }
    async function confirmar() {
      est.fase = 'aplicando'; est.aviso = null; pintar();
      const t = piaInterpretar(await prrPedir('POST', url, piaBodyConfirmacion(bodySim(), piaSellosParaConfirmar(est.sim.cambios, est.sellos))));
      if (t.t === 'confirmado') { aplicado = true; est.codigos = t.codigos; est.fase = 'resultado'; est.aviso = null; pintar(); return; }
      est.fase = 'listo'; // nunca quedar trabado: se vuelve a la simulación con el aviso y su acción
      est.aviso = { msg: t.msg, accion: t.t === 'error' ? ['simular', 'Volver a simular'] : ['confirmar-de-nuevo', t.t === 'conflicto' ? 'Volver a simular' : 'Reintentar'] };
      if (t.t === 'conflicto') est.aviso.accion = ['simular', 'Volver a simular'];
      pintar();
    }

    d.addEventListener('click', e => {
      const b = e.target.closest('[data-acc]');
      if (!b) return;
      const acc = b.dataset.acc;
      if (acc === 'cerrar') d.close();
      else if (acc === 'simular') simular();
      else if (acc === 'aplicar') { est.fase = 'confirmar'; est.aviso = null; pintar(); }
      else if (acc === 'volver') { est.fase = 'listo'; pintar(); }
      else if (acc === 'confirmar') confirmar();
      else if (acc === 'confirmar-de-nuevo') { est.fase = 'confirmar'; pintar(); confirmar(); }
    });
    d.addEventListener('change', e => {
      const k = e.target.dataset && e.target.dataset.campo;
      if (!k) return;
      est.campos = [...d.querySelectorAll('[data-campo]')].filter(c => c.checked).map(c => c.dataset.campo);
      if (est.campos.length) simular();
      else { est.aviso = { msg: 'Elegí al menos un campo para aplicar', accion: null }; if (est.sim) est.sim = { ...est.sim, codigos: 0, cambios: [] }; pintar(); }
    });
    // Esc cierra solo este diálogo (el cancel nativo), salvo mientras se escribe.
    d.addEventListener('keydown', e => { if (e.key === 'Escape') e.stopPropagation(); });
    d.addEventListener('cancel', e => { if (est.fase === 'aplicando') e.preventDefault(); });
    d.addEventListener('close', () => {
      d.remove();
      if (aplicado && typeof o.alCerrar === 'function') o.alCerrar();
      resolve({ aplicado });
    }, { once: true });

    d.showModal();
    simular();
  });
}

if (typeof module === 'object' && module.exports) module.exports = { piaBodySimulacion, piaBodyConfirmacion, piaProductosASellar, piaSellosParaConfirmar, piaProductosSinSello, piaSelloDeRespuesta, piaDeltaPct, piaTextoCambio, piaResumenCambios, piaTextoOmitido, piaInterpretar, piaTextoConflicto };
