// ── Precios · Producción › Códigos: reglas puras de las tarjetas (copiar de la anterior, teclado, guardar → validar, foco) ──
// Script clásico, sin DOM (test/precios_prod_codigos_flujo.test.js). Cargar DESPUÉS de precios_prod_codigos_env.js y ANTES del uso
// que hacen precios_prod_codigos_grilla.js / _env.js en tiempo de ejecución (sólo se llaman desde eventos, no al cargar).

if (typeof module === 'object' && module.exports) Object.assign(globalThis, require('./precios_prod_codigos_env.js'));

// Orden de los campos de una tarjeta: es el orden del DOM (Tab) y el de Enter. 'ins' = las tildes de insumos (Con receta).
const PRCF_ORDEN_ENV = ['plu', 'kg', 'granel', 'envase', 'tapa', 'extras', 'min'];
const PRCF_ORDEN_REC = ['plu', 'kg', 'ins'];
const PRCF_ROTULO = { granel: 'la materia prima', envase: 'el envase', tapa: 'la tapa', extras: 'los extras' };

// Tarjeta inmediatamente anterior que se puede usar de modelo (salta las "Sin SIGA", que no tienen composición).
function prcfAnterior(filas, f) {
  for (let i = filas.indexOf(f) - 1; i >= 0; i--) if (!filas[i].sinSiga) return filas[i];
  return null;
}
// Copia un espacio de composición (granel | envase | tapa | extras) de `ant` a `f` → { campos } | { error }. No muta.
// Los espacios simples sólo se copian si están vacíos; de los extras se suman los que `f` todavía no tiene.
function prcfCopiar(f, ant, slot) {
  if (!ant) return { error: 'No hay una tarjeta anterior de donde copiar' };
  const rot = PRCF_ROTULO[slot];
  if (slot === 'extras') {
    const nuevos = (ant.extras || []).filter(x => !prcEnvErrorItem(f, 'extras', x.plu)).map(x => ({ plu: x.plu, nombre: x.nombre || null, cantidad: x.cantidad ?? '1' }));
    if (!nuevos.length) return { error: (ant.extras || []).length ? 'Los extras de la tarjeta anterior ya están en esta' : 'La tarjeta anterior no tiene extras' };
    return { campos: { extras: [...(f.extras || []), ...nuevos] } };
  }
  if (!['granel', 'envase', 'tapa'].includes(slot)) return { error: 'Espacio inválido' };
  if (f[slot]) return { error: `Ya tiene ${rot}: quitala para copiar` };
  const src = ant[slot];
  if (!src) return { error: `La tarjeta anterior no tiene ${rot}` };
  const error = prcEnvErrorItem(f, slot, src.plu);
  if (error) return { error };
  const item = slot === 'granel' ? { plu: src.plu, nombre: src.nombre || null } : { plu: src.plu, nombre: src.nombre || null, cantidad: src.cantidad ?? '1' };
  return { campos: { [slot]: item, prop: { ...(f.prop || {}), [slot]: false } } };
}
// Espacios que la tarjeta `f` puede copiar de `ant` (los que muestran el botón "↑").
const prcfCopiables = (f, ant) => (ant ? ['granel', 'envase', 'tapa', 'extras'].filter(s => !prcfCopiar(f, ant, s).error) : []);

// Enter: del campo `actual` al próximo disponible de la misma tarjeta; en el último, al código de la siguiente (nunca crea tarjetas).
// disponibles = campos que hoy se pueden enfocar (un espacio con ítem elegido no tiene buscador). → { tarjeta, campo } | null
function prcfDestinoEnter({ orden, disponibles, actual, haySiguiente }) {
  const i = orden.indexOf(actual);
  if (i < 0) return null;
  const campo = orden.slice(i + 1).find(k => disponibles.includes(k));
  if (campo) return { tarjeta: 'misma', campo };
  return haySiguiente ? { tarjeta: 'siguiente', campo: 'plu' } : null;
}
const prcfClaveCampo = c => (String(c).startsWith('t:') ? 'ins' : c);

// Borde de la tarjeta: 'err' (algún error o estado de error), 'aviso' (SIGA caído, faltantes o costo que cambió) o ''.
function prcfNivelTarjeta(f, tValidacion) {
  if (Object.values(f.err || {}).some(Boolean) || (f.estado && f.estado.t === 'err')) return 'err';
  if (f.estado && f.estado.t === 'caido') return 'aviso';
  return !f.sinSiga && !f.editada && ['faltantes', 'cambio'].includes(tValidacion) ? 'aviso' : '';
}

// Guardar y validar en una acción. guardar() → Promise<boolean>; cuantos() → cuántos códigos se pueden validar YA guardado;
// validar() → Promise<{ tipo:'ok', omitidos } | { tipo:'red'|'siga'|'conflicto'|'error', msg }> (prceInterpretar).
// Si no guardó, no valida nada. → { estado: 'no-guardo' | 'guardo' | 'listo' | 'guardo-sin-validar', n?, omitidos?, msg? }
async function prcfGuardarYValidar({ guardar, cuantos, validar }) {
  if (!(await guardar())) return { estado: 'no-guardo' };
  const n = cuantos();
  if (!n) return { estado: 'guardo', n: 0 };
  const x = await validar();
  return x.tipo === 'ok' ? { estado: 'listo', n, omitidos: x.omitidos || [] } : { estado: 'guardo-sin-validar', n, msg: x.msg };
}
// Texto para el usuario ('' = sin aviso propio: si no guardó, el motivo ya lo muestra el guardado).
function prcfMensaje(res) {
  if (res.estado === 'guardo-sin-validar') return `Se guardó, pero no se pudo validar: reintentá${res.msg ? ` (${res.msg})` : ''}`;
  if (res.estado === 'guardo') return 'Códigos guardados. No hay códigos para validar';
  if (res.estado === 'listo') return `Códigos guardados y ${res.n === 1 ? '1 validado' : res.n + ' validados'}`;
  return '';
}

// Selector para devolver el foco al mismo campo tras repintar. d = dataset del elemento activo. → string | null
function prcfSelectorFoco(d) {
  if (!d) return null;
  if (d.busca && d.rid) return `.prct[data-rid="${d.rid}"] [data-busca="${d.busca}"]`;
  if (d.q && d.rid) return `.prct[data-rid="${d.rid}"] [data-q="${d.q}"][data-slot="${d.slot}"]`;
  if (d.c && d.rid) return `.prct[data-rid="${d.rid}"] [data-c="${d.c}"]`;
  return null;
}

if (typeof module === 'object' && module.exports) {
  module.exports = { PRCF_ORDEN_ENV, PRCF_ORDEN_REC, prcfAnterior, prcfCopiar, prcfCopiables, prcfDestinoEnter, prcfClaveCampo, prcfNivelTarjeta, prcfGuardarYValidar, prcfMensaje, prcfSelectorFoco };
}
