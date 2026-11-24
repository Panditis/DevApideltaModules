'use strict';
const express = require('express');
const produccion = require('../lib/precios_produccion');

// ── Precios › Producción, rediseño 2026-11-20 (F2) + envasado simple (spec 2026-11-24): Envasado en el mismo editor ─────
// Árbol familia › variedad (alta/baja/renombrado por nodo). Los PLUs de cada variedad (granel, envase, tapa, extras y MO por
// código) se guardan por el lote de Códigos (rutas_precios_produccion_presentaciones); la baja de una variedad, por DELETE
// productos/:id. Lo monta routes/rutas_precios_produccion.js con sus helpers. Cada escritura sella producto.actualizado; las
// de una variedad exigen el actualizado que leyó el editor (409 si cambió).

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
  const { ruta, entrada, esObjeto, leer, guardar, mutarProducto, fallar, idProducto, idNuevo, hoy } = deps;
  const router = express.Router();
  const ahora = () => new Date().toISOString();

  // Nombre de variedad único dentro de su familia (sin mayúsculas ni espacios de más).
  function nombreLibre(productos, familia, nombre, propioId = null) {
    const repetida = produccion.idsDeFamilia(productos, familia).find(id => id !== propioId && claveTexto(productos[id].nombre) === claveTexto(nombre));
    if (repetida) fallar(`nombre: ya existe la variedad "${productos[repetida].nombre}" en la familia`);
  }

  router.get('/api/precios/produccion/envasado/arbol', ruta(async () => ({ familias: arbolEnvasado(leer().productos) })));

  // Alta de variedad (y de familia, si es nueva): sin PLUs, se cargan después en Códigos.
  router.post('/api/precios/produccion/envasado/variedades', ruta(async (req) => {
    const b = esObjeto(req.body) ? req.body : {};
    const datos = leer();
    const limpio = entrada(() => produccion.validarEnvasado({ familia: b.familia, nombre: b.nombre }));
    nombreLibre(datos.productos, limpio.familia, limpio.nombre);
    const id = idNuevo(limpio, datos.productos);
    const producto = { ...limpio, creado: hoy(), actualizado: ahora() };
    guardar({ ...datos, productos: { ...datos.productos, [id]: producto } });
    return { id, producto };
  }));

  // Renombrar la variedad. Conserva PLUs, validados, creado y margen especial.
  router.put('/api/precios/produccion/envasado/variedades/:id', ruta(async (req) => {
    const id = idProducto(req);
    const b = esObjeto(req.body) ? req.body : {};
    if (typeof b.actualizado !== 'string') fallar('actualizado: falta (el valor que trajo GET envasado/arbol o .../codigos)');
    const producto = mutarProducto(id, (p, datos) => {
      if (p.tipo !== 'envasado') fallar('el producto no es de envasado');
      const { nombre } = entrada(() => produccion.validarEnvasado({ familia: p.familia, nombre: b.nombre }));
      nombreLibre(datos.productos, p.familia, nombre, id);
      return { ...p, nombre };
    }, b.actualizado);
    return { id, producto, actualizado: producto.actualizado };
  }));

  // '~' = familia vacía (variedades sin familia, produccion.FAMILIA_VACIA).
  const familiaParam = req => (req.params.familia === produccion.FAMILIA_VACIA ? '' : entrada(() => produccion.validarFamilia(req.params.familia)));
  function idsFamilia(productos, familia) {
    const ids = produccion.idsDeFamilia(productos, familia);
    if (!ids.length) fallar(`familia "${familia}" no encontrada en Envasado Apidelta`);
    return ids;
  }

  // Renombrar familia: todas sus variedades pasan al nombre nuevo.
  router.put('/api/precios/produccion/envasado/familias/:familia', ruta(async (req) => {
    const anterior = familiaParam(req);
    const nueva = entrada(() => produccion.validarFamilia(esObjeto(req.body) ? req.body.nombre : null));
    const datos = leer();
    const ids = idsFamilia(datos.productos, anterior);
    if (produccion.idsDeFamilia(datos.productos, nueva).some(id => !ids.includes(id))) fallar(`nombre: ya existe la familia "${nueva}"`);
    const t = ahora();
    const renombradas = Object.fromEntries(ids.map(id => [id, { ...datos.productos[id], familia: nueva, actualizado: t }]));
    guardar({ ...datos, productos: { ...datos.productos, ...renombradas } });
    return { familia: nueva, ids };
  }));

  // Baja de familia: sus variedades (con sus PLUs).
  router.delete('/api/precios/produccion/envasado/familias/:familia', ruta(async (req) => {
    const familia = familiaParam(req);
    const datos = leer();
    const ids = idsFamilia(datos.productos, familia);
    const productos = Object.fromEntries(Object.entries(datos.productos).filter(([id]) => !ids.includes(id)));
    guardar({ ...datos, productos });
    return { familia, borrados: ids };
  }));

  return router;
};

// Árbol del editor: familias A→Z (las sin familia van como '') con sus variedades A→Z.
function arbolEnvasado(productos) {
  const grupos = new Map();
  for (const [id, p] of Object.entries(productos || {})) {
    if (!p || p.tipo !== 'envasado') continue;
    const f = String(p.familia || '').trim();
    const k = claveTexto(f);
    if (!grupos.has(k)) grupos.set(k, { familia: f, variedades: [] });
    grupos.get(k).variedades.push({ id, nombre: p.nombre, plus: Object.keys(p.presentaciones || {}).length, actualizado: p.actualizado || '' });
  }
  const az = (a, b) => a.localeCompare(b, 'es');
  return [...grupos.values()].sort((a, b) => az(a.familia, b.familia))
    .map(g => ({ ...g, variedades: [...g.variedades].sort((a, b) => az(String(a.nombre), String(b.nombre))) }));
}

module.exports.crearEnSiga = crearEnSiga;
module.exports.arbolEnvasado = arbolEnvasado;
