// ── Precios · listados: mayorista (Fraccionado y Producción) y base compartida ──
// Script clásico, se carga ANTES de precios_listados.js (comparte su scope global). Parte de precios_listados.js movida para no pasar de 800 líneas.
// Globales que usa: esc (precios_comun.js). Define para precios_listados.js: ESC_LST, BADGE_ACT_LST, PESOS_LST, PCT_LST, TIPO_MAY_LST, tipoMayLst, htmlBadgeMayoristaLst, etc.
const ESC_LST = typeof module === 'object' && module.exports ? require('./precios_comun.js').esc : esc;
const BADGE_ACT_LST ='ml-1 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-ink/10 text-ink whitespace-nowrap';
// Presentaciones mayoristas (Fraccionado, p.mayorista / p.mayoristaOrigen: 'peso' | 'manual' | null / p.mayoristaTipo: 'pack' | 'bulto' | null; OJO:
// fila.mayoristas[] plural es el pack/bulto vinculado, otra cosa). Badge "Mayorista · Pack|Bulto" con el origen en el tooltip, y, sólo con permiso de
// Configuración (.solo-config), control segmentado Minorista | Mayorista · Pack | Mayorista · Bulto y "Volver a automático"
// (PUT config/…/fraccionado/mayorista { porPlu: { [plu]: false | 'pack' | 'bulto' | null } }).
const TXT_ORIGEN_MAY_LST = origen => (origen === 'manual' ? 'Marcada a mano' : origen === 'peso' ? 'Por peso' : '');
// Aviso del export (GET …/esquema/export → omitidosMayorista): las mayoristas con precio sin IVA no tienen lista de SIGA todavía.
const textoOmitidosMayoristaLst = n => `${n} presentaciones mayoristas no se exportaron: precio sin IVA, falta definir a qué lista de SIGA va.`;
const TIPO_MAY_LST = { pack: 'Pack', bulto: 'Bulto' };
// Tipo efectivo de una presentación mayorista (sin dato = bulto, el default); null si es minorista.
const tipoMayLst = p => (p && p.mayorista === true ? (p.mayoristaTipo === 'pack' ? 'pack' : 'bulto') : null);
// Regla del server: un granel con exactamente 2 mayoristas sin tipo a mano → la de menor peso es pack, la mayor bulto (p.mayoristaTipoOrigen === 'regla').
const AYUDA_REGLA_MAY = 'Si un granel tiene 2 presentaciones mayoristas, la de menor peso es pack y la mayor es bulto (salvo que marques el tipo a mano).';
const textoReglaMayLst = p => (p && p.mayorista === true && p.mayoristaTipoOrigen === 'regla'
  ? `Tipo por regla: ${tipoMayLst(p) === 'pack' ? 'menor de 2 mayoristas del granel → pack' : 'mayor de 2 → bulto'}` : '');
const htmlBadgeMayoristaLst = p => (p.mayorista === true
  ? ` <span class="${BADGE_ACT_LST}" title="${ESC_LST([TXT_ORIGEN_MAY_LST(p.mayoristaOrigen) || 'Mayorista', textoReglaMayLst(p)].filter(Boolean).join('. '))}">Mayorista · ${TIPO_MAY_LST[tipoMayLst(p)]}</span>` : '');
// Las tres opciones del control (pressed = estado efectivo) y, si la marca es manual, volver a automático. null = sin control (sin PLU).
const OPCIONES_MAY_LST = [{ texto: 'Minorista', valor: false }, { texto: 'Mayorista · Pack', valor: 'pack' }, { texto: 'Mayorista · Bulto', valor: 'bulto' }];
function accionesMayoristaLst(p) {
  if (p.plu == null) return null;
  const actual = tipoMayLst(p) || false;
  return [...OPCIONES_MAY_LST.map(o => ({ ...o, pressed: o.valor === actual })), ...(p.mayoristaOrigen === 'manual' ? [{ texto: 'Volver a automático', valor: null, pressed: false }] : [])];
}
function htmlAccionMayoristaLst(p) {
  const acciones = accionesMayoristaLst(p);
  if (!acciones) return '';
  const plu = ESC_LST(p.plu), nom = ESC_LST(p.nombre), cls = 'whitespace-nowrap px-2 py-0.5 rounded border border-borde text-xs font-semibold';
  const btn = a => `<button type="button" class="lst-may ${cls} ${a.pressed ? 'bg-ink text-white' : 'hover:bg-white'}" data-plu="${plu}" data-valor="${ESC_LST(JSON.stringify(a.valor))}" ${a.valor === null ? '' : `aria-pressed="${a.pressed}" `}aria-label="${a.texto}: ${nom}">${a.texto}</button>`;
  return `<span class="solo-config inline-flex flex-wrap items-center gap-1 ml-2 align-middle font-normal">`
    + acciones.map(btn).join('')
    + `<span class="lst-may-msg text-xs text-crit" role="alert"></span></span>`;
}
// Detalle del precio mayorista junto al sugerido. Para una presentación mayorista con descuento el sugerido (m.precio) es el precio SIN IVA $/kg del tipo
// elegido (Pack s/IVA o Bulto s/IVA; Δ%, estado y margen ya vienen contra él); el otro tipo (c/IVA) y minoristaOriginal (el minorista de antes, con IVA) son
// datos informativos. Mayorista sin esos campos = margen fijo del producto (sin descuento). null = no es mayorista o la fuente no tiene precio.
const PESOS_LST = n => '$ ' + new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 }).format(n);
const PCT_LST = n => new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 }).format(n) + ' %';
const TXT_MARGEN_FIJO_LST = 'Margen fijo del producto: sin descuento mayorista';
function detalleMayoristaLst(p, s) {
  if (!p || p.mayorista !== true || !s || s.error || !s.minorista) return null;
  const m = s.minorista, pack = m.pack || null, bulto = m.bulto || null;
  if (m.minoristaOriginal == null && !pack && !bulto) return { fijo: true, titulo: TXT_MARGEN_FIJO_LST };
  const tipo = m.tipoMayorista === 'pack' || m.tipoMayorista === 'bulto' ? m.tipoMayorista : tipoMayLst(p);
  const marg = (txt, x) => (x && x.margenPct != null ? `${txt} ${PCT_LST(x.margenPct)}` : '');
  const titulo = [`Precio sugerido = ${tipo} SIN IVA`, [marg('Margen efectivo del bulto', bulto), marg('pack', pack)].filter(Boolean).join(' · ')].filter(Boolean).join('. ');
  const otro = tipo === 'pack' ? bulto : pack;
  return { fijo: false, tipo, etiqueta: `${TIPO_MAY_LST[tipo]} s/IVA`, antes: m.minoristaOriginal ?? null, packIva: pack ? pack.conIva : null, packNeto: pack ? pack.neto : null, bultoIva: bulto ? bulto.conIva : null,
    otroEtiqueta: tipo === 'pack' ? 'Bulto' : 'Pack', otroIva: otro ? otro.conIva : null, titulo };
}
function htmlDetalleMayoristaLst(p, s) {
  const d = detalleMayoristaLst(p, s);
  if (!d) return '';
  const cls = 'text-[11px] text-gris font-normal whitespace-nowrap';
  if (d.fijo) return `<div class="${cls}" title="${ESC_LST(d.titulo)}">margen fijo · sin dto. mayorista</div>`;
  const otro = d.otroIva == null ? '' : ` · ${d.otroEtiqueta} ${PESOS_LST(d.otroIva)} c/IVA`, antes = d.antes == null ? '' : ` · antes <s>${PESOS_LST(d.antes)}</s>`;
  return `<div class="${cls}" title="${ESC_LST(d.titulo)}"><span class="font-semibold text-ink/70">${d.etiqueta}</span>${otro}${antes}</div>`;
}
// Producción (spec 2026-11-24): fila con `mayorista` (insignia de htmlBadgeMayoristaLst, que lee mayorista/mayoristaTipo) y sugerido SIN IVA
// (s.minorista = { sinIva, tipoMayorista, vigenteNeto }; Δ% y estado ya vienen contra vigenteNeto). null = no es mayorista o no hay precio.
function detalleSinIvaProdLst(f, s) {
  const m = f && f.mayorista === true && s && !s.error ? s.minorista : null;
  if (!m || m.sinIva !== true) return null;
  const tipo = m.tipoMayorista === 'pack' || m.tipoMayorista === 'bulto' ? m.tipoMayorista : tipoMayLst(f);
  return { tipo, etiqueta: `${TIPO_MAY_LST[tipo]} s/IVA`, vigenteNeto: m.vigenteNeto ?? null,
    titulo: `Precio sugerido mayorista (${tipo}) SIN IVA. El Δ% se compara contra el vigente neto${m.vigenteNeto == null ? '' : ` (${PESOS_LST(m.vigenteNeto)})`}` };
}
// Nota del piso (fila NO mayorista): sus Pack/Bulto vinculados subieron al piso $/kg de la bolsa mayorista de la variedad. '' = ninguno.
function notaPisoProdLst(f) {
  if (f && f.mayorista === true) return '';
  const sug = (((f || {}).sugeridos || {}).sistema || {}).mayoristas;
  const con = (Array.isArray(sug) ? sug : []).filter(v => v && v.pisoAplicado === true && v.pisoKg != null);
  if (!con.length) return '';
  const txt = con.map(v => `${v.tipo ? (TIPO_MAY_LST[v.tipo] || v.tipo) + ' ' : ''}${v.plu ?? ''}`.trim()).filter(Boolean).join(', ');
  return `piso aplicado: ${PESOS_LST(con[0].pisoKg)}/kg${txt ? ` (${txt})` : ''}`;
}
const htmlNotaPisoProdLst = f => { const t = notaPisoProdLst(f); return t ? `<div class="text-[11px] text-gris font-normal whitespace-nowrap" title="${ESC_LST(t)}. Los Pack/Bulto vinculados no bajan del precio por kg de la bolsa mayorista de la variedad.">${ESC_LST(t)}</div>` : ''; };
if (typeof module === 'object' && module.exports) module.exports = { ESC_LST, BADGE_ACT_LST, TXT_ORIGEN_MAY_LST, textoOmitidosMayoristaLst, TIPO_MAY_LST, tipoMayLst, AYUDA_REGLA_MAY, textoReglaMayLst, htmlBadgeMayoristaLst, OPCIONES_MAY_LST, accionesMayoristaLst, htmlAccionMayoristaLst, PESOS_LST, PCT_LST, TXT_MARGEN_FIJO_LST, detalleMayoristaLst, htmlDetalleMayoristaLst, detalleSinIvaProdLst, notaPisoProdLst, htmlNotaPisoProdLst };
