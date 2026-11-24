'use strict';
const express = require('express');
const produccion = require('../lib/precios_produccion');
const herencia = require('../lib/precios_produccion_herencia');
const { crearEnSiga } = require('./rutas_precios_produccion_envasado');

// ── Precios › Producción, spec 2026-11-24: catálogo de insumos + minutos de MO por producto/familia y delta por variedad ──
// Con receta: base en producto.catalogoInsumos/minutosDefault, delta en recetas[rid].insumosDelta (sello producto.actualizado).
// Envasado: base en familias[f].catalogoInsumos/minutosDefault con su propio sello familias[f].actualizado (conserva costoKg);
// delta en producto.insumosDelta (sello del producto). El código sigue guardando insumos y minutosPorUnidad resueltos (copia):
// costeo, formulaParaSiga, snapshots y Validar no cambian. "Aplicar" es la única ruta que copia el catálogo a los códigos.
// Lo monta rutas_precios_produccion_presentaciones con los helpers de siempre. Errores de entrada 200 { error }; 409/503 con status.

const esEnvasado = p => !!p && p.tipo === 'envasado';
const objeto = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const campoInsumos = p => (esEnvasado(p) ? 'componentes' : 'insumos');
const CAMPOS_APLICAR = ['cantidad', 'rol'];

// Base del catálogo: Con receta = el producto; Envasado = la entrada de su familia.
function baseDe(datos, p) {
  if (!esEnvasado(p)) return { origen: 'producto', actualizado: p.actualizado || '', catalogo: p.catalogoInsumos || [], minutosDefault: p.minutosDefault ?? null };
  const e = produccion.entradaFamilia(datos.familias, p.familia);
  return { origen: 'familia', familia: p.familia || '', actualizado: e.actualizado || '', catalogo: e.catalogoInsumos || [], minutosDefault: e.minutosDefault ?? null };
}
const deltaDe = (p, recetaId) => (esEnvasado(p) ? p.insumosDelta : ((p.recetas || {})[recetaId] || {}).insumosDelta) || null;
const efectivoDe = (datos, p, recetaId) => herencia.catalogoEfectivo(baseDe(datos, p), deltaDe(p, recetaId));

// Variedades que heredan de la base: Con receta = recetas con varianteDe; Envasado = las variedades (productos) de la familia.
function variedadesDe(datos, id) {
  const p = datos.productos[id];
  if (esEnvasado(p)) {
    return produccion.idsDeFamilia(datos.productos, p.familia).map(pid => ({ productoId: pid, recetaId: null, id: pid, nombre: datos.productos[pid].nombre, delta: datos.productos[pid].insumosDelta || null }));
  }
  return Object.entries(p.recetas || {}).filter(([, r]) => r && r.varianteDe)
    .map(([rid, r]) => ({ productoId: id, recetaId: rid, id: rid, nombre: r.nombre, delta: r.insumosDelta || null }));
}
// Códigos SIGA de una variedad (las claves n-… viejas no se tocan): [[plu, presentación]].
const codigosDe = (p, recetaId) => Object.entries(p.presentaciones || {}).filter(([k, pr]) => /^\d+$/.test(k) && (esEnvasado(p) || pr.recetaId === recetaId));

// Producto con el delta de la variedad reemplazado (null = hereda todo). No muta.
function conDelta(p, recetaId, delta) {
  const poner = o => { const { insumosDelta: _viejo, ...r } = o; return delta ? { ...r, insumosDelta: delta } : r; };
  return esEnvasado(p) ? poner(p) : { ...p, recetas: { ...p.recetas, [recetaId]: poner(p.recetas[recetaId]) } };
}

// datos con la base nueva; los delta de las variedades pierden las quitas que la base ya no tiene (sellan si cambian).
function conBase(datos, id, variedades, { catalogo, minutosDefault }, t) {
  const p = datos.productos[id];
  const cambia = v => JSON.stringify(herencia.podarDelta(v.delta, catalogo)) !== JSON.stringify(v.delta);
  if (!esEnvasado(p)) {
    const podado = variedades.filter(cambia).reduce((q, v) => conDelta(q, v.recetaId, herencia.podarDelta(v.delta, catalogo)), p);
    return { ...datos, productos: { ...datos.productos, [id]: { ...podado, catalogoInsumos: catalogo, minutosDefault, actualizado: t } } };
  }
  const e = produccion.entradaFamilia(datos.familias, p.familia);
  const familias = produccion.conEntradaFamilia(datos.familias, p.familia || '', { ...e, catalogoInsumos: catalogo, minutosDefault, actualizado: t });
  const podados = Object.fromEntries(variedades.filter(cambia).map(v => [v.productoId, { ...conDelta(datos.productos[v.productoId], null, herencia.podarDelta(v.delta, catalogo)), actualizado: t }]));
  return { ...datos, familias, productos: { ...datos.productos, ...podados } };
}

// Nombres de SIGA para mostrar: si SIGA cae, nombre null (una lectura no se bloquea por eso).
function crearNombresSuaves(costosPorPlu) {
  return async plus => {
    try { return await costosPorPlu([...new Set(plus.map(String))]); } catch (err) {
      console.error('[precios produccion] nombres de insumos:', err.message);
      return new Map();
    }
  };
}
const conNombre = (lista, nombres) => lista.map(it => ({ ...it, rol: it.rol || null, nombre: (nombres.get(String(it.plu)) || {}).nombre || null }));

module.exports = function crearRutasInsumos(deps) {
  const { ruta, entrada, leer, guardar, mutarProducto, costosPorPlu, costearProductos, fallar, ErrorEntrada, validarId, idProducto, PLU, ID_RECETA } = deps;
  const enSiga = crearEnSiga(costosPorPlu, ErrorEntrada);
  const costearSeguro = crearEnSiga(([d, ids]) => costearProductos(d, ids), ErrorEntrada); // mismo 503 que el chequeo
  const nombresSuaves = crearNombresSuaves(costosPorPlu);
  const router = express.Router();
  const URL = '/api/precios/produccion/productos/:id/insumos';

  const productoDe = (datos, id) => { if (!Object.hasOwn(datos.productos, id)) fallar(`producto ${id} no encontrado`); return datos.productos[id]; };
  // Con receta: la variedad (receta con varianteDe) del pedido; Envasado: null (el producto es la variedad).
  function variedadPedida(p, v, obligatoria) {
    if (esEnvasado(p)) return null;
    if (v == null || v === '') return obligatoria ? fallar('recetaId: falta la variedad') : null;
    const rid = validarId(v, ID_RECETA, 'recetaId');
    const r = (p.recetas || {})[rid];
    if (!r) fallar('recetaId: la variedad no existe en este producto');
    if (!r.varianteDe) fallar('recetaId: elegí una variedad, no la receta base');
    return rid;
  }
  async function existenEnSiga(plus, campo) {
    const nombres = await enSiga(plus);
    const falta = plus.find(plu => !nombres.has(plu));
    if (falta) fallar(`${campo}: el PLU ${falta} no existe en SIGA`);
  }

  async function vista(datos, id, recetaId) {
    const p = datos.productos[id];
    const base = baseDe(datos, p);
    const conVariedad = esEnvasado(p) || recetaId != null;
    const efectivo = conVariedad ? efectivoDe(datos, p, recetaId) : null;
    const nombres = await nombresSuaves([...base.catalogo, ...(efectivo ? efectivo.catalogo : [])].map(it => it.plu));
    return {
      id, tipo: esEnvasado(p) ? 'envasado' : 'receta', recetaId, actualizado: p.actualizado || '',
      base: { ...base, catalogo: conNombre(base.catalogo, nombres) },
      delta: conVariedad ? deltaDe(p, recetaId) : null,
      efectivo: efectivo && { ...efectivo, catalogo: conNombre(efectivo.catalogo, nombres) },
    };
  }

  router.get(URL, ruta(async (req) => {
    const id = idProducto(req);
    const datos = leer();
    return vista(datos, id, variedadPedida(productoDe(datos, id), req.query.recetaId, false));
  }));

  // Catálogo base. SIGA se consulta antes de leer: entre lectura y escritura no hay await.
  router.put(`${URL}/base`, ruta(async (req) => {
    const id = idProducto(req);
    const b = objeto(req.body);
    if (typeof b.actualizado !== 'string') fallar('actualizado: falta (el base.actualizado que trajo GET .../insumos)');
    const catalogo = entrada(() => produccion.validarCatalogo(b.catalogo));
    const minutosDefault = entrada(() => produccion.validarMinutosDefault(b.minutosDefault));
    await existenEnSiga(catalogo.map(it => it.plu), 'catalogo');
    const datos = leer();
    const base = baseDe(datos, productoDe(datos, id));
    if (b.actualizado !== base.actualizado) throw new ErrorEntrada('otro usuario cambió este catálogo: recargá para ver lo último', 409, { actualizado: base.actualizado || null });
    const variedades = variedadesDe(datos, id);
    const huerfanos = herencia.huerfanosCatalogo(variedades, catalogo);
    if (huerfanos.length) throw new ErrorEntrada('el catálogo base quita insumos que sobrescriben estas variedades', 409, { huerfanos });
    guardar(conBase(datos, id, variedades, { catalogo, minutosDefault }, new Date().toISOString()));
    return vista(leer(), id, null);
  }));

  // Delta de una variedad (null = vuelve a heredar todo). Los extras tienen que existir en SIGA.
  router.put(`${URL}/variedad`, ruta(async (req) => {
    const id = idProducto(req);
    const b = objeto(req.body);
    if (typeof b.actualizado !== 'string') fallar('actualizado: falta (el valor que trajo GET .../insumos)');
    const extras = Array.isArray(objeto(b.delta).extras) ? b.delta.extras : [];
    const nombres = await enSiga(extras.map(e => String(objeto(e).plu ?? '').trim()).filter(x => PLU.test(x)));
    let recetaId = null;
    mutarProducto(id, (p, datos) => {
      recetaId = variedadPedida(p, b.recetaId, true);
      const delta = entrada(() => produccion.validarInsumosDelta(b.delta, baseDe(datos, p).catalogo));
      const falta = ((delta && delta.extras) || []).find(e => !nombres.has(e.plu));
      if (falta) fallar(`extras: el PLU ${falta.plu} no existe en SIGA`);
      return conDelta(p, recetaId, delta);
    }, b.actualizado);
    return vista(leer(), id, recetaId);
  }));

  // Propuesta desde los códigos actuales (solo lee).
  router.get(`${URL}/propuesta`, ruta(async (req) => {
    const id = idProducto(req);
    const datos = leer();
    productoDe(datos, id);
    const variedades = variedadesDe(datos, id);
    const r = herencia.catalogoDesdeCodigos(variedades.map(v => ({ id: v.id, nombre: v.nombre,
      codigos: codigosDe(datos.productos[v.productoId], v.recetaId).map(([, pr]) => ({ insumos: herencia.insumosDe(pr), minutosPorUnidad: pr.minutosPorUnidad ?? null })) })));
    return { base: r.base, variedades: r.variedades.map((x, i) => ({ id: variedades[i].productoId, recetaId: variedades[i].recetaId, nombre: x.nombre, delta: x.delta })) };
  }));

  function validarAplicar(b, p) {
    if (!['insumo', 'minutos'].includes(b.que)) fallar("que: debe ser 'insumo' o 'minutos'");
    const plu = b.que === 'insumo' ? validarId(b.plu, PLU, 'plu') : null;
    const campos = b.campos == null ? CAMPOS_APLICAR : b.campos;
    if (!Array.isArray(campos) || !campos.length || campos.some(c => !CAMPOS_APLICAR.includes(c))) fallar("campos: lista con 'cantidad' y/o 'rol'");
    if (!['variedad', 'producto'].includes(b.alcance)) fallar("alcance: debe ser 'variedad' o 'producto'");
    const recetaId = b.alcance === 'variedad' ? variedadPedida(p, b.recetaId, true) : null;
    return { que: b.que, plu, campos, alcance: b.alcance, recetaId };
  }

  // Copia el valor efectivo a los códigos: simulación (no escribe, costea antes/después) o confirmar (todo o nada).
  router.post(`${URL}/aplicar`, ruta(async (req) => {
    const id = idProducto(req);
    const b = objeto(req.body);
    const datos = leer();
    const pedido = validarAplicar(b, productoDe(datos, id));
    const plan = planAplicar(datos, id, pedido);
    const ids = Object.keys(plan.productos);
    if (b.confirmar !== true) return simulacion(datos, plan, ids);
    const act = objeto(b.actualizados);
    const sinAct = ids.filter(pid => typeof act[pid] !== 'string');
    if (sinAct.length) fallar(`actualizados: falta el de ${sinAct.join(', ')} (el valor que trajo GET .../insumos o .../codigos)`);
    const viejo = ids.find(pid => act[pid] !== (datos.productos[pid].actualizado || ''));
    if (viejo) throw new ErrorEntrada('otro usuario cambió un producto: recargá y volvé a simular', 409, { productoId: viejo, actualizado: datos.productos[viejo].actualizado || null });
    const t = new Date().toISOString();
    const nuevos = Object.fromEntries(ids.map(pid => [pid, { ...plan.productos[pid], actualizado: t }]));
    guardar({ ...datos, productos: { ...datos.productos, ...nuevos } }); // una sola escritura, sin await desde leer()
    return { simulacion: false, codigos: plan.cambios.length, guardados: ids.map(pid => ({ productoId: pid, actualizado: t })) };
  }));

  async function simulacion(datos, plan, ids) {
    const despues = { ...datos, productos: { ...datos.productos, ...plan.productos } };
    const [a, d] = ids.length ? await Promise.all([costearSeguro([datos, ids]), costearSeguro([despues, ids])]) : [null, null];
    const costo = (r, c) => (((r.costeados[c.productoId] || {}).presentaciones || {})[c.plu] || {}).costoUnidad ?? null;
    return { simulacion: true, codigos: plan.cambios.length,
      cambios: plan.cambios.map(c => ({ ...c, costoAntes: costo(a, c), costoDespues: costo(d, c) })), omitidos: plan.omitidos };
  }

  return router;
};

// Plan de "Aplicar" (puro): → { productos: { productoId: producto nuevo }, cambios, omitidos }. Alcance 'producto' = todas las
// variedades que heredan sin sobrescribir; las que sobrescriben (o tienen minutos propios) van a omitidos.
function planAplicar(datos, id, pedido) {
  const p = datos.productos[id];
  const todas = variedadesDe(datos, id);
  const objetivos = pedido.alcance === 'producto' ? todas : todas.filter(v => (esEnvasado(p) ? v.productoId === id : v.recetaId === pedido.recetaId));
  const productos = {}, cambios = [], omitidos = [];
  for (const v of objetivos) {
    const prod = productos[v.productoId] || datos.productos[v.productoId];
    const r = planVariedad(datos, prod, v, pedido);
    if (r.motivo) { omitidos.push({ id: v.productoId, recetaId: v.recetaId, motivo: r.motivo }); continue; }
    if (!r.cambios.length) continue;
    productos[v.productoId] = r.producto;
    cambios.push(...r.cambios);
  }
  return { productos, cambios, omitidos };
}

function motivoOmitir(v, pedido, ef) {
  const d = v.delta || {};
  if (pedido.que === 'minutos') {
    if (pedido.alcance === 'producto' && d.minutosDefault != null) return 'tiene minutos propios';
    return ef.minutos == null ? 'sin minutos definidos' : null;
  }
  if (pedido.alcance === 'producto' && Object.hasOwn(d.sobrescribe || {}, pedido.plu)) return 'sobrescribe este insumo';
  return ef.catalogo.some(it => it.plu === pedido.plu) ? null : 'no tiene este insumo en su catálogo';
}

// Códigos de una variedad con el valor efectivo copiado. Sólo los que cambian; validado se conserva (Validar mostrará "cambió").
function planVariedad(datos, prod, v, pedido) {
  const ef = efectivoDe(datos, prod, v.recetaId);
  const motivo = motivoOmitir(v, pedido, ef);
  if (motivo) return { motivo };
  const item = ef.catalogo.find(it => it.plu === pedido.plu);
  const campo = campoInsumos(prod);
  const cambios = [];
  const presentaciones = { ...prod.presentaciones };
  for (const [plu, pr] of codigosDe(prod, v.recetaId)) {
    const lista = pr[campo] || [];
    const minutos = pr.minutosPorUnidad ?? null;
    if (pedido.que === 'minutos') {
      if (minutos === ef.minutos) continue;
      presentaciones[plu] = { ...pr, minutosPorUnidad: ef.minutos };
      cambios.push({ productoId: v.productoId, recetaId: v.recetaId, plu, antes: { minutos }, despues: { minutos: ef.minutos } });
      continue;
    }
    const it = lista.find(x => String(x.plu) === pedido.plu);
    if (!it) continue;
    const cantidad = pedido.campos.includes('cantidad') ? item.cantidad : it.cantidad;
    const rol = pedido.campos.includes('rol') ? item.rol : (it.rol || null);
    if (cantidad === it.cantidad && rol === (it.rol || null)) continue;
    const { rol: _r, ...sinRol } = it;
    const nuevo = { ...sinRol, cantidad, ...(rol ? { rol } : {}) };
    presentaciones[plu] = { ...pr, [campo]: lista.map(x => (x === it ? nuevo : x)) };
    cambios.push({ productoId: v.productoId, recetaId: v.recetaId, plu, antes: { cantidad: it.cantidad, rol: it.rol || null, minutos }, despues: { cantidad, rol, minutos } });
  }
  return { producto: { ...prod, presentaciones }, cambios };
}

module.exports.efectivoDe = efectivoDe;
module.exports.crearNombresSuaves = crearNombresSuaves;
module.exports.conNombre = conNombre;
module.exports.planAplicar = planAplicar;
