'use strict';
// ─────────────────────────────────────────────────────────────────────────────
//  Producción Laura — módulo puro (sin I/O ni SQL exec)
//  Resumen mensual de ventas de un conjunto de códigos que el usuario agrupa a mano en
//  Grupo → Categoría → Productos. Mismo patrón que familias_manuales.js, con un nivel más.
// ─────────────────────────────────────────────────────────────────────────────

const {
  exprImporteRenglon, JOIN_CLAVE5, JOIN_CLIENTE_CAT, whereVentas,
} = require('./analisis_ventas');
const { productosSanitizados } = require('./familias_manuales');
const { sqlExcluirSucursales } = require('./sucursales_no_reales');

const MAX_GRUPOS = 40;
const MAX_CATEGORIAS = 60;
const LARGO_NOMBRE = 60;
// hasta + los 3 anteriores: el front muestra 3 y usa el primero solo para la variación.
const CANT_MESES = 4;
const RE_MES = /^(\d{4})-(0[1-9]|1[0-2])$/;

function textoCorto(v, max) {
  return String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Lista de {nombre, items} sin nombres vacíos ni repetidos (case-insensitive), con tope.
function conNombresUnicos(raw, max, armar) {
  const vistos = new Set();
  const salida = [];
  for (const x of (Array.isArray(raw) ? raw : []).slice(0, max)) {
    const nombre = textoCorto(x && x.nombre, LARGO_NOMBRE);
    if (!nombre || vistos.has(nombre.toLowerCase())) continue;
    vistos.add(nombre.toLowerCase());
    salida.push({ nombre, ...armar(x) });
  }
  return salida;
}

// Lo que se guarda en el JSON. Los ids terminan en el IN () del SQL, así que entran limpios.
function gruposSanitizados(raw) {
  return conNombresUnicos(raw, MAX_GRUPOS, g => ({
    categorias: conNombresUnicos(g.categorias, MAX_CATEGORIAS, c => ({
      productos: productosSanitizados(c.productos),
    })),
  }));
}

// Todos los códigos sin repetir: se consultan una vez y después se reparten.
function idsDeGrupos(grupos) {
  const ids = new Set();
  (grupos || []).forEach(g => (g.categorias || []).forEach(c =>
    (c.productos || []).forEach(p => ids.add(String(p.id)))));
  return [...ids];
}

// 'YYYY-MM' del último mes cerrado respecto de `hoy`.
function mesCerradoAnterior(hoy = new Date()) {
  const d = new Date(Date.UTC(hoy.getFullYear(), hoy.getMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}

function mesValido(raw) {
  return RE_MES.test(String(raw ?? ''));
}

// Los CANT_MESES meses que terminan en `hasta`, del más viejo al más nuevo.
function mesesHasta(hasta) {
  const [, y, m] = RE_MES.exec(hasta);
  return Array.from({ length: CANT_MESES }, (_, i) =>
    new Date(Date.UTC(Number(y), Number(m) - CANT_MESES + i, 1)).toISOString().slice(0, 7));
}

// Rango de fechas (YYYY-MM-DD) que cubre los meses: 1º del primero a fin del último.
function rangoDeMeses(meses) {
  const [y, m] = meses[meses.length - 1].split('-').map(Number);
  const fin = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { desde: `${meses[0]}-01`, hasta: fin };
}

// LOSANO (IdCliente 1790) se cuenta recién desde diciembre 2026: antes sus cotizaciones no
// entran en el resumen de Laura (decisión del usuario, 2026-12-03).
const CLIENTES_DESDE = [{ id: '1790', desde: '2026-12-01' }];

function sqlClientesDesde() {
  return CLIENTES_DESDE.map(c => ` AND NOT (v.IdCliente = '${c.id}' AND v.Fecha < '${c.desde}')`).join('');
}

// whereVentas descarta los comprobantes con total <= 0; acá tienen que restar las notas de
// crédito (eNCRED) y devoluciones de cotización (DEV-COTIZACION), como en el informe de
// ventas por producto de SIGA que usa Laura.
function whereConDevoluciones(p) {
  const w = whereVentas(p);
  const sinFiltro = w.replace(/\s*AND v\.ImporteTotal > 0/, '');
  if (sinFiltro === w) throw new Error('whereVentas cambió: revisar el filtro ImporteTotal > 0');
  return sinFiltro;
}

// Una fila por producto y mes. Todas las sucursales menos las ficticias (6/8/11): el IN
// de whereVentas recibe un subselect en vez de una lista fija para no tener que mantener
// los ids reales acá. Sin recorte por rubro: los códigos los eligió el usuario.
function sqlVentasMensuales(rango, idsCsv) {
  const sucIdsCsv = `SELECT IdSucursal FROM Sucursales WHERE ${sqlExcluirSucursales('IdSucursal')}`;
  return `SELECT vp.IdProducto, p.NombreProducto AS Nombre,
      YEAR(v.Fecha) AS Anio, MONTH(v.Fecha) AS Mes,
      SUM(vp.Cantidad) AS Unidades, SUM(${exprImporteRenglon()}) AS Facturacion
    FROM VentasProductos vp
    ${JOIN_CLAVE5}
    ${JOIN_CLIENTE_CAT}
    INNER JOIN Productos p ON p.IdProducto = vp.IdProducto
    WHERE ${whereConDevoluciones({ desde: rango.desde, hasta: rango.hasta, sucIdsCsv })}
      AND vp.IdProducto IN (${idsCsv})${sqlClientesDesde()}
    GROUP BY vp.IdProducto, p.NombreProducto, YEAR(v.Fecha), MONTH(v.Fecha)`;
}

function mesesVacios() {
  return Array.from({ length: CANT_MESES }, () => ({ unidades: 0, facturacion: 0 }));
}

function sumarEn(celdas, i, unidades, facturacion) {
  celdas[i].unidades += unidades;
  celdas[i].facturacion += facturacion;
}

// Reparte las filas en grupo/categoría/producto respetando el orden del usuario. Un código
// en varias categorías suma en cada una (y en cada grupo); los totales generales salen de
// los ids únicos para no contarlo dos veces.
function armarResumen(rows, grupos, meses) {
  const idxMes = new Map(meses.map((m, i) => [m, i]));
  const porId = new Map();
  (rows || []).forEach(r => {
    const i = idxMes.get(`${r.Anio}-${String(r.Mes).padStart(2, '0')}`);
    if (i === undefined) return;
    const id = String(r.IdProducto ?? '').trim();
    if (!porId.has(id)) porId.set(id, { nombre: '', meses: mesesVacios() });
    const acc = porId.get(id);
    if (r.Nombre) acc.nombre = String(r.Nombre);
    sumarEn(acc.meses, i, Number(r.Unidades || 0), Number(r.Facturacion || 0));
  });

  const sumar = (destino, origen) => origen.forEach((c, i) => sumarEn(destino, i, c.unidades, c.facturacion));
  const salida = (grupos || []).map(g => {
    const gMeses = mesesVacios();
    const categorias = (g.categorias || []).map(c => {
      const cMeses = mesesVacios();
      const productos = (c.productos || []).map(p => {
        const venta = porId.get(String(p.id));
        const pMeses = venta ? venta.meses.map(x => ({ ...x })) : mesesVacios();
        sumar(cMeses, pMeses);
        // El nombre de SIGA pisa al guardado, que puede haber quedado viejo.
        return { id: String(p.id), nombre: (venta && venta.nombre) || p.nombre || '', meses: pMeses };
      });
      sumar(gMeses, cMeses);
      return { nombre: c.nombre, meses: cMeses, productos };
    });
    return { nombre: g.nombre, meses: gMeses, categorias };
  });

  const totMeses = mesesVacios();
  const definidos = new Set(idsDeGrupos(grupos));
  porId.forEach((v, id) => { if (definidos.has(id)) sumar(totMeses, v.meses); });
  return { meses, grupos: salida, totales: { meses: totMeses } };
}

module.exports = {
  MAX_GRUPOS, MAX_CATEGORIAS, CANT_MESES,
  gruposSanitizados, idsDeGrupos, mesCerradoAnterior, mesValido, mesesHasta, rangoDeMeses,
  sqlVentasMensuales, armarResumen,
};
