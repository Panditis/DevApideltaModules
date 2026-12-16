'use strict';
// Producción v2 › recetas, costeo e importación de fórmulas SIGA (/api/precios/prod2/...).
// Acceso: el prefijo /api/precios ya lo cubre el módulo 'precios' (lib/auth) y guardPrecios (server.js).
// Dependencias inyectadas (server.js / tests): store, costosMP, costosProductoSiga (costos SIGA crudos del PLU propio de Solo etiquetado), plusEnSiga, formulaSiga, plusV2, nombresSiga, vinculosSiga, preciosSiga, ivaVentaPct.
// Los códigos (rutas_prod2_codigos.js) se montan acá para compartir el store (una sola cola de escritura).
const express = require('express');
const { crearStore, ErrorProd2 } = require('../lib/prod2_store');
const { validarReceta, validarReglasReceta } = require('../lib/prod2_modelo');
const { costeadorRecetas, esSubreceta, plusDeReceta, armarFuentes, conceptosDe, catalogoEquipos } = require('../lib/prod2_costeo');
const crearRutasCodigos = require('./rutas_prod2_codigos');
const crearRutasFamilias = require('./rutas_prod2_familias');
const crearRutasFamiliasEtiquetado = require('./rutas_prod2_familias_etiquetado');
const crearRutasGeneral = require('./rutas_prod2_general');
const { plusProd2 } = require('../lib/prod2_plus');

const BASE = '/api/precios/prod2/recetas';
// Lectura: costosIndirectos siempre como lista única (la forma vieja por canal se lee como su lista minorista).
const conIndirectos = r => ({ ...r, costosIndirectos: conceptosDe(r.costosIndirectos) });
// IVA de venta global de la config del esquema (data/costeo.json, solo lectura).
const ivaDelEsquema = () => require('../lib/precios_config_esquema').configEsquemaDe(require('../lib/prod2_costos_mp').leerCosteoArchivo()).ivaVentaPct;
// costeo.fraccionado vigente (data/costeo.json, solo lectura), normalizado: máquinas, envase por peso y MO/energía de costeo.compartidos.
const fraccionadoDelCosteo = () => require('../lib/precios_costos_compartidos').fraccionadoConCompartidos(require('../lib/prod2_costos_mp').leerCosteoArchivo());
const sigaCaido = () => new ErrorProd2('SIGA no responde; no se guardó nada. Reintentá en un rato.', 503);

// PLUs que existen en SIGA (consulta parametrizada). Tira si SIGA no responde.
function crearPlusEnSiga({ getPool, sql }) {
  return async function plusEnSiga(plus) {
    if (!plus.length) return new Set();
    const req = (await getPool()).request();
    // Nombres plu0, plu1…: el driver msnodesqlv8 ya declara @p0, @p1… y chocan con 2+ parámetros.
    plus.forEach((p, i) => req.input(`plu${i}`, sql.VarChar(20), String(p)));
    const r = await req.query(`SELECT CAST(IdProducto AS VARCHAR) AS plu FROM Productos WHERE IdProducto IN (${plus.map((_, i) => `@plu${i}`).join(',')})`);
    return new Set(r.recordset.map(x => String(x.plu)));
  };
}

// Nombre de producto SIGA por PLU, en lote (consulta parametrizada). Tira si SIGA no responde.
function crearNombresSiga({ getPool, sql }) {
  return async function nombresSiga(plus) {
    if (!plus.length) return new Map();
    const req = (await getPool()).request();
    plus.forEach((p, i) => req.input(`plu${i}`, sql.VarChar(20), String(p)));
    const r = await req.query(`SELECT CAST(IdProducto AS VARCHAR) AS plu, NombreProducto AS nombre FROM Productos WHERE IdProducto IN (${plus.map((_, i) => `@plu${i}`).join(',')})`);
    return new Map(r.recordset.map(x => [String(x.plu), x.nombre]));
  };
}

// Fórmula activa de un PLU en SIGA (ProductosComponentes, mismos filtros que /api/bom/producto/:plu), consulta
// parametrizada. → { plu, nombre, componentes: [{ plu, nombre, cantPorUnidad, tipo }], mensaje }. tipo = envase | tapa |
// etiqueta | precinto | otro (tiposPackaging por nombre/rubro). Tira si SIGA no responde. (Antes: HTTP a la Producción v1.)
function tipoDeComponente(nombre, rubro, tiposPackaging) {
  const t = tiposPackaging(nombre, rubro) || {};
  if (t.esTapa) return 'tapa';
  if (t.esEnvase) return 'envase';
  if (/etiq/i.test(nombre || '')) return 'etiqueta';
  if (/precint/i.test(nombre || '')) return 'precinto';
  return 'otro';
}
function crearFormulaSiga({ getPool, sql, tiposPackaging, FORMULA_ACTIVA_SQL, SIN_FORMULA_GENERICO_SQL }) {
  return async function formulaSiga(plu) {
    const pedido = async () => { const r = (await getPool()).request(); r.input('plu', sql.VarChar(20), String(plu)); return r; };
    const prod = (await (await pedido()).query('SELECT TOP 1 NombreProducto AS nombre FROM Productos WHERE IdProducto = @plu')).recordset[0];
    const rows = (await (await pedido()).query(`
      SELECT CAST(pc.IdProductoComponente AS VARCHAR) AS plu, p.NombreProducto AS nombre,
             pc.Cantidad AS cantPorUnidad, COALESCE(r.NombreRubro, '') AS rubro
      FROM ProductosComponentes pc
      INNER JOIN Productos p ON p.IdProducto = pc.IdProductoComponente
      LEFT JOIN Rubros r ON r.IdRubro = p.IdRubro
      WHERE pc.IdProducto = @plu AND ${FORMULA_ACTIVA_SQL} AND ${SIN_FORMULA_GENERICO_SQL}
      ORDER BY p.NombreProducto`)).recordset;
    const componentes = rows.map(r => ({ plu: String(r.plu), nombre: r.nombre, cantPorUnidad: Number(r.cantPorUnidad),
      tipo: tipoDeComponente(r.nombre, r.rubro, tiposPackaging) }));
    const mensaje = componentes.length ? null : prod ? 'Este producto no tiene fórmula cargada en SIGA.' : 'El PLU no existe en SIGA (o no tiene fórmula).';
    return { plu: String(plu), nombre: prod ? prod.nombre : null, componentes, mensaje };
  };
}

// ponytail: de la fórmula SIGA solo pasan como ingredientes (kg) los componentes que no son empaque (tipo 'otro');
// envases/tapas/etiquetas quedan para los insumos propios, que se cargan a mano.
// kg = kilos que representa la receta (la fórmula SIGA suele ser por 1 kg); redondeo a 4 decimales contra ruido de flotante.
const ingredientesDeFormula = (f, kg = 1) => (f.componentes || [])
  .filter(c => !c.tipo || c.tipo === 'otro')
  .map(c => ({ plu: String(c.plu), cantidad: Math.round(Number(c.cantPorUnidad) * kg * 1e4) / 1e4, unidad: 'kg' }));

// Solo filas PLU: las subrecetas no vienen de SIGA (aplicar-importacion las conserva).
function diffIngredientes(todos, nuevos) {
  const actuales = todos.filter(i => !esSubreceta(i));
  const antes = new Map(actuales.map(i => [String(i.plu), i]));
  const despues = new Map(nuevos.map(i => [String(i.plu), i]));
  return {
    nuevos: nuevos.filter(i => !antes.has(i.plu)),
    quitados: actuales.filter(i => !despues.has(String(i.plu))),
    cambiados: nuevos.filter(i => antes.has(i.plu))
      .map(i => ({ plu: i.plu, antes: antes.get(i.plu), despues: i }))
      .filter(c => c.antes.cantidad !== c.despues.cantidad || c.antes.unidad !== c.despues.unidad),
  };
}

const pluOrigenDe = body => {
  const p = String((body && body.pluOrigen) ?? '').trim();
  if (!/^\d+$/.test(p)) throw new ErrorProd2('pluOrigen inválido', 400);
  return p;
};

// Ausente/null/'' → 1. Número o string numérica (coma o punto decimal), finito y > 0.
const kgDe = body => {
  const v = body && body.kg;
  if (v == null || (typeof v === 'string' && !v.trim())) return 1;
  const kg = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim().replace(',', '.')) : NaN;
  if (!(Number.isFinite(kg) && kg > 0)) throw new ErrorProd2('kg inválido: ingresá los kilos como número mayor a 0', 400);
  return kg;
};

module.exports = function crearRutasProd2(deps = {}) {
  const { store = crearStore(), costosMP, costosProductoSiga, plusEnSiga, formulaSiga, plusV2 = plusProd2, nombresSiga, vinculosSiga, preciosSiga, ivaVentaPct = ivaDelEsquema, costeoFraccionado = fraccionadoDelCosteo } = deps;
  const router = express.Router();

  const ruta = fn => async (req, res) => {
    try { res.json(await fn(req)); } catch (err) {
      if (err instanceof ErrorProd2) return res.status(err.status).json({ error: err.message });
      console.error(`[prod2] ${req.method} ${req.originalUrl}:`, err);
      res.status(500).json({ error: 'Error interno en Producción v2' });
    }
  };

  // Al leer, SIGA caído no rompe: nombres null (sin dep, también null).
  async function nombresDe(plus) {
    if (!nombresSiga || !plus.length) return new Map();
    try { return await nombresSiga(plus); }
    catch (err) { console.error('[prod2] nombres SIGA:', err.message); return new Map(); }
  }

  async function recetaDe(id) {
    const receta = (await store.leer()).recetas.find(r => r.id === id);
    if (!receta) throw new ErrorProd2('Receta inexistente', 404);
    return conIndirectos(receta);
  }

  // Formato primero (sin SIGA), después existencia en SIGA y reglas v2. SIGA caído → 503 antes de escribir.
  // Subrecetas: existencia, autorreferencia y ciclos contra todas las recetas guardadas.
  async function normalizar(entrada) {
    const { recetas } = await store.leer();
    const previa = validarReceta(entrada, { recetas });
    let existentes;
    try { existentes = await plusEnSiga([...previa.ingredientes, ...previa.insumos].filter(i => !esSubreceta(i)).map(i => i.plu)); }
    catch (err) { console.error('[prod2] validando PLUs en SIGA:', err.message); throw sigaCaido(); }
    const receta = validarReceta(entrada, { plusValidos: existentes, maquinas: costeoFraccionado().maquinas, recetas });
    validarReglasReceta(receta, plusV2());
    return receta;
  }

  // Costea con las subrecetas en vivo: costosMP pide también los PLU anidados; fuentes/nombres solo los propios.
  async function conCosteo(receta) {
    const { recetas } = await store.leer();
    const todas = recetas.map(r => (r.id === receta.id ? receta : r));
    const plus = plusDeReceta(receta);
    const plusTodos = [...new Set(plusDeReceta(receta, new Map(todas.map(r => [r.id, r]))))];
    const [costos, nombres] = await Promise.all([costosMP(plusTodos), nombresDe(plus)]);
    const cf = costeoFraccionado();
    const costeo = costeadorRecetas(todas, p => (costos.get(p) || {}).costo, cf)(receta.id);
    return { ...receta, costeo, catalogoEquipos: catalogoEquipos(cf), ...armarFuentes(plus, costos, nombres) };
  }

  async function formulaDe(plu, req, kg) {
    let f;
    try { f = await formulaSiga(plu, req); }
    catch (err) { console.error('[prod2] formula SIGA:', err.message); throw sigaCaido(); }
    const copia = ingredientesDeFormula(f, kg);
    if (!copia.length) throw new ErrorProd2(f.mensaje || 'El PLU no tiene fórmula en SIGA', 400);
    return { f, copia };
  }

  // catalogoEquipos en cada receta del listado (como en familias): una receta nueva no pide el detalle.
  router.get(BASE, ruta(async () => {
    const catalogo = catalogoEquipos(costeoFraccionado());
    return (await store.leer()).recetas.map(r => ({ ...conIndirectos(r), catalogoEquipos: catalogo }));
  }));
  router.get(`${BASE}/:id`, ruta(async req => conCosteo(await recetaDe(req.params.id))));

  router.post(BASE, ruta(async req => {
    const { id, actualizado, ...entrada } = req.body || {};
    return store.guardar('recetas', await normalizar(entrada));
  }));

  router.put(`${BASE}/:id`, ruta(async req => {
    const body = req.body || {};
    if (!body.actualizado) throw new ErrorProd2('Falta `actualizado` (la versión que editaste)', 400);
    return store.guardar('recetas', await normalizar({ ...body, id: req.params.id }));
  }));

  // ponytail: chequeo de códigos y borrado no son atómicos; alcanza con un editor a la vez.
  // Vínculo código→receta = `dueno: { tipo: 'receta', id }` (modelo definitivo; las variantes lo heredan).
  router.delete(`${BASE}/:id`, ruta(async req => {
    const datos = await store.leer();
    const usan = datos.codigos.filter(c => c.dueno && c.dueno.tipo === 'receta' && c.dueno.id === req.params.id).map(c => c.plu);
    if (usan.length) throw new ErrorProd2(`La usan los códigos ${usan.join(', ')}; sacalos antes de borrarla`, 409);
    const padres = datos.recetas.filter(r => (r.ingredientes || []).some(i => esSubreceta(i) && i.recetaId === req.params.id)).map(r => `"${r.nombre}"`);
    if (padres.length) throw new ErrorProd2(`La usan como componente las recetas ${padres.join(', ')}; sacala de ahí antes de borrarla`, 409);
    await store.eliminar('recetas', req.params.id, req.query.actualizado);
    return { ok: true };
  }));

  // Diff contra la receta actual (id 'nueva' = contra vacío). No escribe.
  router.post(`${BASE}/:id/importar-siga`, ruta(async req => {
    const pluOrigen = pluOrigenDe(req.body);
    const kg = kgDe(req.body);
    const actuales = req.params.id === 'nueva' ? [] : (await recetaDe(req.params.id)).ingredientes;
    const { f, copia } = await formulaDe(pluOrigen, req, kg);
    const diff = diffIngredientes(actuales, copia);
    const plus = [...new Set([pluOrigen, ...[...copia, ...diff.nuevos, ...diff.quitados, ...diff.cambiados].map(i => i.plu)])];
    const mapa = await nombresDe(plus);
    const nombres = Object.fromEntries(plus.map(p => [p, mapa.get(p) || null]));
    return { pluOrigen, kg, nombre: f.nombre || null, copia, diff, nombres };
  }));

  router.post(`${BASE}/:id/aplicar-importacion`, ruta(async req => {
    const pluOrigen = pluOrigenDe(req.body);
    const kg = kgDe(req.body);
    if (!req.body.expectedActualizado) throw new ErrorProd2('Falta expectedActualizado', 400);
    const actual = await recetaDe(req.params.id);
    const { copia } = await formulaDe(pluOrigen, req, kg);
    const importacion = { pluOrigen, kg, fecha: new Date().toISOString(), copia };
    const ingredientes = [...copia, ...actual.ingredientes.filter(esSubreceta)]; // la fórmula SIGA pisa los PLU, no las subrecetas
    const receta = await normalizar({ ...actual, ingredientes, importacion, actualizado: req.body.expectedActualizado });
    return store.guardar('recetas', receta);
  }));

  router.use(crearRutasCodigos({ store, costosMP, costosProductoSiga, costeoFraccionado, plusEnSiga, nombresDe, vinculosSiga, formulaSiga, ruta, sigaCaido }));
  router.use(crearRutasFamilias({ store, costosMP, costeoFraccionado, plusEnSiga, plusV2, nombresDe, ruta, sigaCaido }));
  router.use(crearRutasFamiliasEtiquetado({ store, ruta }));
  router.use(crearRutasGeneral({ store, costosMP, costosProductoSiga, costeoFraccionado, nombresDe, preciosSiga, ivaVentaPct, ruta, sigaCaido }));
  return router;
};
module.exports.crearPlusEnSiga = crearPlusEnSiga;
module.exports.crearNombresSiga = crearNombresSiga;
module.exports.crearFormulaSiga = crearFormulaSiga;
module.exports.diffIngredientes = diffIngredientes;
