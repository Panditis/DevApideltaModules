'use strict';
// Producción v2 › códigos, insumos masivos y variantes bulto/pack (/api/precios/prod2/codigos).
// Se monta desde rutas_prod2.js con el mismo store (misma cola de escritura) y las mismas deps.
const express = require('express');
const { ErrorProd2 } = require('../lib/prod2_store');
const { validarCodigo, validarInsumos } = require('../lib/prod2_modelo');
const { costearCodigos } = require('../lib/prod2_costear');
const { candidatosVariante } = require('../lib/prod2_vinculos');

const BASE = '/api/precios/prod2/codigos';
const MODOS = ['reemplazar', 'agregar'];

// Tipo de componente de la fórmula SIGA (envase/tapa/etiqueta/precinto/otro hoy) → rol v2. Sin rol v2 → 'otro'.
const ROL_DE_TIPO = { envase: 'envase', tapa: 'tapa', etiqueta: 'etiqueta', bolsa: 'bolsa', sachet: 'bolsa', bobina: 'bolsa' };

module.exports = function crearRutasCodigos({ store, costosMP, costosProductoSiga, costeoFraccionado = () => ({ maquinas: [] }), plusEnSiga, nombresDe, vinculosSiga, formulaSiga, ruta, sigaCaido }) {
  const router = express.Router();

  const costear = async datos => (await costearCodigos(datos, { costosMP, costosProductoSiga, nombresDe, cf: costeoFraccionado() })).lista;

  const codigoDe = (datos, plu) => {
    const c = datos.codigos.find(x => x.plu === String(plu));
    if (!c) throw new ErrorProd2('Código inexistente', 404);
    return c;
  };

  // Formato y reglas primero (sin SIGA); después existencia en SIGA. SIGA caído → 503 antes de escribir.
  // ponytail: validación fuera de la cola de escritura; el 409 por `actualizado` cubre ediciones cruzadas.
  async function normalizar(entrada, datos) {
    const maquinas = costeoFraccionado().maquinas;
    const previo = validarCodigo(entrada, { datos, maquinas });
    let existentes;
    try { existentes = await plusEnSiga([previo.plu, ...previo.insumos.map(i => i.plu)]); }
    catch (err) { console.error('[prod2] validando PLUs de código en SIGA:', err.message); throw sigaCaido(); }
    return validarCodigo(entrada, { datos, maquinas, plusValidos: existentes });
  }

  router.get(BASE, ruta(async req => {
    const lista = await costear(await store.leer());
    const filtro = req.query.dueno ? String(req.query.dueno).split(':') : null;
    return filtro ? lista.filter(c => c.dueno && c.dueno.tipo === filtro[0] && c.dueno.id === filtro.slice(1).join(':')) : lista;
  }));

  router.get(`${BASE}/candidatos/:plu`, ruta(async req => {
    const datos = await store.leer();
    const min = codigoDe(datos, req.params.plu);
    if (min.tipo !== 'minorista' || min.variante) throw new ErrorProd2('Solo un código minorista tiene variantes bulto/pack', 400);
    let r;
    try { r = await vinculosSiga(); }
    catch (err) { console.error('[prod2] vínculos pack/bulto SIGA:', err.message); throw new ErrorProd2('SIGA no responde; reintentá en un rato.', 503); }
    return candidatosVariante(min.plu, r.vinculos, new Set(datos.codigos.map(c => c.plu)));
  }));

  // Fórmula SIGA del PLU para elegir insumos del código. Solo lectura. Va antes de /:plu.
  router.get(`${BASE}/formula-siga/:plu`, ruta(async req => {
    const plu = String(req.params.plu);
    if (!/^\d+$/.test(plu)) throw new ErrorProd2('plu inválido', 400);
    let f;
    try { f = await formulaSiga(plu, req); }
    catch (err) { console.error('[prod2] formula SIGA de código:', err.message); throw sigaCaido(); }
    const comps = (f.componentes || []).filter(c => String(c.plu) !== plu);
    const sinNombre = comps.filter(c => !c.nombre).map(c => String(c.plu));
    const [nombres, datos] = await Promise.all([nombresDe(sinNombre), store.leer()]);
    const actual = datos.codigos.find(c => c.plu === plu);
    const ya = new Set(((actual && actual.insumos) || []).map(i => String(i.plu)));
    const componentes = comps.map(c => {
      const tipo = ROL_DE_TIPO[c.tipo] || 'otro';
      const p = String(c.plu);
      // El precinto es empaque en la Producción vieja: se sugiere como insumo aunque su rol v2 sea 'otro'.
      const sugeridoInsumo = tipo !== 'otro' || c.tipo === 'precinto';
      return { plu: p, nombre: c.nombre || nombres.get(p) || null, cantidad: Number(c.cantPorUnidad), tipo, sugeridoInsumo, yaEsInsumo: ya.has(p) };
    });
    return { plu, nombre: f.nombre || null, componentes };
  }));

  router.get(`${BASE}/:plu`, ruta(async req => {
    const datos = await store.leer();
    codigoDe(datos, req.params.plu);
    return (await costear(datos)).find(c => c.plu === String(req.params.plu));
  }));

  router.post(BASE, ruta(async req => {
    const { actualizado, ...entrada } = req.body || {};
    return store.guardar('codigos', await normalizar(entrada, await store.leer()));
  }));

  router.put(`${BASE}/:plu`, ruta(async req => {
    const body = req.body || {};
    if (!body.actualizado) throw new ErrorProd2('Falta `actualizado` (la versión que editaste)', 400);
    const datos = await store.leer();
    const previo = codigoDe(datos, req.params.plu);
    // Márgenes y descuento se editan aparte (PUT /:plu/margen, /margen-produccion, /descuento): si el editor no los manda, quedan los guardados.
    return store.guardar('codigos', await normalizar({ margenPct: previo.margenPct, margenProduccion: previo.margenProduccion, descuentoPct: previo.descuentoPct, ...body, plu: req.params.plu }, datos));
  }));

  // ponytail: chequeo de variantes y borrado no son atómicos; alcanza con un editor a la vez.
  router.delete(`${BASE}/:plu`, ruta(async req => {
    const plu = String(req.params.plu);
    const dependen = (await store.leer()).codigos.filter(c => c.variante && c.variante.deMinorista === plu).map(c => c.plu);
    if (dependen.length) throw new ErrorProd2(`Tiene variantes bulto/pack (${dependen.join(', ')}); sacalas antes de borrarlo`, 409);
    await store.eliminar('codigos', plu, req.query.actualizado);
    return { ok: true };
  }));

  router.post(`${BASE}/insumos-masivo`, ruta(async req => {
    const { plus, insumos, modo, expectedActualizados } = req.body || {};
    if (!Array.isArray(plus) || !plus.length) throw new ErrorProd2('`plus` debe ser una lista no vacía', 400);
    if (!MODOS.includes(modo)) throw new ErrorProd2('`modo` debe ser reemplazar o agregar', 400);
    if (!expectedActualizados || typeof expectedActualizados !== 'object') throw new ErrorProd2('Falta expectedActualizados', 400);
    const juego = validarInsumos(insumos);
    const datos = await store.leer();
    const nuevos = plus.map(p => {
      const c = codigoDe(datos, p);
      if (c.variante) throw new ErrorProd2(`El código ${c.plu} es variante bulto/pack: no lleva insumos propios`, 400);
      const exp = expectedActualizados[c.plu];
      if (!exp) throw new ErrorProd2(`Falta expectedActualizados de ${c.plu}`, 400);
      const sinPisar = modo === 'agregar' ? (c.insumos || []).filter(i => !juego.some(j => j.plu === i.plu)) : [];
      return { ...c, insumos: [...sinPisar, ...juego], actualizado: exp };
    });
    let existentes;
    try { existentes = await plusEnSiga(juego.map(i => i.plu)); }
    catch (err) { console.error('[prod2] validando insumos en SIGA:', err.message); throw sigaCaido(); }
    // Solo el juego nuevo se consulta en SIGA; el PLU del código y sus insumos previos ya se validaron al guardarlos.
    const delJuego = new Set(juego.map(i => i.plu));
    const validados = nuevos.map(c => validarCodigo(c, { datos, plusValidos: p => !delJuego.has(p) || existentes.has(p) }));
    return { codigos: await store.guardarVarios('codigos', validados) };
  }));

  return router;
};
