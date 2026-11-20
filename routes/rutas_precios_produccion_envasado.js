'use strict';
const express = require('express');
const produccion = require('../lib/precios_produccion');

// ── Precios › Producción, rediseño 2026-11-20 (F2): Envasado en el mismo editor ─────────────────────────────────────
// Árbol familia › variedad (alta/baja/renombrado por nodo) y pestaña Granel. Los PLUs de cada variedad se guardan por el
// lote de Códigos (rutas_precios_produccion_presentaciones); el costo/kg de la familia, por PUT familias/:f/costo; la baja
// de una variedad, por DELETE productos/:id. Lo monta routes/rutas_precios_produccion.js con sus helpers. Cada escritura
// sella producto.actualizado; las de una variedad exigen el actualizado que leyó el editor (409 si cambió).
// Granel siempre en SIGA: SIGA caído → 503 y no se escribe.

const MSG_SIGA = 'No se pudo verificar en SIGA, reintentá';
const claveTexto = s => String(s || '').trim().toLowerCase();

// PLUs → Map plu → fila SIGA (sólo los que existen). Falla la consulta → 503. Compartido con la grilla de Códigos.
function crearEnSiga(costosPorPlu, ErrorEntrada) {
  return async function enSiga(plus) {
    try { return await costosPorPlu(plus); } catch (err) {
      console.error('[precios produccion] chequeo SIGA:', err.message);
      throw new ErrorEntrada(MSG_SIGA, 503);
    }
  };
}

module.exports = function crearRutasEnvasado(deps) {
  const { ruta, entrada, esObjeto, leer, guardar, mutarProducto, costosPorPlu, costeoVigente, armarCostoDe, fallar, ErrorEntrada, validarId, idProducto, PLU, idNuevo, hoy } = deps;
  const enSiga = crearEnSiga(costosPorPlu, ErrorEntrada);
  const router = express.Router();
  const ahora = () => new Date().toISOString();

  async function granelEnSiga(v) {
    const plu = validarId(v, PLU, 'granelPlu');
    if (!(await enSiga([plu])).has(plu)) fallar(`granelPlu: el PLU ${plu} no existe en SIGA`);
    return plu;
  }
  // Nombre de variedad único dentro de su familia (sin mayúsculas ni espacios de más).
  function nombreLibre(productos, familia, nombre, propioId = null) {
    const repetida = produccion.idsDeFamilia(productos, familia).find(id => id !== propioId && claveTexto(productos[id].nombre) === claveTexto(nombre));
    if (repetida) fallar(`nombre: ya existe la variedad "${productos[repetida].nombre}" en la familia`);
  }

  router.get('/api/precios/produccion/envasado/arbol', ruta(async () => {
    const d = leer();
    return { familias: arbolEnvasado(d.productos, d.familias) };
  }));

  // Alta de variedad (y de familia, si es nueva): sin PLUs, se cargan después en Códigos.
  router.post('/api/precios/produccion/envasado/variedades', ruta(async (req) => {
    const b = esObjeto(req.body) ? req.body : {};
    const granelPlu = await granelEnSiga(b.granelPlu);
    const datos = leer();
    const limpio = entrada(() => produccion.validarEnvasado({ familia: b.familia, nombre: b.nombre, granelPlu }, datos.productos));
    nombreLibre(datos.productos, limpio.familia, limpio.nombre);
    const id = idNuevo(limpio, datos.productos);
    const producto = { ...limpio, creado: hoy(), actualizado: ahora() };
    guardar({ ...datos, productos: { ...datos.productos, [id]: producto } });
    return { id, producto };
  }));

  router.get('/api/precios/produccion/productos/:id/granel', ruta(async (req) => {
    const id = idProducto(req);
    const d = leer();
    const p = d.productos[id];
    if (!p || p.tipo !== 'envasado') fallar(`variedad envasada ${id} no encontrada`);
    const plu = String(p.granelPlu);
    const [costos, costeo] = await Promise.all([enSiga([plu]), costeoVigente()]);
    const { nombre: granelNombre = null, costo: costoKgGranel = null } = armarCostoDe({ costos, costeo })(plu) || {};
    return { id, familia: p.familia || '', nombre: p.nombre, granelPlu: p.granelPlu, granelNombre, costoKgGranel,
      costoKgFamilia: produccion.costoFamiliaDe(d.familias, p.familia), actualizado: p.actualizado || '' };
  }));

  // Pestaña Granel: renombrar la variedad y/o cambiar su granel. Conserva PLUs, validados, creado y margen especial.
  router.put('/api/precios/produccion/productos/:id/granel', ruta(async (req) => {
    const id = idProducto(req);
    const b = esObjeto(req.body) ? req.body : {};
    if (typeof b.actualizado !== 'string') fallar('actualizado: falta (el valor que trajo GET .../granel)');
    const granelPlu = await granelEnSiga(b.granelPlu);
    const producto = mutarProducto(id, (p, datos) => {
      if (p.tipo !== 'envasado') fallar('el producto no es de envasado');
      const limpio = entrada(() => produccion.validarEnvasado({ ...p, nombre: b.nombre, granelPlu }, datos.productos, { productoId: id }));
      nombreLibre(datos.productos, p.familia, limpio.nombre, id);
      return { ...p, nombre: limpio.nombre, granelPlu };
    }, b.actualizado);
    return { id, producto, actualizado: producto.actualizado };
  }));

  // '~' = familia vacía (variedades sin familia, produccion.FAMILIA_VACIA).
  const familiaParam = req => (req.params.familia === produccion.FAMILIA_VACIA ? '' : entrada(() => produccion.validarCostoFamilia(req.params.familia, {}).familia));
  function idsFamilia(productos, familia) {
    const ids = produccion.idsDeFamilia(productos, familia);
    if (!ids.length) fallar(`familia "${familia}" no encontrada en Envasado Apidelta`);
    return ids;
  }

  // Renombrar familia: todas sus variedades y su costo/kg pasan al nombre nuevo.
  router.put('/api/precios/produccion/envasado/familias/:familia', ruta(async (req) => {
    const anterior = familiaParam(req);
    const nueva = entrada(() => produccion.validarCostoFamilia(esObjeto(req.body) ? req.body.nombre : null, {}).familia);
    const datos = leer();
    const ids = idsFamilia(datos.productos, anterior);
    if (produccion.idsDeFamilia(datos.productos, nueva).some(id => !ids.includes(id))) fallar(`nombre: ya existe la familia "${nueva}"`);
    const t = ahora();
    const renombradas = Object.fromEntries(ids.map(id => [id, { ...datos.productos[id], familia: nueva, actualizado: t }]));
    guardar({ ...datos, productos: { ...datos.productos, ...renombradas }, familias: produccion.conFamiliaRenombrada(datos.familias, anterior, nueva) });
    return { familia: nueva, ids };
  }));

  // Baja de familia: sus variedades (con sus PLUs) y su costo/kg.
  router.delete('/api/precios/produccion/envasado/familias/:familia', ruta(async (req) => {
    const familia = familiaParam(req);
    const datos = leer();
    const ids = idsFamilia(datos.productos, familia);
    const productos = Object.fromEntries(Object.entries(datos.productos).filter(([id]) => !ids.includes(id)));
    guardar({ ...datos, productos, familias: produccion.conCostoFamilia(datos.familias, familia, null) });
    return { familia, borrados: ids };
  }));

  return router;
};

// Árbol del editor: familias A→Z (las sin familia van como '') con su costo/kg y variedades A→Z.
function arbolEnvasado(productos, familiasCosto) {
  const grupos = new Map();
  for (const [id, p] of Object.entries(productos || {})) {
    if (!p || p.tipo !== 'envasado') continue;
    const f = String(p.familia || '').trim();
    const k = claveTexto(f);
    if (!grupos.has(k)) grupos.set(k, { familia: f, costoKg: produccion.costoFamiliaDe(familiasCosto, f), variedades: [] });
    grupos.get(k).variedades.push({ id, nombre: p.nombre, granelPlu: p.granelPlu, plus: Object.keys(p.presentaciones || {}).length, actualizado: p.actualizado || '' });
  }
  const az = (a, b) => a.localeCompare(b, 'es');
  return [...grupos.values()].sort((a, b) => az(a.familia, b.familia))
    .map(g => ({ ...g, variedades: [...g.variedades].sort((a, b) => az(String(a.nombre), String(b.nombre))) }));
}

module.exports.crearEnSiga = crearEnSiga;
module.exports.arbolEnvasado = arbolEnvasado;
