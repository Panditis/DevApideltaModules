'use strict';
// Costo vigente de materias primas para Producción v2. SOLO LECTURA: nunca escribe costeo.json ni nada de las tabs viejas.
// Prioridad: 1) Reventa (rubro 'Almacen') 2) Fraccionado (granel 'Pesables Deposito' o insumo de costeo.fraccionado)
// 3) SIGA (PrecioCosto tal cual). Reventa y Fraccionado usan la MISMA regla que su tab (costoEnSuTab: decisión >
// manual > sistema, con costos extra); fuente decidida sin dato → null, sin caer a otra fuente.
// porActualizar: ninguna tab de origen tiene un flag "por actualizar" de costo → siempre false; la alerta de v2
// sale de comparar contra `validado`.
// ponytail: universo Reventa por rubro, sin chequear Activo (filaCostos no lo trae); sumar si un inactivo molesta.
const fs = require('node:fs');
const path = require('node:path');
const { costoEnSuTab, infoCostos } = require('./precios_listado_esquema');
const { normalizarCosteoFraccionado, plusInsumos } = require('./precios_fraccionado_costo');
const { fraccionadoMigrado } = require('./precios_config_esquema');
const { ErrorProd2 } = require('./prod2_store');

const COSTEO_PATH = path.join(__dirname, '..', 'data', 'costeo.json');
const RUBRO_REVENTA = 'Almacen';
const RUBRO_GRANEL = 'Pesables Deposito';

// Lee costeo.json sin podar decisiones (leerCosteoVigente escribe; acá no). Sin archivo → {}.
function leerCosteoArchivo() {
  try { return JSON.parse(fs.readFileSync(COSTEO_PATH, 'utf8')) || {}; } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw err;
  }
}

// PLU de insumos de Fraccionado (bolsas por peso). Sin migrar → ninguno.
const insumosFraccionado = costeo => new Set(fraccionadoMigrado(costeo) ? plusInsumos(normalizarCosteoFraccionado(costeo.fraccionado)) : []);

// costosPorPlu de lib/precios_consultas (requiere deps.query y las constantes SQL del server); se carga recién al usarlo.
function lectorSiga(deps) {
  if (deps.costosSiga) return deps.costosSiga;
  if (!deps.query) throw new Error('prod2_costos_mp: falta deps.costosSiga o deps.query');
  return require('./precios_consultas').crearConsultasPrecios(deps).costosPorPlu;
}

function costoDe(plu, fila, costeo, insumos) {
  if (!fila) return { costo: null, fuente: null, porActualizar: false };
  const enTab = fila.rubro === RUBRO_REVENTA ? 'reventa' : fila.rubro === RUBRO_GRANEL || insumos.has(plu) ? 'fraccionado' : null;
  if (enTab) return { costo: costoEnSuTab(fila, costeo, plu).costo, fuente: enTab, porActualizar: false };
  return { costo: fila.costoSistema ?? null, fuente: 'siga', porActualizar: false };
}

// Filas SIGA (Map plu → fila de costosPorPlu) de ids. SIGA caído → 503.
async function filasSiga(ids, deps) {
  try { return await lectorSiga(deps)(ids); } catch (err) {
    console.error(`[prod2_costos_mp] SIGA no respondió: ${err.message}`);
    throw new ErrorProd2('SIGA no responde; no se pudieron leer los costos', 503);
  }
}

const idsDe = plus => [...new Set((plus || []).map(String))];

// Lee costeo.json y las filas SIGA de los PLU; aplica costoPor(plu, fila, costeo) a cada uno.
async function costosCon(plus, deps, costoPor) {
  const ids = idsDe(plus);
  if (!ids.length) return new Map();
  const costeo = (deps.leerCosteo || leerCosteoArchivo)() || {};
  const filas = await filasSiga(ids, deps);
  const ctx = costoPor(costeo);
  return new Map(ids.map(plu => [plu, ctx(plu, filas.get(plu))]));
}

/**
 * @param {Array<string|number>} plus
 * @param {{costosSiga?: Function, leerCosteo?: Function, query?: Function}} [deps]
 * @returns {Promise<Map<string, {costo:number|null, fuente:'reventa'|'fraccionado'|'siga'|null, porActualizar:boolean}>>}
 */
const costosMP = (plus, deps = {}) => costosCon(plus, deps, costeo => {
  const insumos = insumosFraccionado(costeo);
  return (plu, fila) => costoDe(plu, fila, costeo, insumos);
});

// Costos crudos del PLU propio de un código Solo etiquetado, sin reglas de Reventa (decisiones, manual ni extras): la
// elección sistema / última compra la hace el costeo (costoPropioEtiquetado). → Map plu → { costoSistema, costoUltimaCompra,
// ingresoHoy, fechaUltimaCompra } | null (sin fila SIGA).
async function costosProductoSiga(plus, deps = {}) {
  const ids = idsDe(plus);
  if (!ids.length) return new Map();
  const filas = await filasSiga(ids, deps);
  return new Map(ids.map(plu => {
    const f = filas.get(plu);
    if (!f) return [plu, null];
    const { costoSistema, costoUltimaCompra, ingresoHoy, fechaUltimaCompra } = infoCostos(f);
    return [plu, { costoSistema, costoUltimaCompra, ingresoHoy, fechaUltimaCompra }];
  }));
}

module.exports = { costosMP, costosProductoSiga, leerCosteoArchivo };
