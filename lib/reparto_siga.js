'use strict';
// Lecturas de Siga compartidas por distribución (preparados, E1) y reparto (E2). Extraídas sin
// cambios de routes/rutas_distribucion.js (spec 2026-12-08-control-repartos-design.md, tarea 1).
// Factory por deps: query/getPool/leerJSON y las rutas de config los pone server.js (o el test).
const { presentacionDistribucion } = require('./distribucion');
const { parsearCodigo, claveFecha } = require('./preparados');

const r3 = x => Math.round(x * 1000) / 1000;
const menor = (a, b) => (claveFecha(a) <= claveFecha(b) ? a : b);
const mayorF = (a, b) => (claveFecha(a) >= claveFecha(b) ? a : b);

// Clave completa del comprobante: Letra-CentroEmisor(4)-Numero(8), p.ej. 'X-0001-00020837'.
const pad = (v, n) => (/^\d+$/.test(String(v ?? '').trim()) ? String(v).trim().padStart(n, '0') : String(v ?? '').trim());
const claveComprobante = r => `${String(r.Letra ?? '').trim()}-${pad(r.CentroEmisor, 4)}-${pad(r.Comp, 8)}`;

// Con milisegundos opcionales: hasta/corte/cotizaciones se leen con CONVERT 121 para que el corte
// exacto (Fecha > hasta) no vuelva a traer la última cotización del encargo anterior.
const FECHA_SIGA_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{3})?$/;

module.exports = function crearRepartoSiga({ query, getPool, leerJSON, DISTRIB_CONFIG_PATH, PRESENTACIONES_COMPRA_PATH }) {
  const sucursales = () => leerJSON(DISTRIB_CONFIG_PATH, {}).sucursales || {};

  // Último REC-SUC por sucursal (clave de distribucion_config.json) → { key: 'YYYY-MM-DD HH:MM:SS' }.
  async function ultimoRecSuc() {
    const idSuc2key = {}, idSucs = [];
    for (const [key, c] of Object.entries(sucursales())) if (c.idSucursal) { idSuc2key[c.idSucursal] = key; idSucs.push(c.idSucursal); }
    const recByKey = {};
    if (idSucs.length) {
      // CONVERT(varchar(23),121) = 'YYYY-MM-DD HH:MM:SS.mmm' string — no JS Date/timezone conversion
      const recRows = await query(`SELECT IdSucursal, CONVERT(varchar(23), MAX(FechaMovimiento), 121) AS Ult FROM MovimientosStock
        WHERE IdTipoMovimiento='REC-SUC' AND IdSucursal IN (${idSucs.map(Number).join(',')}) GROUP BY IdSucursal`);
      for (const r of recRows) { const k = idSuc2key[r.IdSucursal]; if (k && r.Ult) recByKey[k] = r.Ult; }
    }
    return recByKey;
  }

  // Cotizado a la sucursal en Siga desde una fecha por sucursal: COTIZACION + DEV-COTIZACION netas por
  // plu (TICKET-CAJA y demás no son envíos). { key: fecha } → { key: { plu: { primera, ultima, cant } } }; cant puede ser <= 0 (los
  // consumidores lo ignoran) y primera/ultima cubren todas las filas neteadas, así el corte (hasta) no
  // deja una DEV-COTIZACION de la ventana para restarla otra vez en la siguiente.
  async function cotizadoDesde(desdeByKey) {
    const idCli2key = {}, key2cli = {};
    for (const [key, c] of Object.entries(sucursales())) if (c.idCliente) { idCli2key[c.idCliente] = key; key2cli[key] = c.idCliente; }
    // Fechas propias (Siga o data/*.json); el regex garantiza que no entra texto arbitrario al SQL.
    const cliConds = Object.entries(desdeByKey || {})
      .filter(([key, desde]) => key2cli[key] && FECHA_SIGA_RE.test(String(desde)))
      .map(([key, desde]) => `(v.IdCliente = ${Number(key2cli[key])} AND v.Fecha > '${String(desde).replace('T', ' ')}')`);
    const out = {};
    if (!cliConds.length) return out;
    const ventas = await query(`SELECT v.IdCliente, vp.IdProducto, v.IdTipoComprobante AS Tipo, v.Letra, v.CentroEmisor, v.NumeroComprobante AS Comp,
        CONVERT(varchar(23), MIN(v.Fecha), 121) AS Primera, CONVERT(varchar(23), MAX(v.Fecha), 121) AS Ultima,
        SUM(vp.Cantidad) AS Cant
      FROM VentasProductos vp
      INNER JOIN Ventas v ON v.IdSucursal=vp.IdSucursal AND v.IdTipoComprobante=vp.IdTipoComprobante
        AND v.Letra=vp.Letra AND v.CentroEmisor=vp.CentroEmisor AND v.NumeroComprobante=vp.NumeroComprobante
      WHERE ISNULL(v.IdEstadoComprobante,'')!='ANULADO' AND v.IdTipoComprobante IN ('COTIZACION','DEV-COTIZACION')
        AND (${cliConds.join(' OR ')})
      GROUP BY v.IdCliente, vp.IdProducto, v.IdTipoComprobante, v.IdSucursal, v.Letra, v.CentroEmisor, v.NumeroComprobante`);
    const filas = ventas.filter(r => idCli2key[r.IdCliente]).map(r => ({ suc: idCli2key[r.IdCliente], plu: Number(r.IdProducto),
      primera: r.Primera, ultima: r.Ultima, cant: Number(r.Cant) || 0 }));
    for (const f of filas) {
      const s = (out[f.suc] = out[f.suc] || {});
      const p = s[f.plu];
      s[f.plu] = p ? { primera: menor(p.primera, f.primera), ultima: mayorF(p.ultima, f.ultima), cant: r3(p.cant + f.cant) }
        : { primera: f.primera, ultima: f.ultima, cant: r3(f.cant) };
    }
    return out;
  }
  // COTIZACION (no anuladas) a cada sucursal con Fecha > desde, una por comprobante →
  // { key: [{ comprobante, fecha, lineas: [{ plu, nombre, cant }] }] }. Las DEV-COTIZACION no se listan:
  // la sucursal controla lo que le llegó con cada facturación.
  async function facturasDesde(desdeByKey) {
    const idCli2key = {}, key2cli = {};
    for (const [key, c] of Object.entries(sucursales())) if (c.idCliente) { idCli2key[c.idCliente] = key; key2cli[key] = c.idCliente; }
    const conds = Object.entries(desdeByKey || {})
      .filter(([key, desde]) => key2cli[key] && FECHA_SIGA_RE.test(String(desde)))
      .map(([key, desde]) => `(v.IdCliente = ${Number(key2cli[key])} AND v.Fecha > '${String(desde).replace('T', ' ')}')`);
    const out = {};
    if (!conds.length) return out;
    const rows = await query(`SELECT v.IdCliente, v.Letra, v.CentroEmisor, v.NumeroComprobante AS Comp, vp.IdProducto,
        MAX(p.NombreProducto) AS Nombre, CONVERT(varchar(23), MIN(v.Fecha), 121) AS Fecha, SUM(vp.Cantidad) AS Cant
      FROM VentasProductos vp
      INNER JOIN Ventas v ON v.IdSucursal=vp.IdSucursal AND v.IdTipoComprobante=vp.IdTipoComprobante
        AND v.Letra=vp.Letra AND v.CentroEmisor=vp.CentroEmisor AND v.NumeroComprobante=vp.NumeroComprobante
      LEFT JOIN Productos p ON p.IdProducto = vp.IdProducto
      WHERE ISNULL(v.IdEstadoComprobante,'')!='ANULADO' AND v.IdTipoComprobante='COTIZACION' AND (${conds.join(' OR ')})
      GROUP BY v.IdCliente, v.IdSucursal, v.Letra, v.CentroEmisor, v.NumeroComprobante, vp.IdProducto`);
    const porComp = new Map();
    for (const r of rows) {
      const suc = idCli2key[r.IdCliente];
      if (!suc) continue;
      const comprobante = claveComprobante(r), k = suc + '|' + comprobante;
      const f = porComp.get(k) || { suc, comprobante, fecha: r.Fecha, lineas: [] };
      porComp.set(k, { ...f, fecha: menor(f.fecha, r.Fecha),
        lineas: [...f.lineas, { plu: Number(r.IdProducto), nombre: r.Nombre || '', cant: r3(Number(r.Cant) || 0) }] });
    }
    for (const { suc, ...f } of porComp.values()) (out[suc] = out[suc] || []).push(f);
    return out;
  }

  // Última COTIZACION a cada sucursal con desde < Fecha < hasta → { key: 'YYYY-MM-DD HH:MM:SS.mmm' }.
  // Sirve para liberar preparados: hubo facturación posterior y después recepción (hasta = último REC-SUC).
  async function ultimaCotizacionEntre(desdeByKey, hastaByKey) {
    const idCli2key = {}, key2cli = {};
    for (const [key, c] of Object.entries(sucursales())) if (c.idCliente) { idCli2key[c.idCliente] = key; key2cli[key] = c.idCliente; }
    const conds = Object.entries(desdeByKey || {})
      .filter(([key, desde]) => key2cli[key] && FECHA_SIGA_RE.test(String(desde)) && FECHA_SIGA_RE.test(String((hastaByKey || {})[key])))
      .map(([key, desde]) => `(v.IdCliente = ${Number(key2cli[key])} AND v.Fecha > '${String(desde).replace('T', ' ')}' AND v.Fecha < '${String(hastaByKey[key]).replace('T', ' ')}')`);
    const out = {};
    if (!conds.length) return out;
    const rows = await query(`SELECT v.IdCliente, CONVERT(varchar(23), MAX(v.Fecha), 121) AS Ult FROM Ventas v
      WHERE ISNULL(v.IdEstadoComprobante,'')!='ANULADO' AND v.IdTipoComprobante='COTIZACION' AND (${conds.join(' OR ')})
      GROUP BY v.IdCliente`);
    for (const r of rows) { const k = idCli2key[r.IdCliente]; if (k && r.Ult) out[k] = r.Ult; }
    return out;
  }

  async function productosPorPlu(plus) {
    if (!plus.length) return new Map();
    const rq = (await getPool()).request();
    // 'plu' y no 'p': msnodesqlv8 declara sus propios @p1, @p2… y un @p1 nuestro choca (error 134).
    const marcas = plus.map((p, i) => { rq.input('plu' + i, String(p)); return '@plu' + i; });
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

  // Código leído → { plu, nombre, cant, balanza } o null si Siga no lo conoce. PLU tipeado (hasta 6
  // dígitos; las barras tienen 8 o más) → cant 1. Etiqueta de balanza con PLU existente → cant = peso,
  // balanza: true (se registra directo). Si no, barras (caja de 14 dígitos → unidadesPorBulto; si no, 1).
  // PLU y barras: balanza false → la pantalla pide la cantidad (cant = sugerida).
  async function resolverCodigo(codigo) {
    if (/^\d{1,6}$/.test(codigo)) {
      const nombre = (await productosPorPlu([Number(codigo)])).get(Number(codigo));
      if (nombre != null) return { plu: Number(codigo), nombre, cant: 1, balanza: false };
    }
    const p = parsearCodigo(codigo);
    if (p.tipo === 'balanza') {
      const nombre = (await productosPorPlu([p.plu])).get(p.plu);
      if (nombre != null) return { plu: p.plu, nombre, cant: p.cant, balanza: true };
    }
    const x = await productoPorBarras(codigo);
    return x ? { ...x, cant: p.tipo === 'barras' && p.caja ? cajaDe(x.plu) : 1, balanza: false } : null;
  }

  return { ultimoRecSuc, cotizadoDesde, facturasDesde, ultimaCotizacionEntre, productosPorPlu, productoPorBarras, cajaDe, resolverCodigo };
};
