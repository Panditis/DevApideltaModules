// ── Precios · Producción › Insumos y MO: lógica pura (sin DOM) ─────────────────────────────────────────────────
// Script clásico, antes de precios_prod_insumos.js. Contrato de API: docs/specs/2026-11-24-insumos-contrato-api.md.
// Dos modos de edición: 'base' (catálogo del producto/familia + minutos por defecto) y 'variedad' (delta sobre la base:
// extras, quita, sobrescribe y minutos propios). Todo se arma desde el estado de edición; el server valida y manda.

const PI_ROLES = [['envase', 'Envase'], ['tapa', 'Tapa'], ['etiqueta', 'Etiqueta'], ['', 'Otros']];
const PI_MAX_ITEMS = 100;
const piTxt = n => (n == null ? '' : String(n).replace('.', ','));
const piNum = v => {
  const t = String(v ?? '').trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const piRolNombre = rol => (PI_ROLES.find(r => r[0] === (rol || '')) || [, 'Otros'])[1];
const piItemEd = it => ({ plu: String(it.plu), nombre: it.nombre || null, cant: piTxt(it.cantidad), rol: it.rol || '' });
const piItemBody = it => ({ plu: it.plu, cantidad: piNum(it.cant), ...(it.rol ? { rol: it.rol } : {}) });

// Dónde se edita: qué producto consulta/guarda, con qué recetaId y bajo qué clave de `prr.eds`.
// entrada: { clase:'receta'|'envasado', id, tab, baseTab, famProductoId } → ctx | null (familia sin variedades).
function piArmarCtx({ clase, id, tab, baseTab, famProductoId }) {
  if (clase === 'envasado') {
    if (id) return { clase, modo: 'variedad', productoId: id, recetaId: null, key: 'ins:env' };
    return famProductoId ? { clase, modo: 'base', productoId: famProductoId, recetaId: null, key: 'ins:fam' } : null;
  }
  const esVar = tab !== baseTab;
  return { clase, modo: esVar ? 'variedad' : 'base', productoId: id, recetaId: esVar ? tab : null, key: 'ins:' + tab };
}
const piUrlInsumos = ctx => '/insumos' + (ctx.recetaId ? '?recetaId=' + encodeURIComponent(ctx.recetaId) : '');

// ── Estado de edición desde la respuesta del GET/PUT ─────────────────────────────
function piEdBase(datos) {
  const b = datos.base || {};
  return { modo: 'base', datos, catalogo: (b.catalogo || []).map(piItemEd), minutos: piTxt(b.minutosDefault), sello: b.actualizado || '', sucio: false, aviso: null };
}
function piEdVariedad(datos) {
  const d = datos.delta || {}, ef = (datos.efectivo && datos.efectivo.catalogo) || [];
  const nombreDe = plu => (ef.find(x => String(x.plu) === String(plu)) || {}).nombre || null;
  return { modo: 'variedad', datos, sello: datos.actualizado || '', sucio: false, aviso: null, minutos: piTxt(d.minutosDefault), quita: [...(d.quita || [])],
    extras: (d.extras || []).map(it => piItemEd({ ...it, nombre: nombreDe(it.plu) })),
    sob: Object.fromEntries(Object.entries(d.sobrescribe || {}).map(([k, v]) => [k, { cant: v.cantidad != null ? piTxt(v.cantidad) : '', rol: v.rol || '' }])) };
}

// Filas de la tabla de variedad: catálogo base (heredado | sobrescrito | quitado) + extras propios.
function piFilasVariedad(ed, baseCat) {
  const heredadas = (baseCat || []).map(b => {
    const plu = String(b.plu), baseRol = b.rol || '';
    const f = { plu, nombre: b.nombre || null, baseCant: b.cantidad, baseRol, cant: piTxt(b.cantidad), rol: baseRol, origen: 'heredado' };
    if (ed.quita.includes(plu)) return { ...f, origen: 'quitado' };
    const s = ed.sob[plu];
    return s ? { ...f, origen: 'sobrescrito', cant: s.cant, rol: s.rol || baseRol } : f;
  });
  return [...heredadas, ...ed.extras.map((it, i) => ({ ...it, origen: 'propio', i }))];
}
// Estado → delta de la API (null = hereda todo). Una sobrescritura igual a la base no es delta.
function piDeltaDeEstado(ed, baseCat) {
  const base = new Map((baseCat || []).map(b => [String(b.plu), b]));
  const quita = ed.quita.filter(k => base.has(k));
  const sobrescribe = {};
  Object.entries(ed.sob).forEach(([k, s]) => {
    const b = base.get(k);
    if (!b || quita.includes(k)) return;
    const o = {}, cant = piNum(s.cant);
    if (cant != null && cant !== b.cantidad) o.cantidad = cant;
    if (s.rol && s.rol !== (b.rol || '')) o.rol = s.rol;
    if (Object.keys(o).length) sobrescribe[k] = o;
  });
  const extras = ed.extras.map(piItemBody), minutos = piNum(ed.minutos);
  if (!extras.length && !quita.length && !Object.keys(sobrescribe).length && minutos == null) return null;
  return { extras, quita, sobrescribe, ...(minutos != null ? { minutosDefault: minutos } : {}) };
}
const piBodyVariedad = (ed, baseCat, recetaId) => ({ ...(recetaId ? { recetaId } : {}), actualizado: ed.sello, delta: piDeltaDeEstado(ed, baseCat) });
const piBodyBase = ed => ({ actualizado: ed.sello, catalogo: ed.catalogo.map(piItemBody), minutosDefault: piNum(ed.minutos) });
// Misma forma, desde la propuesta del server (cantidad ya numérica).
const piBodyBasePropuesta = (base, sello) => ({ actualizado: sello, catalogo: (base.catalogo || []).map(it => ({ plu: String(it.plu), cantidad: it.cantidad, ...(it.rol ? { rol: it.rol } : {}) })), minutosDefault: base.minutosDefault ?? null });
const piBodyVariedadPropuesta = (v, sello) => ({ ...(v.recetaId ? { recetaId: v.recetaId } : {}), actualizado: sello, delta: v.delta });

// ── Validación de cliente (el server manda): mensaje o '' ────────────────────────
function piErrorMinutos(txt) {
  const m = piNum(txt);
  return m != null && !(m >= 0) ? 'Los minutos de mano de obra tienen que ser un número desde 0 (o vacío).' : '';
}
function piErrorItems(items, etiqueta) {
  if (items.length > PI_MAX_ITEMS) return `Máximo ${PI_MAX_ITEMS} insumos.`;
  const mal = items.find(it => !(piNum(it.cant) > 0));
  if (mal) return `Completá la cantidad de ${mal.nombre || mal.plu} (mayor a 0).`;
  const vistos = new Set();
  const rep = items.find(it => (vistos.has(it.plu) ? true : (vistos.add(it.plu), false)));
  return rep ? `El PLU ${rep.plu} está repetido en ${etiqueta}.` : '';
}
const piErrorBase = ed => piErrorMinutos(ed.minutos) || piErrorItems(ed.catalogo, 'el catálogo');
function piErrorVariedad(ed) {
  const malS = Object.entries(ed.sob).find(([, s]) => !(piNum(s.cant) > 0));
  if (malS) return `Completá la cantidad sobrescrita de ${malS[0]} (mayor a 0).`;
  return piErrorMinutos(ed.minutos) || piErrorItems(ed.extras, 'los insumos propios');
}

// ── Errores del server → qué mostrar ─────────────────────────────────────────────
// r = { status, datos } (prrPedir). tipo: 'huerfanos' | 'sello' | 'siga' | 'red' | 'error'.
function piInterpretarError(r) {
  const d = r.datos || {};
  if (r.status === 0) return { tipo: 'red', mensaje: d.error || 'No se pudo conectar con el servidor, reintentá' };
  if (r.status === 409 && Array.isArray(d.huerfanos)) return { tipo: 'huerfanos', mensaje: d.error || 'El catálogo quita insumos que sobrescriben algunas variedades', huerfanos: d.huerfanos };
  if (r.status === 409) return { tipo: 'sello', mensaje: d.error || 'Otro usuario cambió esto: recargá para ver lo último', actualizado: d.actualizado };
  if (r.status === 503) return { tipo: 'siga', mensaje: d.error || 'No se pudo verificar en SIGA, reintentá' };
  return { tipo: 'error', mensaje: d.error || 'No se pudo guardar' };
}
const piTextoHuerfanos = hs => hs.map(h => `• ${h.nombre || h.id}: ${(h.claves || []).join(', ')}`).join('\n');

// ── Texto legible de la propuesta "Armar desde los códigos actuales" ──────────────
const piTextoItem = (it, nombreDe) => `${piTxt(it.cantidad)} × ${nombreDe(it.plu)}${it.rol ? ` (${piRolNombre(it.rol).toLowerCase()})` : ''}`;
function piLineasDelta(delta, nombreDe) {
  if (!delta) return ['Igual a la base'];
  const sob = Object.entries(delta.sobrescribe || {}).map(([k, v]) => `~ ${nombreDe(k)}: ${[v.cantidad != null ? `cantidad ${piTxt(v.cantidad)}` : '', v.rol ? `rol ${piRolNombre(v.rol).toLowerCase()}` : ''].filter(Boolean).join(', ')}`);
  return [...(delta.extras || []).map(it => '+ ' + piTextoItem(it, nombreDe)), ...(delta.quita || []).map(k => '− ' + nombreDe(k)), ...sob,
    ...(delta.minutosDefault != null ? [`Minutos propios: ${piTxt(delta.minutosDefault)}`] : [])];
}
function piPlanPropuesta(prop, nombreDe = plu => plu) {
  const b = prop.base || {};
  return { base: [...(b.catalogo || []).map(it => piTextoItem(it, nombreDe)), ...(b.minutosDefault != null ? [`Minutos por unidad: ${piTxt(b.minutosDefault)}`] : [])],
    variedades: (prop.variedades || []).map(v => ({ nombre: v.nombre, conDelta: !!v.delta, lineas: piLineasDelta(v.delta, nombreDe) })) };
}
const piPropuestaVacia = prop => !((prop.base && prop.base.catalogo && prop.base.catalogo.length) || (prop.base && prop.base.minutosDefault != null) || (prop.variedades || []).some(v => v.delta));

if (typeof module === 'object' && module.exports) {
  module.exports = { PI_ROLES, piTxt, piNum, piRolNombre, piArmarCtx, piUrlInsumos, piEdBase, piEdVariedad, piFilasVariedad, piDeltaDeEstado, piBodyVariedad, piBodyBase,
    piBodyBasePropuesta, piBodyVariedadPropuesta, piErrorBase, piErrorVariedad, piInterpretarError, piTextoHuerfanos, piLineasDelta, piPlanPropuesta, piPropuestaVacia };
}
