'use strict';
const express = require('express');
const produccion = require('../lib/precios_produccion');
const { insumosDe, esVariedad } = require('../lib/precios_produccion_herencia');
const { crearEnSiga } = require('./rutas_precios_produccion_envasado');
const insumosRutas = require('./rutas_precios_produccion_insumos');

// ── Precios › Producción, rediseño 2026-11-20 (F1): grilla de Códigos por variedad y chequeo de PLU ──────────────────
// Lo monta routes/rutas_precios_produccion.js con sus helpers (leer, mutarProducto, ruta…): mismo archivo de datos, misma
// convención { error } y mismo sello producto.actualizado. Un código SIEMPRE existe en SIGA y no tiene otro dueño: no se
// crean claves n-… (las existentes se listan como sinSiga y sólo se vinculan/borran con las rutas de siempre).
// SIGA caído → 503 y no se escribe nada.

const CODIGOS_MAX = 100;
const CACHE_MS = 60 * 1000;

module.exports = function crearRutasCodigos(deps) {
  const { ruta, leer, mutarProducto, costosPorPlu, fallar, ErrorEntrada, validarId, idProducto, PLU, ID_PRODUCTO, ID_RECETA } = deps;
  const router = express.Router();

  // PLUs → Map plu → nombre (sólo los que existen). Falla la consulta → 503 (crearEnSiga, compartido con Envasado).
  const filasSiga = crearEnSiga(costosPorPlu, ErrorEntrada);
  const enSiga = async plus => new Map([...(await filasSiga(plus))].map(([plu, f]) => [plu, f.nombre || null]));
  // Caché corta sólo para el chequeo por celda (el guardado consulta siempre).
  // ponytail: Map sin tope, se limpia por vencimiento al consultar; alcanza para decenas de PLUs tipeados.
  const cache = new Map();
  async function enSigaCacheado(plu) {
    const c = cache.get(plu);
    if (c && Date.now() - c.t < CACHE_MS) return c;
    const nombres = await enSiga([plu]);
    const nuevo = { t: Date.now(), existe: nombres.has(plu), nombre: nombres.get(plu) || null };
    cache.set(plu, nuevo);
    return nuevo;
  }

  // Chequeo por celda: ?productoId=&recetaId= es "quién edita" (su propio PLU no cuenta como dueño).
  router.get('/api/precios/produccion/plu/:plu/chequeo', ruta(async (req) => {
    const plu = validarId(req.params.plu, PLU, 'plu');
    const productoId = req.query.productoId ? validarId(req.query.productoId, ID_PRODUCTO, 'productoId') : null;
    const recetaId = req.query.recetaId ? validarId(req.query.recetaId, ID_RECETA, 'recetaId') : null;
    const { existe, nombre } = await enSigaCacheado(plu);
    return { plu, existe, nombre, duenio: produccion.duenioDe(leer().productos, plu, productoId, recetaId) };
  }));

  // Importar receta: fórmula activa de un código de SIGA. Solo lectura. SIGA caído → 503 (crearEnSiga).
  const formulaSiga = crearEnSiga(deps.formulaDePlu, ErrorEntrada);
  const nombresSuaves = insumosRutas.crearNombresSuaves(costosPorPlu);
  // Vista de Códigos. Con receta: + catálogo efectivo de la variedad (con nombre de SIGA; SIGA caído → nombre null) y sus
  // minutos. Envasado: granel, envase, tapa y extras por código con nombre de SIGA (spec 2026-11-24).
  async function vistaConCatalogo(datos, id, recetaId) {
    const p = datos.productos[id];
    if (p.tipo === 'envasado') return vistaEnvasado(id, p, await nombresSuaves(plusEnvasado(p)));
    const ef = insumosRutas.efectivoDe(datos, p, recetaId);
    const nombres = await nombresSuaves(ef.catalogo.map(it => it.plu));
    return { ...vistaCodigos(id, p, recetaId), catalogo: insumosRutas.conNombre(ef.catalogo, nombres), minutos: ef.minutos };
  }
  router.get('/api/precios/produccion/siga/formula/:plu', ruta(async (req) => {
    const plu = validarId(req.params.plu, PLU, 'plu');
    const f = await formulaSiga(plu);
    if (!f) fallar(`El código ${plu} no existe en SIGA`);
    if (!f.componentes.length) fallar(`El código ${plu} no tiene fórmula en SIGA`);
    return f;
  }));

  router.get('/api/precios/produccion/productos/:id/codigos', ruta(async (req) => {
    const id = idProducto(req);
    const datos = leer();
    if (!Object.hasOwn(datos.productos, id)) fallar(`producto ${id} no encontrado`);
    const p = datos.productos[id];
    return vistaConCatalogo(datos, id, recetaDelPedido(p, req.query.recetaId));
  }));

  // Guardado por lote de una variedad (Con receta: recetaId; Envasado: el producto es la variedad). Reemplaza los códigos SIGA
  // de la variedad por los del body (los que no vienen se quitan); las claves n-… quedan como están. Todo o nada.
  router.put('/api/precios/produccion/productos/:id/codigos', ruta(async (req) => {
    const id = idProducto(req);
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const lista = b.codigos;
    if (!Array.isArray(lista) || lista.length > CODIGOS_MAX) fallar(`codigos: debe ser una lista de hasta ${CODIGOS_MAX}`);
    if (typeof b.actualizado !== 'string') fallar('actualizado: falta (el valor que trajo GET .../codigos; "" si el producto nunca se guardó)');
    const plus = lista.map(c => String((c && c.plu) ?? '').trim());
    // Un solo chequeo de SIGA para todo el lote: códigos y, en Envasado, granel/envase/tapa/extras de cada fila.
    const nombres = await enSiga([...new Set([...plus, ...lista.flatMap(plusDeFilaEnvasado)])].filter(x => PLU.test(x)));
    let quitados = [];
    const producto = mutarProducto(id, (p, datos) => {
      const recetaId = recetaDelPedido(p, b.recetaId);
      const errores = [];
      const limpios = lista.map((c, i) => {
        try { return [plus[i], validarFila(c, plus[i], { p, id, recetaId, datos, nombres, vistos: plus.slice(0, i), todos: plus })]; } catch (err) {
          errores.push({ fila: i, plu: plus[i], error: err.message });
          return null;
        }
      });
      if (errores.length) throw new ErrorEntrada(`hay ${errores.length} código(s) con error: no se guardó nada`, 200, { errores });
      const propio = (clave, pr) => PLU.test(clave) && (p.tipo === 'envasado' || pr.recetaId === recetaId);
      const antes = p.presentaciones || {};
      const nuevos = new Set(plus);
      quitados = Object.entries(antes).filter(([k, pr]) => propio(k, pr) && !nuevos.has(k)).map(([k]) => k);
      const resto = Object.fromEntries(Object.entries(antes).filter(([k, pr]) => !propio(k, pr)));
      const conValidado = Object.fromEntries(limpios.map(([plu, pr]) => [plu, antes[plu] && antes[plu].validado ? { ...pr, validado: antes[plu].validado } : pr]));
      return { ...p, presentaciones: { ...resto, ...conValidado } };
    }, b.actualizado);
    return { ...(await vistaConCatalogo(leer(), id, recetaDelPedido(producto, b.recetaId))), quitados };
  }));

  // Una fila del lote → presentación limpia (forma guardada de su clase). Mismos validadores que las rutas de siempre.
  function validarFila(c, plu, { p, id, recetaId, datos, nombres, vistos, todos }) {
    const f = c && typeof c === 'object' ? c : {};
    if (!PLU.test(plu)) throw new Error('plu: debe ser un código de SIGA (numérico)');
    if (vistos.includes(plu)) throw new Error(`plu: ${plu} repetido en el lote`);
    if (!nombres.has(plu)) throw new Error(`plu: el PLU ${plu} no existe en SIGA`);
    const previa = (p.presentaciones || {})[plu];
    if (p.tipo === 'envasado') {
      const v = produccion.validarPresentacionEnvasada(f, datos.productos, { plu, productoId: id, plusLote: todos });
      const falta = produccion.camposPluEnvasado(v).find(([, x]) => !nombres.has(x));
      if (falta) throw new Error(`${falta[0]}: el PLU ${falta[1]} no existe en SIGA`);
      return v;
    }
    const insumos = f.insumos == null ? [] : f.insumos;
    // Minutos: la fila ya no los manda. Conserva los del código previo; uno nuevo copia los efectivos de la variedad.
    const minutos = previa ? previa.minutosPorUnidad : insumosRutas.efectivoDe(datos, p, recetaId).minutos;
    const opc = minutos == null ? {} : { minutosPorUnidad: minutos };
    if (previa && previa.recetaId !== recetaId) throw new Error(`plu: ${plu} ya es de la variedad "${(p.recetas[previa.recetaId] || {}).nombre || previa.recetaId}"`);
    const nombre = previa && previa.nombre ? { nombre: previa.nombre } : {};
    return produccion.validarPresentacion({ recetaId, kgPorUnidad: f.kgPorUnidad, insumos, ...opc, ...nombre, mayorista: f.mayorista }, p, datos.productos, { plu, productoId: id });
  }

  // Con receta: recetaId obligatorio y tiene que ser una variedad (las presentaciones salen de variedades). Envasado: null.
  function recetaDelPedido(p, recetaId) {
    if (p.tipo === 'envasado') return null;
    const r = (p.recetas || {})[recetaId];
    if (typeof recetaId !== 'string' || !r) fallar('recetaId: la variedad no existe en este producto');
    if (!esVariedad(p, recetaId)) fallar('recetaId: elegí una variedad, no la receta base');
    return recetaId;
  }

  router.use(insumosRutas(deps)); // spec 2026-11-24: catálogo de insumos y minutos
  return router;
};

// PLUs que trae una fila de Envasado en el body (granel, envase, tapa, extras), sin validar: sólo para el chequeo de SIGA.
function plusDeFilaEnvasado(c) {
  const f = c && typeof c === 'object' ? c : {};
  const pl = x => String((x && typeof x === 'object' ? x.plu : null) ?? '').trim();
  return [String(f.granelPlu ?? '').trim(), pl(f.envase), pl(f.tapa), ...(Array.isArray(f.extras) ? f.extras.map(pl) : [])];
}
// PLUs guardados de una variedad envasada (códigos, granel y componentes) para traer sus nombres.
const plusEnvasado = p => Object.entries(p.presentaciones || {})
  .flatMap(([plu, pr]) => [plu, pr.granelPlu, ...(pr.componentes || []).map(c => c.plu)]).filter(x => /^\d+$/.test(String(x ?? '')));

// Códigos de una variedad envasada en la forma de la API: { granelPlu, envase, tapa, extras, minutosPorUnidad } con nombres.
function vistaEnvasado(id, p, nombres) {
  const nom = plu => (plu == null ? null : (nombres.get(String(plu)) || {}).nombre || null);
  const item = c => (c ? { plu: String(c.plu), nombre: nom(c.plu), cantidad: c.cantidad } : null);
  const codigos = Object.entries(p.presentaciones || {}).map(([plu, pr]) => {
    const cs = pr.componentes || [];
    return {
      plu, sinSiga: produccion.CLAVE_PROVISORIA.test(plu), nombre: pr.nombre || nom(plu), kgPorUnidad: pr.kgPorUnidad,
      granelPlu: pr.granelPlu ?? null, granelNombre: nom(pr.granelPlu),
      envase: item(cs.find(c => c.rol === 'envase')), tapa: item(cs.find(c => c.rol === 'tapa')),
      extras: cs.filter(c => c.rol === 'extra').map(item), minutosPorUnidad: pr.minutosPorUnidad ?? null, mayorista: pr.mayorista || null,
    };
  });
  return { id, tipo: 'envasado', recetaId: null, actualizado: p.actualizado || '', codigos };
}

// Códigos de una variedad Con receta (insumos con rol). sinSiga = clave n-… vieja.
function vistaCodigos(id, p, recetaId) {
  const codigos = Object.entries(p.presentaciones || {})
    .filter(([, pr]) => p.tipo === 'envasado' || pr.recetaId === recetaId)
    .map(([plu, pr]) => ({
      plu, sinSiga: produccion.CLAVE_PROVISORIA.test(plu), nombre: pr.nombre || null, kgPorUnidad: pr.kgPorUnidad,
      minutosPorUnidad: pr.minutosPorUnidad ?? null, insumos: insumosDe(pr), mayorista: pr.mayorista || null,
    }));
  return { id, tipo: p.tipo === 'envasado' ? 'envasado' : 'receta', recetaId, actualizado: p.actualizado || '', codigos };
}

module.exports.duenioDe = produccion.duenioDe; // compat: la fuente es lib/precios_produccion
module.exports.vistaCodigos = vistaCodigos;
module.exports.vistaEnvasado = vistaEnvasado;
