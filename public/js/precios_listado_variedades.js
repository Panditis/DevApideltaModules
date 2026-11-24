// ── Precios · Producción › listado agrupado por Producto › Variedad ─────────────────────────────────────────────
// Lógica pura (testeada en test/precios_listado_variedades.test.js) + la parte de DOM (encabezados de grupo plegables,
// toggle "Agrupar por variedad"). Lo consume precios_listados.js (renderListado / conectarListado).
// Campos de cada fila (server): productoId, productoNombre, recetaId, variedad (null = sin asignar), variedadDe (nombre de la base
// si es variante), familia (Envasado). Si faltan, el listado se ve plano, sin romper.

const CLAVE_AGRUPAR_VAR = 'precios.produccion.agrupar';
const CLAVE_SIN_VARIEDAD = 'sin-variedad';
const ORDENES_AGRUPABLES_VAR = ['nombre', 'variedad']; // con otro orden el pedido manda: se muestra plano

const claveVariedadFila = f => (f.variedad == null ? CLAVE_SIN_VARIEDAD : `${f.productoId ?? ''}|${f.recetaId ?? ''}|${f.variedad}`);
// Producto (Con receta) o familia (Envasado) al que pertenece la variedad; '' si el server no lo manda.
const productoDeFilaVar = (f, clase) => (clase === 'envasado' ? f.familia : f.productoNombre) || '';
const textoVariedadFila = (f, clase) => {
  if (f.variedad == null) return '';
  const p = productoDeFilaVar(f, clase);
  return p ? `${p} › ${f.variedad}` : String(f.variedad);
};
// Se agrupa sólo si hay algo que agrupar (el server ya manda variedades) y el orden es por nombre/variedad.
const hayVariedadesVar = filas => (filas || []).some(f => f.variedad != null);
const modoAgrupadoVar = (filas, orden, activado) => !!activado && hayVariedadesVar(filas) && ORDENES_AGRUPABLES_VAR.includes((orden || {}).clave);

// Grupos en el orden en que aparece cada variedad en `filas` (no reordena); "Sin variedad" siempre al final.
function agruparPorVariedad(filas, clase = 'receta') {
  const grupos = new Map();
  for (const f of filas || []) {
    const clave = claveVariedadFila(f);
    if (!grupos.has(clave)) {
      grupos.set(clave, { clave, sinVariedad: f.variedad == null, titulo: f.variedad == null ? 'Sin variedad' : textoVariedadFila(f, clase),
        variedad: f.variedad ?? null, variedadDe: f.variedadDe ?? null, productoId: f.productoId ?? null, recetaId: f.recetaId ?? null, filas: [] });
    }
    grupos.get(clave).filas.push(f);
  }
  const todos = [...grupos.values()];
  return [...todos.filter(g => !g.sinVariedad), ...todos.filter(g => g.sinVariedad)];
}
const textoCodigosVar = n => `${n} código${n === 1 ? '' : 's'}`;

// Preferencia del toggle (por defecto activado). sessionStorage puede no estar o tirar: nunca rompe.
function leerAgruparVar() {
  try { return sessionStorage.getItem(CLAVE_AGRUPAR_VAR) !== '0'; } catch { return true; }
}
function guardarAgruparVar(v) {
  try { sessionStorage.setItem(CLAVE_AGRUPAR_VAR, v ? '1' : '0'); } catch { /* sin storage: queda sólo en memoria */ }
}

if (typeof module === 'object' && module.exports) {
  module.exports = { claveVariedadFila, productoDeFilaVar, textoVariedadFila, hayVariedadesVar, modoAgrupadoVar, agruparPorVariedad, textoCodigosVar, ORDENES_AGRUPABLES_VAR, CLAVE_SIN_VARIEDAD };
}

// ── DOM ─────────────────────────────────────────────────────────────────────────
const plegadosVar = new Set(); // ponytail: grupos plegados, estado de UI en memoria de página (se muta en el lugar)
const ESC_VAR = typeof module === 'object' && module.exports ? s => String(s) : esc;
const CSS_VAR = '.lst-agrupado .lst-col-var{display:none}.lst-grupo-btn{display:inline-flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;font-weight:600;text-align:left}'
  + '.lst-grupo-btn:hover{background:rgba(64,89,54,.1)}.lst-grupo-btn:focus-visible{outline:2px solid #405936;outline-offset:2px}';

function estilosVar() {
  if (document.getElementById('lstVarEstilos')) return;
  const s = document.createElement('style');
  s.id = 'lstVarEstilos'; s.textContent = CSS_VAR;
  document.head.appendChild(s);
}

// Encabezado de grupo: botón real (aria-expanded) + badge de variante + cantidad de códigos + "Editar variedad".
function htmlEncabezadoVar(g, cols) {
  const plegado = plegadosVar.has(g.clave), n = g.filas.length;
  const badge = g.variedadDe ? `<span class="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-ink/10 text-ink whitespace-nowrap">variante de ${ESC_VAR(g.variedadDe)}</span>` : '';
  const aviso = g.sinVariedad ? '<span class="text-xs text-gris">Estos códigos no tienen variedad asignada: asignala en el editor.</span>' : '';
  const editar = g.sinVariedad || g.productoId == null ? '' : `<button type="button" class="lst-grupo-editar cfg-btn2" data-producto="${ESC_VAR(g.productoId)}" data-receta="${ESC_VAR(g.recetaId ?? '')}">Editar variedad</button>`;
  return `<tr class="lst-grupo bg-verde/5"><th scope="colgroup" colspan="${cols}" class="p-1 text-left font-normal"><div class="flex items-center gap-3 flex-wrap">
    <button type="button" class="lst-grupo-btn text-ink" data-grupo="${ESC_VAR(g.clave)}" aria-expanded="${!plegado}" aria-label="${plegado ? 'Mostrar' : 'Ocultar'} los códigos de ${ESC_VAR(g.titulo)}"><span class="text-verde" aria-hidden="true">${plegado ? '▸' : '▾'}</span>${ESC_VAR(g.titulo)}</button>
    ${badge}<span class="text-xs text-gris tabular-nums">${textoCodigosVar(n)}</span>${aviso}<span class="ml-auto"></span>${editar}</div></th></tr>`;
}

// Cuerpo agrupado: encabezados + (si no están plegados) las filas de cada variedad, pintadas con filaHtml (precios_listados.js).
function htmlCuerpoAgrupadoVar(filas, clase, cols, pintarFila) {
  return agruparPorVariedad(filas, clase).map(g => htmlEncabezadoVar(g, cols) + (plegadosVar.has(g.clave) ? '' : g.filas.map(pintarFila).join(''))).join('');
}

function alternarPlegadoVar(clave) {
  if (plegadosVar.has(clave)) plegadosVar.delete(clave); else plegadosVar.add(clave);
}

// "Editar variedad": Con receta → Recetas con esa variedad elegida; Envasado → editor de Envasado en esa variedad (hash + pre.abrirVariedad).
function abrirEditorVariedad(clase, productoId, recetaId) {
  if (clase === 'envasado') {
    pre.abrirVariedad = productoId; // precios_prod_envasado.js lo consume al montar
    prrGuardarSub('receta'); // distinto de 'codigos' → abre en Granel
    location.hash = '#produccion/envasado';
    return;
  }
  prr.abrir = { id: productoId, tab: recetaId || null }; // precios_prod_recetas.js lo consume al montar
  location.hash = '#produccion/recetas';
}
