// ── Precios · Producción › Recetas: pestaña "Variedades" de la base (tabla panorama) ─────────────────────────────
// Script clásico, después de precios_prod_recetas.js. Una fila por variedad: qué cambia su receta respecto de la base
// (texto corto), cuántos códigos tiene (⚠ si falta algo), $/kg y "Abrir ›". "+ Nueva variedad" reusa el alta de variedad
// del editor (prrNuevaVariante). Todo sale de prr.det; no pide nada al server.

const VT_MAX_PARTES = 4;
const vtCant = (n, unidad) => `${String(n).replace('.', ',')} ${unidad || 'kg'}`;
// Texto de "Qué cambia vs. la base" desde la definición de la variedad. nombreDe(plu) y unidadDe(plu) los da el llamador.
// Ej.: "+ miel 8 kg · − azúcar · ~ harina 3 kg". Vacío de cambios → "Igual a la base".
function textoQueCambia(def, nombreDe = p => p, unidadDe = () => 'kg') {
  const d = def || {};
  const partes = [
    ...(d.extras || []).map(e => `+ ${nombreDe(String(e.plu))} ${vtCant(e.cantidad, e.unidad)}`),
    ...(d.quita || []).map(p => `− ${nombreDe(String(p))}`),
    ...Object.entries(d.sobrescribe || {}).filter(([k]) => !(d.quita || []).includes(k)).map(([k, v]) => `~ ${nombreDe(k)} ${vtCant(v, unidadDe(k))}`),
    ...(d.rendimientoKg != null ? [`rinde ${vtCant(d.rendimientoKg, 'kg')}`] : []),
    ...(d.mermaPct != null ? [`merma ${String(d.mermaPct).replace('.', ',')} %`] : []),
  ];
  if (!partes.length) return { corto: 'Igual a la base', completo: 'Igual a la base' };
  const corto = partes.length > VT_MAX_PARTES ? `${partes.slice(0, VT_MAX_PARTES).join(' · ')} · +${partes.length - VT_MAX_PARTES} más` : partes.join(' · ');
  return { corto, completo: partes.join(' · ') };
}

function htmlFilaVariedad2(v, det, costo, baseId) {
  const def = det.definicion.recetas[v.id] || {}, base = det.definicion.recetas[baseId] || {};
  const unidadDe = plu => ((base.materiasPrimas || []).find(m => String(m.plu) === plu) || {}).unidad || 'kg';
  const t = textoQueCambia(def, plu => (costo.get(plu) || {}).nombre || plu, unidadDe);
  const kg = (det.recetas[v.id] || {}).costoKg;
  const cod = v.motivos.length ? `<span class="prr-warn" title="${esc(v.motivos.join(' · '))}">${prrIcono('warn')}<span class="sr-only">${esc(v.motivos.join(', '))}</span></span>` : '';
  return `<tr><td class="font-bold" style="padding-top:8px">${esc(v.nombre)}</td>
    <td title="${esc(t.completo)}" style="padding-top:8px">${esc(t.corto)}</td>
    <td class="num"><span class="tabular-nums">${v.codigos}</span> ${cod}</td>
    <td class="num">${kg != null ? '$ ' + fmtMoney(kg) : '—'}</td>
    <td class="acc"><button type="button" class="prr-lk" data-abrir="${esc(v.id)}" aria-label="Abrir ${esc(v.nombre)}">Abrir ›</button></td></tr>`;
}

function htmlVariedadesTabla() {
  const est = estructuraProducto(prr.det), costo = costosDeDetalle(prr.det);
  const filas = est.variantes.map(v => htmlFilaVariedad2(v, prr.det, costo, est.baseId)).join('');
  return `<div class="prr-caja" data-variedades>
    <div class="prr-barra"><span class="text-sm text-gris">${est.variantes.length} variedad${est.variantes.length === 1 ? '' : 'es'} de ${esc(prr.det.definicion.nombre)}</span>
      <button type="button" class="${btnPrim} ml-auto" id="vtNueva"${est.baseId ? '' : ' disabled'}>+ Nueva variedad</button></div>
    <table class="prr-t"><caption class="sr-only">Variedades del producto y qué cambia cada una respecto de la base</caption>
      <thead><tr><th>Variedad</th><th>Qué cambia vs. la base</th><th class="num">Códigos</th><th class="num">$ / kg</th><th><span class="sr-only">Abrir</span></th></tr></thead>
      <tbody>${filas || `<tr><td colspan="5" class="prr-vacio"><span class="prr-vacio-acc">Sin variedades · hereda todo de la base <button type="button" class="${btnPrim}" data-nuevavar${est.baseId ? '' : ' disabled'}>+ Nueva variedad</button></span></td></tr>`}</tbody></table></div>`;
}
function conectarVariedadesTabla() {
  const raiz = document.querySelector('[data-variedades]');
  if (!raiz) return;
  $prr('vtNueva').onclick = prrNuevaVariante; // precios_prod_recetas.js
  raiz.addEventListener('click', e => {
    if (e.target.closest('[data-nuevavar]')) { prrNuevaVariante(); return; }
    const b = e.target.closest('[data-abrir]');
    if (b) prrElegirProducto(prr.id, { id: b.dataset.abrir, sub: 'receta' });
  });
}

if (typeof module === 'object' && module.exports) module.exports = { textoQueCambia };
