// ── Precios · Producción › Recetas (rediseño 2026-11-20, F1): master-detail ──────────────────────────────────────
// Script clásico, cargado después de precios_produccion.js (reusa esc, fmtMoney, fmtNum, getJson, urlProd, panelProd,
// avisar, confirmar, avisoExito, btnCls/btnPrim, normTxt). Reparto: este archivo = estado, estilos, pestañas ARIA y
// ruteo; precios_prod_lista.js = árbol; precios_prod_receta_editor.js = pestaña Receta; precios_prod_codigos_grilla.js =
// pestaña Códigos. Los costos SIEMPRE salen del server (GET productos/:id); sólo la vista previa en vivo recalcula.
// Entrada: rutearProduccion() → montarRecetasProd() para #produccion/recetas.

const prr = {
  lista: null, errorLista: null, q: '', id: null, det: null, cargandoDet: false, errorDet: null,
  tab: null, sub: 'receta', eds: {}, grids: {}, borradores: {}, clase: 'receta', abrir: null, // borradores { id: nombre }: variedades nuevas sin guardar (modo independiente)
  // clase 'envasado': lo maneja precios_prod_envasado.js con este mismo estado
};
const CLAVE_SUB_RECETAS = 'precios.produccion.recetas.sub';
const $prr = id => document.getElementById(id);

// ── Helpers puros ───────────────────────────────────────────────────────────────
// Códigos de un producto (los de una receta si se pasa recetaId; en Envasado, todos) con lo que hace falta para el punto ● del árbol.
function codigosDeDetalle(det, recetaId) {
  const pres = ((det && det.definicion) || {}).presentaciones || {}, costeadas = (det && det.presentaciones) || {};
  return Object.entries(pres).filter(([, p]) => recetaId === undefined || p.recetaId === recetaId).map(([plu, p]) => ({
    plu, sinSiga: /^n-/.test(plu), faltantes: ((costeadas[plu] || {}).faltantes || []).length, sinInsumos: Array.isArray(p.insumos) && p.insumos.length === 0,
  }));
}
// Regla del punto ●: motivos por los que a una variedad le falta algo ([] = completa). Pura.
function motivosFalta(codigos, recetaIncompleta = false) {
  const cuenta = (k, txt) => { const n = codigos.filter(k).length; return n ? `${n} código${n === 1 ? '' : 's'} ${txt}` : ''; };
  return [codigos.length ? '' : 'Sin códigos', cuenta(c => c.sinSiga, 'sin SIGA'), cuenta(c => c.sinInsumos, 'sin insumos'),
    cuenta(c => c.faltantes > 0, 'con costo incompleto'), recetaIncompleta ? 'Receta incompleta' : ''].filter(Boolean);
}
// Modo del producto: 'independiente' (cada variedad es una receta completa, sin base) o 'compartida' (ausente = todos los existentes).
const modoDeDetalle = det => (((det && det.definicion) || {}).modoRecetas === 'independiente' ? 'independiente' : 'compartida');
const TAB_INSUMOS_PRODUCTO = 'insumos-producto'; // independiente: la vista del catálogo de insumos y minutos hace de "baseTab"
// Estructura del producto abierto (ÚNICO punto que entiende el modo). Compartida: base + variedades (recetas con varianteDe).
// Independiente: sin base, toda receta es variedad. borradores = { id: nombre } de variedades nuevas sin guardar (independiente).
// tabInicial = pestaña que se abre por defecto.
function estructuraProducto(det, borradores = (typeof prr !== 'undefined' && prr.borradores) || {}) {
  const def = (det && det.definicion) || {};
  const rs = def.recetas || {}, costeadas = (det && det.recetas) || {};
  const indep = modoDeDetalle(det) === 'independiente';
  const faltan = id => ((costeadas[id] || {}).faltantes || []).length > 0;
  const baseId = indep ? null : Object.keys(rs).find(id => !rs[id].varianteDe) || null;
  const idsVar = indep ? [...Object.keys(rs), ...Object.keys(borradores).filter(id => !rs[id])] : Object.keys(rs).filter(id => rs[id].varianteDe);
  const variantes = idsVar.map(id => {
    const cods = codigosDeDetalle(det, id), motivos = motivosFalta(cods, faltan(id));
    return { id, nombre: (rs[id] || {}).nombre || borradores[id] || id, codigos: cods.length, motivos, falta: motivos.length > 0, sinCodigos: cods.length === 0, recetaIncompleta: faltan(id), borrador: !rs[id] };
  });
  const baseTab = indep ? TAB_INSUMOS_PRODUCTO : baseId || 'base';
  return { modo: indep ? 'independiente' : 'compartida', independiente: indep, puedeNuevaVariedad: indep || !!baseId, baseId, baseTab,
    tabInicial: indep && variantes.length ? variantes[0].id : baseTab, baseNombre: baseId ? rs[baseId].nombre : null,
    baseIncompleta: baseId ? faltan(baseId) : false, variantes };
}
// Cantidad de presentaciones que usan una receta (la base suma las de todas sus variedades).
function presentacionesQueUsan(det, recetaId) {
  const def = (det && det.definicion) || {}, rs = def.recetas || {};
  const ids = new Set([recetaId, ...Object.keys(rs).filter(k => rs[k].varianteDe === recetaId)]);
  return Object.values(def.presentaciones || {}).filter(p => ids.has(p.recetaId)).length;
}
// Mapa plu → { nombre, costoUnit } con todas las líneas costeadas que trajo el server.
function costosDeDetalle(det) {
  const m = new Map();
  Object.values((det && det.recetas) || {}).forEach(r => (r.componentes || []).forEach(c => {
    if (!m.has(String(c.plu)) || c.costoUnit != null) m.set(String(c.plu), { nombre: c.nombre || null, costoUnit: c.costoUnit ?? null });
  }));
  return m;
}
// Sub-pestañas: Con receta → base: Receta | Variedades | Insumos y MO; variedad: Receta | Códigos | Insumos. Una sub guardada que no
// aplica al nodo abierto cae a 'receta'.
// Independiente: la vista del producto (no variedad) es solo el catálogo de insumos y minutos; cada variedad: Receta | Códigos | Insumos.
const subsDe = (esVar, modo = 'compartida') => (esVar ? ['receta', 'codigos', 'insumos'] : modo === 'independiente' ? ['insumos'] : ['receta', 'variedades', 'insumos']);
const subValida = (sub, esVar, modo = 'compartida') => (subsDe(esVar, modo).includes(sub) ? sub : subsDe(esVar, modo)[0]);
const claveSiguiente = (claves, actual, paso) => claves[(claves.indexOf(actual) + paso + claves.length) % claves.length];
// Textos de orientación (puros). Nivel 1 = variedad (chips); nivel 2 = sección (pestañas) con su línea de ayuda.
const PRR_AYUDA = {
  receta: 'Ingredientes y rinde de esta variedad (lo heredado de la base se puede ocultar).',
  recetaBase: 'Ingredientes y rinde de la receta base; las variedades parten de acá.',
  codigos: 'Lo que se vende: cada código con su peso, insumos, pack y bulto.',
  insumos: 'Envases, tapas y mano de obra que usa esta variedad; parten de los de la base.',
  variedades: 'Todas las variedades que salen de esta receta base.',
  insumosBase: 'Catálogo de insumos y minutos de mano de obra del producto.',
  envCodigos: 'Cada código con su materia prima, envase, tapa y extras.',
  recetaIndep: 'Receta completa de esta variedad: ingredientes, rinde y merma.',
  insumosIndep: 'Envases, tapas y mano de obra que usa esta variedad; parten del catálogo del producto.',
  insumosProducto: 'Catálogo de insumos y minutos de mano de obra que comparten todas las variedades.',
};
const prrAyudaSub = (sub, esVar, clase = 'receta', modo = 'compartida') => {
  if (clase === 'envasado') return PRR_AYUDA.envCodigos;
  if (modo === 'independiente') {
    if (sub === 'receta') return PRR_AYUDA.recetaIndep;
    if (sub === 'insumos') return esVar ? PRR_AYUDA.insumosIndep : PRR_AYUDA.insumosProducto;
  }
  if (sub === 'receta') return esVar ? PRR_AYUDA.receta : PRR_AYUDA.recetaBase;
  if (sub === 'insumos') return esVar ? PRR_AYUDA.insumos : PRR_AYUDA.insumosBase;
  return PRR_AYUDA[sub] || '';
};
// Insignia del título: qué nivel se está viendo.
const prrNivel = (clase, esVar, modo = 'compartida') => (clase === 'envasado' ? (esVar ? 'Variedad' : 'Familia') : (esVar ? 'Variedad' : modo === 'independiente' ? 'Producto' : 'Receta base'));
// Chips de la fila de variedades: la base primero (rótulo "Receta base", sin contador) y luego cada variedad con su cantidad de códigos.
const prrChips = est => (est.independiente
  ? [...est.variantes.map(v => ({ id: v.id, rotulo: v.nombre, base: false, codigos: v.codigos, falta: v.falta, motivos: v.motivos })),
    { id: est.baseTab, rotulo: 'Insumos del producto', base: true, codigos: null, falta: false, motivos: [] }] // chip final: catálogo y minutos del producto
  : [{ id: est.baseTab, rotulo: 'Receta base', base: true, codigos: null, falta: est.baseIncompleta, motivos: est.baseIncompleta ? ['Receta incompleta'] : [] },
  ...est.variantes.map(v => ({ id: v.id, rotulo: v.nombre, base: false, codigos: v.codigos, falta: v.falta, motivos: v.motivos }))]);
// Pestañas de sección (n = contador entre paréntesis o null).
const prrSecciones = (esVar, nCod, nVar, modo = 'compartida') => (esVar
  ? [{ k: 'receta', txt: 'Receta', n: null }, { k: 'codigos', txt: 'Códigos', n: nCod }, { k: 'insumos', txt: 'Insumos', n: null }]
  : modo === 'independiente' ? [{ k: 'insumos', txt: 'Insumos del producto', n: null }]
  : [{ k: 'receta', txt: 'Receta', n: null }, { k: 'variedades', txt: 'Variedades', n: nVar }, { k: 'insumos', txt: 'Insumos y MO', n: null }]);

// ── Tokens de color (confinados a .prr / .prr-menu; el theme global no tiene variables) ──────────────────────────
// Cada parte de la composición (materia prima, envase, tapa, extras) y cada estado tiene color de texto/borde + tinte de fondo.
// test/precios_prod_contraste.test.js falla si un par baja de 4.5:1 (texto) o 3:1 (bordes de controles / color de parte).
const PRR_TOKENS = {
  blanco: '#ffffff', ink: '#242423', muted: '#4b4f43', borde: '#d0d4c8', 'borde-fuerte': '#7d8473', verde: '#405936', 'fondo-cab': '#eaf0e3', hover: '#eef3e8', aviso: '#b86e00',
  producto: '#405936', 'producto-bg': '#e6eedf', mp: '#2b5a24', 'mp-bg': '#e2efdc', envase: '#1b5a9a', 'envase-bg': '#dfecf9', tapa: '#6a3b9e', 'tapa-bg': '#eee6f8',
  extra: '#8a4a00', 'extra-bg': '#fbe9cc', costo: '#3c4b59', 'costo-bg': '#e4e9ee', estado: '#3d4136', 'estado-bg': '#e9ebe4',
  ok: '#0e700e', 'ok-bg': '#e3f3e3', pend: '#6b4e00', 'pend-bg': '#fff2c2', cambio: '#8a3d00', 'cambio-bg': '#ffe0c2', falta: '#a4262c', 'falta-bg': '#fde7e9', sin: '#4b4f43', 'sin-bg': '#e9ebe4',
};
// Pares texto/fondo (mínimo 4.5:1) y color de borde sobre blanco (mínimo 3:1) que valida el test.
const PRR_PARES_TEXTO = [['ink', 'blanco'], ['muted', 'blanco'], ['ink', 'hover'], ['muted', 'hover'], ['blanco', 'verde'], ['verde', 'fondo-cab'], ['ink', 'fondo-cab'],
  ...['producto', 'mp', 'envase', 'tapa', 'extra', 'costo', 'estado', 'ok', 'pend', 'cambio', 'falta', 'sin'].map(k => [k, k + '-bg']), ['mp', 'blanco'], ['envase', 'blanco'], ['tapa', 'blanco'], ['extra', 'blanco'], ['falta', 'blanco']];
const PRR_PARES_BORDE = ['borde-fuerte', 'aviso', 'mp', 'envase', 'tapa', 'extra', 'costo', 'estado', 'ok', 'cambio', 'falta'].map(k => [k, 'blanco']);
// Tokens de espaciado por densidad (Cómoda por defecto; Compacta = la grilla apretada de antes). Se aplican a .prr y .prr[data-dens="compacta"].
const PRR_DENSIDAD = {
  comoda: { 'fila-alto': '48px', 'pad-x': '12px', 'pad-y': '11px', gap: '8px', 'cab-pad-y': '10px', 'cab-alto': '40px', 'g1-alto': '32px', fs: '14px', 'fs-cab': '12px', lh: '1.45', 'in-h': '36px', 'btn-h': '32px', 'chip-h': '32px', 'chip-pad': '6px 10px', 'nodo-alto': '36px' },
  compacta: { 'fila-alto': '36px', 'pad-x': '8px', 'pad-y': '4px', gap: '6px', 'cab-pad-y': '6px', 'cab-alto': '30px', 'g1-alto': '26px', fs: '13px', 'fs-cab': '11px', lh: '1.3', 'in-h': '28px', 'btn-h': '26px', 'chip-h': '24px', 'chip-pad': '1px 2px 1px 6px', 'nodo-alto': '32px' },
};
const prrDensidadVars = d => Object.entries(PRR_DENSIDAD[d] || PRR_DENSIDAD.comoda).map(([k, v]) => `--prr-${k}:${v}`).join(';');
const prrDensidadCss = () => `.prr{${prrDensidadVars('comoda')}}.prr[data-dens="compacta"]{${prrDensidadVars('compacta')}}`;
const prrDensidadValida = d => (d === 'compacta' ? 'compacta' : 'comoda');
const prrVarsCss = () => Object.entries(PRR_TOKENS).map(([k, v]) => `--prr-${k}:${v}`).join(';');

// ── Estilos (propios del master-detail; los tokens de color son --prr-*) ───────────
const CSS_PRR = `
.prr,.prr-menu{${prrVarsCss()}}
${prrDensidadCss()}
.prr{display:grid;grid-template-columns:minmax(250px,25%) minmax(0,1fr);gap:16px;align-items:start;color:var(--prr-ink)}
.prr-lista{position:sticky;top:calc(var(--pr-top) + 56px);max-height:calc(100vh - var(--pr-top) - 72px);overflow:auto;background:var(--prr-blanco);border:1px solid var(--prr-borde-fuerte);border-radius:12px;box-shadow:0 .3px .9px rgba(26,28,24,.1)}
.prr-lista-cab{position:sticky;top:0;z-index:2;background:var(--prr-fondo-cab);padding:8px;border-bottom:1px solid var(--prr-borde);display:flex;gap:6px}
.prr-nodo{display:flex;width:100%;align-items:center;gap:6px;padding:5px 10px;min-height:var(--prr-nodo-alto);font-size:14px;font-weight:700;text-align:left;color:var(--prr-ink);border-left:3px solid transparent;border-top:1px solid var(--prr-borde)}
.prr-nodo:hover{background:var(--prr-hover)}
.prr-nodo[aria-current="true"]{background:var(--prr-producto-bg);border-left-color:var(--prr-verde);color:var(--prr-verde)}
.prr-nodo.prr-var{padding-left:24px;font-size:13px;font-weight:400;border-top-color:transparent;border-left:3px solid var(--prr-borde);margin-left:10px;width:calc(100% - 10px)}
.prr-nodo.prr-var[aria-current="true"]{font-weight:700;border-left-color:var(--prr-verde)}
.prr-nodo .n{margin-left:auto;min-width:22px;padding:0 6px;text-align:center;border-radius:999px;border:1px solid var(--prr-borde-fuerte);background:var(--prr-blanco);font-size:11.5px;font-weight:600;color:var(--prr-muted);font-variant-numeric:tabular-nums}
.prr-punto{color:var(--prr-cambio);font-size:11px;line-height:1;margin-left:2px}
.prr-warn{display:inline-flex;align-items:center;gap:3px;color:var(--prr-cambio);font-size:11.5px;font-weight:600;white-space:nowrap}
.prr-vars{display:flex;align-items:center;gap:var(--prr-gap) 12px;flex-wrap:wrap;margin-bottom:12px}
.prr-rot-t{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--prr-muted)}
.prr-chips{display:flex;flex-wrap:wrap;gap:var(--prr-gap)}
.prr-chip,.prr-nueva{display:inline-flex;align-items:center;gap:6px;min-height:var(--prr-chip-h);padding:2px 12px;border:1px solid var(--prr-borde-fuerte);border-radius:999px;background:var(--prr-blanco);color:var(--prr-ink);font-size:13.5px}
.prr-chip:hover{background:var(--prr-hover);border-color:var(--prr-ink)}
.prr-chip[aria-selected="true"]{padding:1px 11px;border:2px solid var(--prr-verde);background:var(--prr-producto-bg);color:var(--prr-producto);font-weight:700}
.prr-chip-n{min-width:20px;padding:0 6px;text-align:center;border-radius:999px;border:1px solid var(--prr-borde-fuerte);background:var(--prr-blanco);font-size:11.5px;font-weight:600;color:var(--prr-muted);font-variant-numeric:tabular-nums}
.prr-nueva{border-style:dashed;color:var(--prr-verde);font-weight:600}
.prr-nueva:hover:not(:disabled){background:var(--prr-hover);border-color:var(--prr-verde)}
.prr-nueva:disabled{opacity:.45;cursor:not-allowed}
.prr-chip[data-sucio]::after,.prr-sec[data-sucio]::after{content:'';width:8px;height:8px;border-radius:50%;background:var(--prr-aviso)}
.prr-secs{display:flex;flex-wrap:wrap;gap:4px;border-bottom:1px solid var(--prr-borde-fuerte)}
.prr-sec{display:inline-flex;align-items:center;gap:6px;min-height:var(--prr-btn-h);padding:6px 14px;margin-bottom:-1px;border:1px solid transparent;border-bottom:3px solid transparent;border-radius:6px 6px 0 0;color:var(--prr-muted);font-size:14px;font-weight:600}
.prr-sec:hover{background:var(--prr-hover);color:var(--prr-ink)}
.prr-sec[aria-selected="true"]{background:var(--prr-blanco);border-color:var(--prr-borde-fuerte) var(--prr-borde-fuerte) var(--prr-verde);border-bottom-width:3px;color:var(--prr-verde);font-weight:700}
.prr-ayuda{margin:8px 0 10px;font-size:13px;color:var(--prr-muted)}
.prr-nivel{display:inline-flex;align-items:center;padding:1px 8px;border:1px solid var(--prr-borde-fuerte);border-radius:999px;background:var(--prr-estado-bg);color:var(--prr-estado);font-size:11.5px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;white-space:nowrap}
.prr-der-cab{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px}
.prr-der-cab h2{font-size:18px;font-weight:700;color:var(--prr-ink)}
.prr-h-pre{font-weight:400;color:var(--prr-muted)}
.prr-caja{background:var(--prr-blanco);border:1px solid var(--prr-borde-fuerte);border-radius:12px;box-shadow:0 1.6px 3.6px rgba(26,28,24,.13),0 .3px .9px rgba(26,28,24,.1)}
.prr-campos{display:flex;flex-wrap:wrap;gap:8px 20px;align-items:flex-end;padding:10px 12px;border-bottom:1px solid var(--prr-borde)}
.prr-campos label{display:flex;flex-direction:column;gap:2px;font-size:11.5px;color:var(--prr-muted)}
.prr-vivo{margin-left:auto;text-align:right;font-size:12px;color:var(--prr-muted)}
.prr-vivo b{display:block;font-size:20px;color:var(--prr-verde);font-variant-numeric:tabular-nums;line-height:1.1}
.prr-t{width:100%;border-collapse:separate;border-spacing:0;font-size:var(--prr-fs);line-height:var(--prr-lh)}
.prr-t th{position:sticky;top:calc(var(--pr-top) + 52px);z-index:2;background:var(--prr-fondo-cab);color:var(--prr-verde);font-size:var(--prr-fs-cab);font-weight:700;letter-spacing:.04em;text-transform:uppercase;padding:var(--prr-cab-pad-y) var(--prr-pad-x);height:var(--prr-cab-alto);border-bottom:1px solid var(--prr-borde-fuerte);white-space:nowrap;text-align:left}
.prr-t td{padding:var(--prr-pad-y) var(--prr-pad-x);border-bottom:1px solid var(--prr-borde);vertical-align:middle;height:var(--prr-fila-alto)}
.prr-t tbody tr:hover>td{background:var(--prr-hover)}
.prr-t .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.prr-t td.acc{white-space:nowrap;text-align:right}
.prr-t td.acc .prr-lk,.prr-t td.acc .prr-btn2{margin-left:4px}
.prr-in{width:100%;height:var(--prr-in-h);padding:0 10px;border:1px solid var(--prr-borde-fuerte);border-radius:6px;background:var(--prr-blanco);color:var(--prr-ink);font-size:var(--prr-fs);font-variant-numeric:tabular-nums}
.prr-in.num{text-align:right}
.prr-in:hover{border-color:var(--prr-ink)}
.prr-in:focus-visible{outline:2px solid var(--prr-verde);outline-offset:1px;box-shadow:0 0 0 3px var(--prr-producto-bg)}
.prr-in[aria-invalid="true"]{border-color:var(--prr-falta);background:var(--prr-falta-bg)}
.prr-in[readonly]{background:transparent;border-color:transparent;color:var(--prr-muted)}
.prr-in.vacio-req{border-color:var(--prr-aviso);border-width:2px}
.prr-falta{display:block;font-size:11px;font-weight:700;color:var(--prr-cambio);margin-top:1px}
.prr-err{font-size:11px;line-height:1.3;color:var(--prr-falta);margin-top:1px}
.prr-nom{font-size:12px;line-height:1.3;color:var(--prr-muted);margin-top:1px;overflow-wrap:anywhere}
.prr-nom.dos{font-size:var(--prr-fs);line-height:var(--prr-lh);margin-top:0;color:var(--prr-ink);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:normal}
.prr-heredado td{color:var(--prr-muted);background:rgba(92,95,82,.05)}
.prr-quitada td{color:var(--prr-muted)}
.prr-quitada .prr-nombre-t{text-decoration:line-through}
.prr-tag{display:inline-block;margin-left:6px;padding:0 6px;border-radius:999px;font-size:10.5px;font-weight:600;background:var(--prr-sin-bg);color:var(--prr-sin)}
.prr-tag.s{background:var(--prr-pend-bg);color:var(--prr-pend)}
.prr-lk{display:inline-flex;align-items:center;justify-content:center;min-height:var(--prr-btn-h);min-width:var(--prr-btn-h);font-size:13px;color:var(--prr-verde);font-weight:600;padding:4px 8px;border-radius:6px}
.prr-lk:hover{background:var(--prr-producto-bg);text-decoration:underline;text-underline-offset:2px}
.prr-lk.peligro{color:var(--prr-falta)}
.prr-btn2{display:inline-flex;align-items:center;gap:4px;padding:6px 12px;min-height:var(--prr-btn-h);border:1px solid var(--prr-borde-fuerte);border-radius:6px;background:var(--prr-blanco);font-size:13px;font-weight:600;color:var(--prr-ink);white-space:nowrap}
.prr-btn2:hover:not(:disabled){background:var(--prr-hover);border-color:var(--prr-verde)}
.prr-btn2:disabled{opacity:.45;cursor:not-allowed}
.prr .cfg-btn2{border-color:var(--prr-borde-fuerte)}
.prr-lk:focus-visible,.prr-nodo:focus-visible,.prr button:focus-visible,.prr a:focus-visible{outline:2px solid var(--prr-verde);outline-offset:2px}
.prr-pie{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 16px;border-top:1px solid var(--prr-borde);font-size:13px;color:var(--prr-muted)}
.prr-oh{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:var(--prr-verde);cursor:pointer;padding:6px 12px}.prr-oh input{accent-color:var(--prr-verde)}.prr-oh:focus-within{outline:2px solid var(--prr-verde);outline-offset:1px;border-radius:6px}.prr-oh-resumen td{font-size:12px;color:var(--prr-muted);font-style:italic;background:var(--prr-fondo-cab)}
.prr-barra{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 16px;border-bottom:1px solid var(--prr-borde)}
.prr-barra button,.prr-barra .cfg-btn2{min-height:var(--prr-btn-h);padding:6px 12px}
.prr-dens{display:inline-flex;border:1px solid var(--prr-borde-fuerte);border-radius:6px;overflow:hidden}
.prr-dens button{border:0;border-radius:0;font-size:13px;color:var(--prr-ink);background:var(--prr-blanco)}
.prr-dens button[aria-pressed="true"]{background:var(--prr-verde);color:var(--prr-blanco)}
.prr-aviso{margin:8px 12px;padding:8px 10px;border-radius:8px;font-size:12.5px;background:var(--prr-pend-bg);color:var(--prr-pend);border:1px solid var(--prr-aviso)}
.prr-aviso.crit{background:var(--prr-falta-bg);color:var(--prr-falta);border-color:var(--prr-falta)}
.prr-est,.prr-badge{display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:700;white-space:nowrap;padding:1px 8px 1px 6px;border-radius:999px;border:1px solid currentColor}
.prr-est.ok,.prr-badge.ok{color:var(--prr-ok);background:var(--prr-ok-bg)}
.prr-est.err,.prr-badge.faltantes{color:var(--prr-falta);background:var(--prr-falta-bg)}
.prr-est.chk,.prr-badge.sin-validar{color:var(--prr-pend);background:var(--prr-pend-bg)}
.prr-est.sin,.prr-badge.sin-siga{color:var(--prr-sin);background:var(--prr-sin-bg)}
.prr-badge.cambio{color:var(--prr-cambio);background:var(--prr-cambio-bg)}
.prr-est-det{display:block;max-width:10rem;margin-top:2px;font-size:11px;line-height:1.3;color:var(--prr-falta);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.prr-vacio{padding:40px 16px;text-align:center;color:var(--prr-muted);font-size:14px}
.prr-vacio-acc{display:inline-flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:center}
/* Resumen de estados sobre la grilla */
.prr-resumen{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 16px;background:var(--prr-fondo-cab);border-bottom:1px solid var(--prr-borde-fuerte);border-radius:12px 12px 0 0;font-size:13px;color:var(--prr-ink)}
.prr-resumen .sep{color:var(--prr-muted)}
.prr-resumen button{padding:4px 12px;min-height:var(--prr-btn-h);border:1px solid var(--prr-borde-fuerte);border-radius:999px;background:var(--prr-blanco);font-size:13px;font-weight:600;color:var(--prr-ink)}
.prr-resumen button:hover:not(:disabled){background:var(--prr-hover);border-color:var(--prr-verde)}
.prr-resumen button:disabled{color:var(--prr-muted);font-weight:400;cursor:default}
.prr-resumen button.falta:not(:disabled){color:var(--prr-falta);border-color:var(--prr-falta);background:var(--prr-falta-bg)}
.prr-resumen button.sin-validar:not(:disabled){color:var(--prr-pend);border-color:var(--prr-aviso);background:var(--prr-pend-bg)}
/* Códigos: una tarjeta por código (sin tabla, sin anchos fijos, sin scroll horizontal) */
.prct-top{position:sticky;top:calc(var(--pr-top) + 52px);z-index:5;background:var(--prr-blanco);border-radius:12px 12px 0 0;border-bottom:1px solid var(--prr-borde-fuerte)}
.prct-top .prr-barra{padding:8px 16px;border-bottom:1px solid var(--prr-borde)}
.prct-top .prr-resumen{padding:8px 16px;border-bottom:0;border-radius:0}
.prct-lista{padding:0 12px 12px}
.prct{--parte:var(--prr-borde-fuerte);display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"l1 acc" "l2 l2" "l3 l3";gap:var(--prr-gap) var(--prr-pad-x);align-items:start;margin-top:var(--prr-gap);padding:var(--prr-pad-y) var(--prr-pad-x);background:var(--prr-blanco);border:1px solid var(--prr-borde-fuerte);border-radius:10px;font-size:var(--prr-fs);line-height:var(--prr-lh)}
.prct:focus-within{border-color:var(--prr-verde);box-shadow:0 0 0 1px var(--prr-verde)}
.prct[data-est="err"]{border-color:var(--prr-falta);box-shadow:inset 4px 0 0 var(--prr-falta)}
.prct[data-est="aviso"]{border-color:var(--prr-aviso);box-shadow:inset 4px 0 0 var(--prr-aviso)}
.prct[data-sin]{border-style:dashed;background:var(--prr-fondo-cab)}
.prct-l1{grid-area:l1;display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--prr-gap) var(--prr-pad-x);min-width:0}
.prct-l2{grid-area:l2;min-width:0}
.prct-l3{grid-area:l3;display:flex;flex-wrap:wrap;align-items:flex-end;gap:var(--prr-gap) calc(var(--prr-pad-x) * 2);min-width:0}
.prct-acc{grid-area:acc;display:flex;align-items:flex-start;gap:var(--prr-gap)}
.prct-rot{display:block;margin-bottom:2px;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--prr-muted)}
.prct-c-plu{flex:0 0 8rem}.prct-c-nom{flex:1 1 9rem;min-width:0}.prct-c-kg{flex:0 0 6.5rem}.prct-c-costo{flex:0 0 6.5rem}.prct-c-est{flex:0 1 auto;min-width:0}
.prct-nom,.prct-costo{display:block;min-height:var(--prr-in-h);line-height:var(--prr-in-h);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--prr-ink)}
.prct-costo{font-variant-numeric:tabular-nums;font-weight:600}
.prct-est{display:flex;flex-direction:column;justify-content:center;min-height:var(--prr-in-h)}
.prct .prr-est-det{max-width:16rem}
.prct-comp{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--prr-gap) var(--prr-pad-x)}
.prct-sp{min-width:0;padding:6px var(--prr-gap) var(--prr-gap);border:1px solid var(--prr-borde);border-top:3px solid var(--parte);border-radius:6px;background:var(--prr-blanco)}
.prct-sp .prct-rot{margin:0;color:var(--parte)}
.prct-sp-cab{display:flex;align-items:center;justify-content:space-between;gap:var(--prr-gap);min-height:var(--prr-btn-h)}
.prct-up{min-width:var(--prr-btn-h);min-height:var(--prr-btn-h);border:1px solid var(--parte);border-radius:6px;background:var(--prr-blanco);color:var(--parte);font-size:15px;font-weight:700;line-height:1}
.prct-up:hover{background:var(--parte-bg)}
.prct-extras{flex:1 1 22rem}
.prct-chips-x{display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--prr-gap)}
.prct-busca-x{flex:1 1 11rem;min-width:11rem}
.prct-mo{flex:0 0 5.5rem}
.prct-pk{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-height:var(--prr-in-h);font-size:12.5px;color:var(--prr-ink)}
.prct-pk .prct-rot{display:inline;margin:0}
.prct-pk:has(#prcpEditor){flex-basis:100%}
.prct-pk-off{opacity:.85}
.prct-may{display:flex;align-items:center;gap:var(--prr-gap);min-height:var(--prr-in-h)}
.prct-may-sw{display:inline-flex;align-items:center;gap:6px;min-height:var(--prr-btn-h);cursor:pointer;font-size:13px;font-weight:600;color:var(--prr-ink)}
.prct-may-sw input{width:18px;height:18px;accent-color:var(--prr-ok)}
.prct-may-sw input:focus-visible{outline:2px solid var(--prr-verde);outline-offset:2px}
.prct-may-tipo{width:auto;min-width:6rem;padding:0 8px}
.prct-may-ins{display:inline-block;margin-top:2px;padding:1px 8px;border-radius:999px;background:var(--prr-ok-bg);color:var(--prr-ok);font-size:12px;font-weight:700;white-space:nowrap}
.prct-ins{display:flex;flex-wrap:wrap;gap:var(--prr-gap)}
.prct-tilde{display:inline-flex;align-items:center;gap:6px;min-height:var(--prr-btn-h);padding:2px 10px 2px 8px;border:1px solid var(--parte);border-left:4px solid var(--parte);border-radius:6px;background:var(--prr-blanco);cursor:pointer;font-size:13px;color:var(--prr-ink)}
.prct-tilde small{font-size:11px;color:var(--prr-muted)}
.prct-tilde input{width:18px;height:18px;accent-color:var(--prr-ok)}
.prct-tilde:has(input:checked){background:var(--prr-ok-bg)}
.prct-tilde:focus-within{outline:2px solid var(--prr-verde);outline-offset:1px}
.prct-menu{position:relative}
.prct-menu summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;min-width:var(--prr-btn-h);min-height:var(--prr-btn-h);border:1px solid var(--prr-borde-fuerte);border-radius:6px;background:var(--prr-blanco);font-size:18px;font-weight:700;line-height:1;color:var(--prr-ink)}
.prct-menu summary::-webkit-details-marker{display:none}
.prct-menu summary:hover{background:var(--prr-hover)}
.prct-menu-lista{position:absolute;right:0;top:calc(100% + 4px);z-index:6;min-width:9rem;display:flex;flex-direction:column;padding:4px;background:var(--prr-blanco);border:1px solid var(--prr-borde-fuerte);border-radius:8px;box-shadow:0 6px 14px rgba(26,28,24,.18)}
.prct-menu-lista button{min-height:var(--prr-btn-h);padding:4px 10px;border-radius:6px;font-size:13px;font-weight:600;text-align:left;color:var(--prr-ink)}
.prct-menu-lista button:hover{background:var(--prr-hover)}
.prct-menu-lista button.peligro{color:var(--prr-falta)}
.prct .p-mp,.prce-chip.p-mp{--parte:var(--prr-mp);--parte-bg:var(--prr-mp-bg)}
.prct .p-envase,.prce-chip.p-envase{--parte:var(--prr-envase);--parte-bg:var(--prr-envase-bg)}
.prct .p-tapa,.prce-chip.p-tapa{--parte:var(--prr-tapa);--parte-bg:var(--prr-tapa-bg)}
.prct .p-extra,.prce-chip.p-extra{--parte:var(--prr-extra);--parte-bg:var(--prr-extra-bg)}
@media (prefers-reduced-motion:reduce){.prr *{transition:none!important;animation:none!important}}
`;
function prrEstilos() {
  if ($prr('prrEstilos')) return;
  document.head.insertAdjacentHTML('beforeend', `<style id="prrEstilos">${CSS_PRR}</style>`);
}

// Íconos SVG (estado con forma además del color).
const PRR_ICONOS = {
  ok: '<path d="M5 12.5l4.5 4.5L19 7.5" />', err: '<path d="M6 6l12 12M18 6L6 18" />',
  sin: '<path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.5" />', chk: '<circle cx="12" cy="12" r="8" stroke-dasharray="4 3" />',
  warn: '<path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.5" />', off: '<circle cx="12" cy="12" r="8" /><path d="M6.5 17.5l11-11" />',
};
const prrIcono = (t, px = 14) => `<svg width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PRR_ICONOS[t]}</svg>`;

// ── API ─────────────────────────────────────────────────────────────────────────
// A diferencia de pedirJson, devuelve también el status y el cuerpo del error (409 con variantes, 200 con errores de lote).
const PRR_MSG_RED = 'No se pudo conectar con el servidor, reintentá';
async function prrPedir(method, url, body) {
  let r;
  try { r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch (e) { return { status: 0, ok: false, datos: { error: PRR_MSG_RED } }; } // sin red / server caído: nunca lanza, status 0
  let datos = {};
  try { datos = (await r.json()) || {}; } catch { datos = {}; }
  return { status: r.status, ok: r.ok && !datos.error, datos };
}
const prrActualizado = () => (prr.det && prr.det.definicion && prr.det.definicion.actualizado) || '';
const prrHaySucio = () => Object.values(prr.eds).some(e => e.sucio) || Object.values(prr.grids).some(g => g.sucio);
const prrSubDe = esVar => subValida(prr.sub, esVar, modoDeDetalle(prr.det));
const prrSucioTab = id => !!((prr.eds[id] && prr.eds[id].sucio) || (prr.grids[id] && prr.grids[id].sucio) || (prr.eds['ins:' + id] && prr.eds['ins:' + id].sucio));
const prrLeerSub = () => { try { const s = sessionStorage.getItem(CLAVE_SUB_RECETAS); return ['codigos', 'variedades', 'insumos'].includes(s) ? s : 'receta'; } catch { return 'receta'; } };
const prrGuardarSub = s => { try { sessionStorage.setItem(CLAVE_SUB_RECETAS, s); } catch { /* sin storage: no recuerda */ } };

// ── Montaje ─────────────────────────────────────────────────────────────────────
async function montarRecetasProd() {
  prrEstilos();
  if (prr.clase !== 'receta') { prr.id = null; prr.det = null; prr.eds = {}; prr.grids = {}; prr.borradores = {}; prr.tab = null; }
  prr.clase = 'receta';
  prr.sub = prrLeerSub();
  panelProd().innerHTML = `<div class="prr"><nav class="prr-lista" aria-label="Productos con receta" id="prrLista"></nav>
    <section id="prrDer" aria-live="polite"></section></div>`;
  prrPintarLista();
  prrPintarDerecha();
  await prrCargarLista();
  if (prr.id && !(prr.lista || []).some(p => p.id === prr.id)) { prr.id = null; prr.det = null; }
  const abrir = prr.abrir; prr.abrir = null; // pedido desde el listado (precios_listado_variedades.js): producto y pestaña de variedad
  if (abrir && (prr.lista || []).some(p => p.id === abrir.id)) { await prrElegirProducto(abrir.id, abrir.tab ? { id: abrir.tab, sub: 'receta' } : null); return; }
  if (prr.id) prrPintarLista();
  prrPintarDerecha();
}
async function prrCargarLista() {
  prr.lista = null; prr.errorLista = null;
  prrPintarLista();
  try { prr.lista = await getJson(API_PROD + '/productos'); } catch (e) { prr.errorLista = e.message; }
  prrPintarLista();
}

// Elegir producto (y opcionalmente pestaña). Con cambios sin guardar de otro producto pregunta antes de descartarlos.
async function prrElegirProducto(id, tab = null) {
  if (id !== prr.id) {
    if (prrHaySucio() && !(await confirmar('Hay cambios sin guardar en este producto. ¿Descartarlos y abrir otro?', { textoOk: 'Descartar' }))) return;
    prr.id = id; prr.det = null; prr.eds = {}; prr.grids = {}; prr.borradores = {}; prr.tab = null;
  }
  if (!prr.det) await prrCargarDetalle();
  if (tab) { prr.tab = tab.id; prr.sub = tab.sub || prr.sub; }
  prrPintarLista();
  prrPintarDerecha();
}
async function prrCargarDetalle() {
  prr.cargandoDet = true; prr.errorDet = null;
  prrPintarDerecha();
  try {
    prr.det = await getJson(urlProd(prr.id));
    if (prr.det.definicion && prr.det.definicion.tipo === 'envasado') throw new Error('Este producto es de Envasado Apidelta: se edita en su pestaña.');
    const est = estructuraProducto(prr.det);
    const ids = [est.baseTab, ...est.variantes.map(v => v.id)];
    if (!prr.tab || !ids.includes(prr.tab)) prr.tab = est.tabInicial;
  } catch (e) { prr.errorDet = e.message; prr.det = null; }
  prr.cargandoDet = false;
}
// Re-GET después de un guardado: costos y estados del server; las ediciones sucias de otras pestañas se conservan.
async function prrRecargarProducto() {
  if (prr.clase === 'envasado') { await preRecargar(); return; } // precios_prod_envasado.js
  await prrCargarDetalle();
  try { prr.lista = await getJson(API_PROD + '/productos'); } catch { /* la lista queda como estaba */ }
  prrPintarLista();
  prrPintarDerecha();
  if (typeof refrescarAlertasProduccion === 'function') refrescarAlertasProduccion();
}

// ── Panel derecho: encabezado, pestañas de variante, sub-pestañas ────────────────
function prrPintarDerecha() {
  const der = $prr('prrDer');
  if (!der) return;
  if (!prr.id) { der.innerHTML = '<div class="prr-caja prr-vacio">Elegí un producto de la lista para ver su receta y sus códigos.</div>'; return; }
  if (prr.cargandoDet && !prr.det) { der.innerHTML = '<div class="prr-caja prr-vacio"><span class="spin"></span> Cargando producto…</div>'; return; }
  if (prr.errorDet) { der.innerHTML = `<div class="prr-caja prr-vacio"><p class="text-crit mb-2">No se pudo cargar: ${esc(prr.errorDet)}</p><button type="button" class="${btnCls}" id="prrReintentar">Reintentar</button></div>`; $prr('prrReintentar').onclick = async () => { await prrCargarDetalle(); prrPintarDerecha(); }; return; }
  if (!prr.det) return;
  const est = estructuraProducto(prr.det), esVar = prr.tab !== est.baseTab;
  const idCosto = est.independiente ? (esVar ? prr.tab : null) : est.baseId; // independiente: el costo/kg es el de la variedad abierta
  const costoBase = idCosto && prr.det.recetas[idCosto] ? prr.det.recetas[idCosto].costoKg : null;
  const nombreVar = (est.variantes.find(v => v.id === prr.tab) || {}).nombre || prr.tab;
  der.innerHTML = `
    <div class="prr-der-cab"><h2>${esVar ? `<span class="prr-h-pre">${esc(prr.det.definicion.nombre)} › </span>${esc(nombreVar)}` : esc(prr.det.definicion.nombre)}</h2>
      <span class="prr-nivel">${prrNivel('receta', esVar, est.modo)}</span>
      ${est.independiente && !esVar ? '' : `<span class="text-sm text-gris">${est.independiente ? 'Costo/kg' : 'Costo/kg base'}: <b class="tabular-nums text-ink">${costoBase != null ? '$ ' + fmtMoney(costoBase) : '—'}</b></span>`}
      ${est.independiente ? '' : `<a class="prr-lk ml-auto" href="#produccion/${esc(encodeURIComponent(prr.id))}" title="Presentaciones, precios y validación del producto">Detalle completo ›</a>`}</div>
    ${htmlTabsProd(est)}
    ${htmlSubTabs(est, esVar)}
    <div id="prrPanel" role="tabpanel" aria-labelledby="prrS-${prrSubDe(esVar)}"></div>`;
  conectarTabsProd(est);
  prrPintarPanel();
}
// Nivel 1: fila de variedades (chips con rótulo visible). Nivel 2: pestañas de sección con su línea de ayuda (htmlSeccionesProd).
function htmlTabsProd(est) {
  const chip = c => { const sel = c.id === prr.tab; return `<button type="button" role="tab" class="prr-chip" id="prrT-${esc(c.id)}" data-tab="${esc(c.id)}" aria-selected="${sel}" tabindex="${sel ? 0 : -1}"${prrSucioTab(c.id) ? ' data-sucio title="Cambios sin guardar"' : ''}>${sel ? prrIcono('ok', 12) : ''}<span>${esc(c.rotulo)}</span>${c.codigos != null ? `<span class="prr-chip-n" title="Códigos de esta variedad">${c.codigos}</span>` : ''}${c.falta ? `<span class="prr-warn" title="${esc(c.motivos.join(' · '))}">${prrIcono('warn')}<span class="sr-only">${esc(c.motivos.join(' · '))}</span></span>` : ''}</button>`; };
  return `<div class="prr-vars"><span class="prr-rot-t" aria-hidden="true">Variedad</span>
    <div class="prr-chips" role="tablist" aria-label="Variedades" id="prrTabs">${prrChips(est).map(chip).join('')}</div>
    <button type="button" class="prr-nueva" id="prrNuevaVar" ${est.puedeNuevaVariedad ? '' : 'disabled'}>+ Nueva variedad</button></div>`;
}
function htmlSubTabs(est, esVar) {
  const v = est.variantes.find(x => x.id === prr.tab) || { codigos: 0 };
  const g = prr.grids[prr.tab], n = g && g.filas ? g.filas.length : v.codigos, actual = prrSubDe(esVar);
  const nombre = esVar ? v.nombre || prr.tab : (prr.det.definicion.nombre || (est.independiente ? 'el producto' : 'la receta base'));
  return htmlSeccionesProd(nombre, prrSecciones(esVar, n, est.variantes.length, est.modo), actual, prrAyudaSub(actual, esVar, 'receta', est.modo));
}
// Pestañas de sección + ayuda; las usa también Envasado (precios_prod_envasado.js). El contador de Códigos lleva id prrNCod.
function htmlSeccionesProd(nombre, secciones, actual, ayuda) {
  const sub = s => `<button type="button" role="tab" class="prr-sec" id="prrS-${s.k}" data-sub="${s.k}" aria-selected="${s.k === actual}" tabindex="${s.k === actual ? 0 : -1}">${s.txt}${s.n != null ? ` (<span${s.k === 'codigos' ? ' id="prrNCod"' : ''}>${s.n}</span>)` : ''}</button>`;
  return `<div class="prr-secs" role="tablist" aria-label="Secciones de ${esc(nombre)}" id="prrSubs">${secciones.map(sub).join('')}</div>
    <p class="prr-ayuda" id="prrAyuda">${esc(ayuda)}</p>`;
}
// Flechas/Home/End entre pestañas (activación automática); el foco queda en la pestaña elegida.
function conectarTabsProd(est) {
  const lista = $prr('prrTabs'), subs = $prr('prrSubs');
  const claves = prrChips(est).map(c => c.id);
  lista.addEventListener('click', e => {
    const b = e.target.closest('[role=tab]');
    if (b) { prr.tab = b.dataset.tab; prrPintarDerecha(); $prr('prrT-' + prr.tab).focus(); }
  });
  lista.addEventListener('keydown', e => {
    const b = e.target.closest('[role=tab]');
    const paso = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!b || (!paso && e.key !== 'Home' && e.key !== 'End')) return;
    e.preventDefault();
    prr.tab = e.key === 'Home' ? claves[0] : e.key === 'End' ? claves[claves.length - 1] : claveSiguiente(claves, b.dataset.tab, paso);
    prrPintarDerecha(); $prr('prrT-' + prr.tab).focus();
  });
  $prr('prrNuevaVar').onclick = prrNuevaVariante;
  const ks = subsDe(prr.tab !== est.baseTab, est.modo);
  const ir = k => { prr.sub = k; prrGuardarSub(k); prrPintarDerecha(); $prr('prrS-' + k).focus(); };
  subs.addEventListener('click', e => { const b = e.target.closest('[role=tab]'); if (b) ir(b.dataset.sub); });
  subs.addEventListener('keydown', e => {
    const b = e.target.closest('[role=tab]');
    if (!b || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    ir(e.key === 'Home' ? ks[0] : e.key === 'End' ? ks[ks.length - 1] : claveSiguiente(ks, b.dataset.sub, e.key === 'ArrowRight' ? 1 : -1));
  });
}
// Marca/desmarca "cambios sin guardar" en las pestañas sin repintar (no pierde el foco del campo).
function prrMarcarSucio() {
  if (prr.clase === 'envasado') { preMarcarSucio(); return; }
  document.querySelectorAll('#prrTabs [role=tab]').forEach(b => {
    if (prrSucioTab(b.dataset.tab)) b.setAttribute('data-sucio', ''); else b.removeAttribute('data-sucio');
  });
  const t = prr.tab, sucioSub = { receta: prr.eds[t] && prr.eds[t].sucio, codigos: prr.grids[t] && prr.grids[t].sucio, insumos: prr.eds['ins:' + t] && prr.eds['ins:' + t].sucio };
  document.querySelectorAll('#prrSubs [role=tab]').forEach(b => {
    if (sucioSub[b.dataset.sub]) { b.setAttribute('data-sucio', ''); b.title = 'Cambios sin guardar'; } else { b.removeAttribute('data-sucio'); b.removeAttribute('title'); }
  });
}
function prrPintarPanel() {
  if (prr.clase === 'envasado') { prePintarPanel(); return; }
  const panel = $prr('prrPanel');
  if (!panel || !prr.det) return;
  const est = estructuraProducto(prr.det);
  const sub = prrSubDe(prr.tab !== est.baseTab);
  if (est.independiente && !est.variantes.length) panel.insertAdjacentHTML('beforebegin', '<p class="prr-aviso" role="status">Este producto todavía no tiene variedades: creá la primera con “+ Nueva variedad”. Cada variedad es una receta completa.</p>');
  if (sub === 'receta') { panel.innerHTML = htmlEditorReceta(prr.tab); conectarEditorReceta(prr.tab); } // precios_prod_receta_editor.js
  else if (sub === 'variedades') { panel.innerHTML = htmlVariedadesTabla(); conectarVariedadesTabla(); } // precios_prod_variedades_tabla.js
  else if (sub === 'insumos') { const ctx = piCtxActual(); panel.innerHTML = htmlInsumos(ctx); conectarInsumos(ctx); } // precios_prod_insumos.js
  else { panel.innerHTML = htmlGrillaCodigos(prr.tab); conectarGrillaCodigos(prr.tab); } // precios_prod_codigos_grilla.js
}

// + Nueva variedad: nombre. Compartida → PUT receta con varianteDe (sin extras: hereda todo de la base) y se abre su pestaña.
// Independiente → receta COMPLETA vacía: no se guarda todavía (el server exige ingredientes y rinde); queda como borrador sucio
// y el editor de Receta pide nombre, ingredientes, rinde y merma.
async function prrNuevaVariante() {
  const est = estructuraProducto(prr.det);
  const v = await pedirCampos('Nueva variedad', [{ name: 'nombre', label: 'Nombre (ej. Pepas de membrillo)', required: true }], 'Crear'); // precios_produccion.js
  if (!v) return;
  const id = idRecetaNueva(v.nombre, [...Object.keys(prr.det.definicion.recetas), ...Object.keys(prr.borradores), TAB_INSUMOS_PRODUCTO]); // precios_produccion.js
  if (est.independiente) {
    prr.borradores = { ...prr.borradores, [id]: v.nombre };
    prrEdDe(id).sucio = true; // precios_prod_receta_editor.js
    prr.tab = id; prr.sub = 'receta';
    prrPintarLista(); prrPintarDerecha();
    return;
  }
  const r = await prrPedir('PUT', urlProd(prr.id, '/recetas/' + encodeURIComponent(id)), { nombre: v.nombre, varianteDe: est.baseId, extras: [], actualizado: prrActualizado() });
  if (!r.ok) { await avisar(r.datos.error || 'No se pudo crear la variedad'); if (r.status === 409) await prrRecargarProducto(); return; }
  prr.tab = id; prr.sub = 'receta';
  await prrRecargarProducto();
  avisoExito('Variedad creada');
}

if (typeof module === 'object' && module.exports) {
  module.exports = { modoDeDetalle, TAB_INSUMOS_PRODUCTO, PRR_DENSIDAD, prrDensidadVars, prrDensidadCss, prrDensidadValida, PRR_TOKENS, PRR_PARES_TEXTO, PRR_PARES_BORDE, prrVarsCss, CSS_PRR, codigosDeDetalle, motivosFalta, subsDe, subValida, estructuraProducto, presentacionesQueUsan, costosDeDetalle, claveSiguiente, PRR_AYUDA, prrAyudaSub, prrNivel, prrChips, prrSecciones, prrPedir, PRR_MSG_RED };
}
