'use strict';
// Lecturas de Siga compartidas por distribución (preparados, E1) y reparto (E2). Extraídas sin
// cambios de routes/rutas_distribucion.js (spec 2026-12-08-control-repartos-design.md, tarea 1).
// Factory por deps: query/getPool/leerJSON y las rutas de config los pone server.js (o el test).
const { presentacionDistribucion } = require('./distribucion');
const { parsearCodigo } = require('./preparados');

const FECHA_SIGA_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/;

module.exports = function crearRepartoSiga({ query, getPool, leerJSON, DISTRIB_CONFIG_PATH, PRESENTACIONES_COMPRA_PATH }) {
  const sucursales = () => leerJSON(DISTRIB_CONFIG_PATH, {}).sucursales || {};

  // Último REC-SUC por sucursal (clave de distribucion_config.json) → { key: 'YYYY-MM-DD HH:MM:SS' }.
  async function ultimoRecSuc() {
    const idSuc2key = {}, idSucs = [];
    for (const [key, c] of Object.entries(sucursales())) if (c.idSucursal) { idSuc2key[c.idSucursal] = key; idSucs.push(c.idSucursal); }
    const recByKey = {};
    if (idSucs.length) {
      // CONVERT(varchar,120) returns 'YYYY-MM-DD HH:MM:SS' string — no JS Date/timezone conversion
      const recRows = await query(`SELECT IdSucursal, CONVERT(varchar(19), MAX(FechaMovimiento), 120) AS Ult FROM MovimientosStock
        WHERE IdTipoMovimiento='REC-SUC' AND IdSucursal IN (${idSucs.map(Number).join(',')}) GROUP BY IdSucursal`);
      for (const r of recRows) { const k = idSuc2key[r.IdSucursal]; if (k && r.Ult) recByKey[k] = r.Ult; }
    }
    return recByKey;
  }

  // Cotizado (lo facturado/cotizado a la sucursal en Siga) desde una fecha por sucursal:
  // { key: fecha } → { key: { plu: { primera, ultima, cant } } }.
  async function cotizadoDesde(desdeByKey) {
    const idCli2key = {}, key2cli = {};
    for (const [key, c] of Object.entries(sucursales())) if (c.idCliente) { idCli2key[c.idCliente] = key; key2cli[key] = c.idCliente; }
    // Fechas propias (Siga o data/*.json); el regex garantiza que no entra texto arbitrario al SQL.
    const cliConds = Object.entries(desdeByKey || {})
      .filter(([key, desde]) => key2cli[key] && FECHA_SIGA_RE.test(String(desde)))
      .map(([key, desde]) => `(v.IdCliente = ${Number(key2cli[key])} AND v.Fecha > '${String(desde).replace('T', ' ')}')`);
    const out = {};
    if (!cliConds.length) return out;
    const ventas = await query(`SELECT v.IdCliente, vp.IdProducto,
        CONVERT(varchar(19), MIN(v.Fecha), 120) AS Primera, CONVERT(varchar(19), MAX(v.Fecha), 120) AS Ultima,
        SUM(vp.Cantidad) AS Cant
      FROM VentasProductos vp
      INNER JOIN Ventas v ON v.IdSucursal=vp.IdSucursal AND v.IdTipoComprobante=vp.IdTipoComprobante
        AND v.Letra=vp.Letra AND v.CentroEmisor=vp.CentroEmisor AND v.NumeroComprobante=vp.NumeroComprobante
      WHERE ISNULL(v.IdEstadoComprobante,'')!='ANULADO'
        AND (${cliConds.join(' OR ')})
      GROUP BY v.IdCliente, vp.IdProducto`);
    for (const r of ventas) {
      const k = idCli2key[r.IdCliente]; if (!k) continue;
      (out[k] = out[k] || {})[Number(r.IdProducto)] = { primera: r.Primera, ultima: r.Ultima, cant: Number(r.Cant) || 0 };
    }
    return out;
  }

  async function productosPorPlu(plus) {
    if (!plus.length) return new Map();
    const rq = (await getPool()).request();
    const marcas = plus.map((p, i) => { rq.input('p' + i, String(p)); return '@p' + i; });
    const r = await rq.query(`SELECT IdProducto, NombreProducto FROM Productos WHERE IdProducto IN (${marcas.join(',')})`);
    return new Map(r.recordset.map(x => [Number(x.IdProducto), x.NombreProducto]));
  }

  // Barras de Siga (mismo criterio que rutas_compras: CodigoDeBarras + ProductosIdentificaciones).
  async function productoPorBarras(codigo) {
    const r = await (await getPool()).request().input('c', codigo).query(`
      SELECT IdProducto, NombreProducto FROM Productos WHERE CodigoDeBarras = @c
      UNION
      SELECT p.IdProducto, p.NombreProducto FROM ProductosIdentificaciones pi
        JOIN Productos p ON p.IdProducto = pi.IdProducto WHERE pi.Identificacion = @c`);
    const ids = [...new Set(r.recordset.map(x => Number(x.IdProducto)))];
    if (ids.length > 1) throw Object.assign(new Error(`Código ${codigo} ambiguo: apunta a los PLU ${ids.join(', ')}. Cargalo por nombre.`), { status: 400 });
    return ids.length ? { plu: ids[0], nombre: r.recordset[0].NombreProducto } : null;
  }

  function cajaDe(plu) {
    const p = (leerJSON(PRESENTACIONES_COMPRA_PATH, {}) || {})[String(plu)];
    return (p && presentacionDistribucion(p).unidadesPorBulto) || 1;
  }

  // Código escaneado → { plu, nombre, cant } o null si Siga no lo conoce. Etiqueta de balanza con PLU
  // existente → cant = peso; si no, barras (caja de 14 dígitos → unidadesPorBulto; si no, 1).
  async function resolverCodigo(codigo) {
    const p = parsearCodigo(codigo);
    if (p.tipo === 'balanza') {
      const nombre = (await productosPorPlu([p.plu])).get(p.plu);
      if (nombre != null) return { plu: p.plu, nombre, cant: p.cant };
    }
    const x = await productoPorBarras(codigo);
    return x ? { ...x, cant: p.tipo === 'barras' && p.caja ? cajaDe(x.plu) : 1 } : null;
  }

  return { ultimoRecSuc, cotizadoDesde, productosPorPlu, productoPorBarras, cajaDe, resolverCodigo };
};
