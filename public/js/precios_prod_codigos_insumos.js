// ── Precios · Producción › Códigos: lógica pura de las tildes de insumos y del autocompletado desde SIGA ──────────
// Script clásico, sin dependencias ni DOM (test/precios_prod_codigos_insumos.test.js). Cargar ANTES de precios_prod_codigos_grilla.js.
// Un insumo de un código es { plu, cantidad, rol? } (rol: 'envase' | 'tapa' | 'etiqueta'; sin rol = "Otros").
// Catálogo = GET productos/:id/codigos → catalogo (efectivo de la variedad: [{plu,cantidad,rol,nombre,origen}]).

const PRCI_CORTO = 16;

const prciInsumo = i => (i.rol ? { plu: String(i.plu), cantidad: i.cantidad, rol: i.rol } : { plu: String(i.plu), cantidad: i.cantidad });
const prciTiene = (ins, plu) => (ins || []).some(i => String(i.plu) === String(plu));
// Nombre corto para el encabezado de columna (el completo va en el title).
function prciCorto(nombre, plu) {
  const n = String(nombre || '').trim();
  if (!n) return String(plu);
  return n.length > PRCI_CORTO ? n.slice(0, PRCI_CORTO - 1) + '…' : n;
}
// Columnas de tildes: catálogo efectivo → extras pendientes de sumar al catálogo → insumos que algún código tiene y el catálogo no
// (origen 'codigo', "solo este código": se muestran tildados y no se pierden).
function prciColumnas(catalogo, pendientes, filas) {
  const cols = [], vistos = new Set();
  const add = (i, origen) => {
    const plu = String(i.plu);
    if (vistos.has(plu)) return;
    vistos.add(plu);
    cols.push({ plu, nombre: i.nombre || null, cantidad: i.cantidad, rol: i.rol || null, origen });
  };
  (catalogo || []).forEach(i => add(i, 'catalogo'));
  (pendientes || []).forEach(i => add(i, 'nuevo'));
  (filas || []).filter(f => !f.sinSiga).forEach(f => (f.ins || []).forEach(i => add(i, 'codigo')));
  return cols;
}
// Tildar copia cantidad y rol de la columna al código; destildar lo quita. No muta.
function prciTildar(ins, col, on) {
  const resto = (ins || []).filter(i => String(i.plu) !== col.plu);
  return on ? [...resto, prciInsumo(col)] : resto;
}
// Rótulo de la columna: "cantidad × · rol" (para encabezado y aria-label).
const prciDetalle = col => `×${String(col.cantidad).replace('.', ',')}${col.rol ? ' · ' + col.rol : ''}${col.origen === 'codigo' ? ' · solo este código' : col.origen === 'nuevo' ? ' · nuevo' : ''}`;
const prciMinutosTxt = min => (min == null ? 'sin definir' : `${String(min).replace('.', ',')} min/u`);

// Propuesta desde la fórmula de SIGA (GET siga/formula/:plu → componentes [{plu,nombre,cantidad,unidad}]). Los 'kg' se ignoran.
//   catalogo = columnas ya conocidas (efectivo + pendientes), ins = insumos que el código ya tiene.
//   tildar: insumos a agregar al código (si ya los tenía no se toca: gana lo cargado).
//   sumar:  los que faltan en el catálogo (cantidad de SIGA) → extras de la variedad.
//   avisos: el código queda con otra cantidad que SIGA.
function prciPropuesta(componentes, catalogo, ins) {
  const enCat = new Map((catalogo || []).map(i => [String(i.plu), i]));
  const previos = new Map((ins || []).map(i => [String(i.plu), i]));
  const tildar = [], sumar = [], avisos = [];
  (componentes || []).filter(c => c && c.unidad === 'u').forEach(c => {
    const plu = String(c.plu), previo = previos.get(plu), cat = enCat.get(plu), nombre = c.nombre || null;
    let cantidad = c.cantidad;
    if (previo) cantidad = previo.cantidad;
    else if (cat) { cantidad = cat.cantidad; tildar.push(prciInsumo(cat)); }
    else tildar.push({ plu, cantidad: c.cantidad });
    if (!cat) sumar.push({ plu, cantidad: c.cantidad, nombre });
    if (cantidad !== c.cantidad) avisos.push({ plu, nombre, tiene: cantidad, siga: c.cantidad });
  });
  return { tildar, sumar, avisos };
}
// Frases para el aviso de la grilla.
function prciTextoAvisos(prop, pluCodigo) {
  const x = n => String(n).replace('.', ',');
  const nom = i => (i.nombre ? `${i.nombre} (${i.plu})` : i.plu);
  const t = [];
  if (prop.sumar.length) t.push(`${pluCodigo}: se agregan al catálogo de la variedad al guardar: ${prop.sumar.map(i => `${nom(i)} ×${x(i.cantidad)}`).join(', ')}.`);
  prop.avisos.forEach(a => t.push(`${pluCodigo}: ${nom(a)} queda ×${x(a.tiene)} y SIGA dice ×${x(a.siga)} (se conserva lo cargado).`));
  return t;
}
// Delta del PUT insumos/variedad = delta actual de la variedad (GET insumos → delta, puede ser null) + extras nuevos (rol null → "Otros").
// Si un nuevo estaba en `quita` (insumo base quitado), se lo saca de `quita` en vez de duplicarlo como extra.
function prciDelta(delta, nuevos) {
  const d = delta || {}, quita = (d.quita || []).map(String), nu = nuevos || [];
  const enQuita = nu.filter(n => quita.includes(String(n.plu))).map(n => String(n.plu));
  const extras = nu.filter(n => !enQuita.includes(String(n.plu))).map(n => ({ plu: String(n.plu), cantidad: n.cantidad, rol: null }));
  return {
    extras: [...(d.extras || []), ...extras], quita: quita.filter(p => !enQuita.includes(p)), sobrescribe: d.sobrescribe || {},
    ...(d.minutosDefault != null ? { minutosDefault: d.minutosDefault } : {}),
  };
}
// Pendientes que de verdad hay que sumar al catálogo: los que quedaron tildados en algún código que se guarda.
const prciExtrasAGuardar = (filas, pendientes) => (pendientes || []).filter(p => (filas || []).some(f => !f.sinSiga && prciTiene(f.ins, p.plu)));

if (typeof module === 'object' && module.exports) {
  module.exports = { prciInsumo, prciTiene, prciCorto, prciColumnas, prciTildar, prciDetalle, prciMinutosTxt, prciPropuesta, prciTextoAvisos, prciDelta, prciExtrasAGuardar };
}
