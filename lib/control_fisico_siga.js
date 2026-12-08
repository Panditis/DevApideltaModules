'use strict';
// ── Control físico: lecturas de Siga (solo SELECT) ────────────────────────────
// Stock por sucursal = SUM(ProductosDepositos.Stock) (patrón routes/rutas_distribucion.js).
// IdProducto es varchar en Siga: va entrecomillado con ' duplicada. idSucursal se valida entero.
// Pesable = rubro "Pesables …" (mismo criterio que lib/precios_consultas.js componenteFormula).

const TOPE_BUSQUEDA = 20;
// Solo estos rubros entran al control (orden automática y buscador manual).
const RUBROS_CONTROL = ['Almacen', 'Pesables Fraccionado', 'Pesables Deposito', 'Pesables Venta Directa'];
const SQL_RUBROS = `LTRIM(RTRIM(r.NombreRubro)) IN (${RUBROS_CONTROL.map(r => `'${r}'`).join(',')})`;
const texto = v => `'${String(v).replace(/'/g, "''")}'`;
const esPesable = rubro => /^\s*pesables\b/i.test(String(rubro || ''));

function idSucursalSeguro(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`idSucursal inválido: ${id}`);
  return n;
}

// Solo los productos ids en una sucursal (stock 0 si no tienen fila), sin filtro de rubro para no perder asignados.
function sqlStock(idSucursal, ids) {
  const suc = idSucursalSeguro(idSucursal);
  return `SELECT p.IdProducto, p.NombreProducto, r.NombreRubro, COALESCE(SUM(pd.Stock), 0) AS Stock
    FROM Productos p
    LEFT JOIN ProductosDepositos pd ON pd.IdProducto = p.IdProducto AND pd.IdSucursal = ${suc}
    LEFT JOIN Rubros r ON r.IdRubro = p.IdRubro
    WHERE p.Activo = 1 AND p.IdProducto IN (${ids.map(texto).join(',')})
    GROUP BY p.IdProducto, p.NombreProducto, r.NombreRubro`;
}

// Stock de varias sucursales en una sola consulta (una fila por producto y sucursal).
// ids: como sqlStock (sin filtro de rubro, LEFT JOIN: IdSucursal null si no tiene fila en ninguna).
function sqlStockTodas(idsSucursal, ids) {
  const sucs = idsSucursal.map(idSucursalSeguro);
  const filtro = ids ? `AND p.IdProducto IN (${ids.map(texto).join(',')})` : `AND ${SQL_RUBROS}`;
  return `SELECT p.IdProducto, p.NombreProducto, r.NombreRubro, pd.IdSucursal, COALESCE(SUM(pd.Stock), 0) AS Stock
    FROM Productos p
    ${ids ? 'LEFT' : 'INNER'} JOIN ProductosDepositos pd ON pd.IdProducto = p.IdProducto AND pd.IdSucursal IN (${sucs.join(',')})
    LEFT JOIN Rubros r ON r.IdRubro = p.IdRubro
    WHERE p.Activo = 1 ${filtro}
    GROUP BY p.IdProducto, p.NombreProducto, r.NombreRubro, pd.IdSucursal`;
}

// Filas (producto, sucursal) → [{idProducto, nombre, pesable, stocks: {[idSucursal]: stock}}].
function agruparStock(filas) {
  const porId = new Map();
  for (const r of filas) {
    const id = String(r.IdProducto).trim();
    if (!porId.has(id)) porId.set(id, { idProducto: id, nombre: String(r.NombreProducto || '').trim(), pesable: esPesable(r.NombreRubro), stocks: {} });
    if (r.IdSucursal != null) porId.get(id).stocks[Number(r.IdSucursal)] = Number(r.Stock) || 0;
  }
  return [...porId.values()];
}

function sqlBuscar(q) {
  const like = String(q).replace(/'/g, "''").replace(/[[%_]/g, c => `[${c}]`);
  return `SELECT TOP ${TOPE_BUSQUEDA} p.IdProducto, p.NombreProducto FROM Productos p
    INNER JOIN Rubros r ON r.IdRubro = p.IdRubro
    WHERE p.Activo = 1 AND ${SQL_RUBROS} AND (p.IdProducto = ${texto(q)} OR p.NombreProducto LIKE '%${like}%')
    ORDER BY CASE WHEN p.IdProducto = ${texto(q)} THEN 0 ELSE 1 END, p.NombreProducto`;
}

const aProducto = r => ({ idProducto: String(r.IdProducto).trim(), nombre: String(r.NombreProducto || '').trim(), pesable: esPesable(r.NombreRubro), stock: Number(r.Stock) || 0 });

function crearSiga({ query }) {
  return {
    // ids opcional: solo esos productos (asignar / enviar); sin ids, todo RUBROS_CONTROL (armado).
    stockTodas: async (idsSucursal, ids) => {
      if (!idsSucursal.length || (ids && !ids.length)) return [];
      return agruparStock(await query(sqlStockTodas(idsSucursal, ids)));
    },
    stockProductos: async (idSucursal, ids) => (ids.length ? (await query(sqlStock(idSucursal, ids))).map(aProducto) : []),
    buscar: async q => (await query(sqlBuscar(q))).map(r => ({ idProducto: String(r.IdProducto).trim(), plu: String(r.IdProducto).trim(), nombre: String(r.NombreProducto || '').trim() })),
  };
}

module.exports = { crearSiga, sqlStock, sqlStockTodas, agruparStock, sqlBuscar, esPesable, RUBROS_CONTROL };
