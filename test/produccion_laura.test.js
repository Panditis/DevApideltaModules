'use strict';
const test = require('node:test');
const assert = require('node:assert');
const {
  gruposSanitizados, idsDeGrupos, mesCerradoAnterior, mesValido, mesesHasta, rangoDeMeses,
  sqlVentasMensuales, armarResumen,
} = require('../lib/produccion_laura');

test('gruposSanitizados recorta, descarta sin nombre y deduplica en cada nivel', () => {
  const out = gruposSanitizados([
    { nombre: '  Granolas ', categorias: [
      { nombre: 'Clásicas', productos: [{ codigo: '10', nombre: 'G A' }, { id: '10' }, { id: ' 11 ' }] },
      { nombre: 'CLÁSICAS', productos: [{ id: '12' }] },
      { nombre: '  ', productos: [{ id: '13' }] },
    ] },
    { nombre: 'granolas', categorias: [] },
    { nombre: '', categorias: [] },
    null,
  ]);
  assert.deepStrictEqual(out, [{
    nombre: 'Granolas',
    categorias: [{ nombre: 'Clásicas', productos: [{ id: '10', nombre: 'G A' }, { id: '11', nombre: '' }] }],
  }]);
});

test('gruposSanitizados tolera basura y la misma categoría en dos grupos', () => {
  assert.deepStrictEqual(gruposSanitizados('x'), []);
  const out = gruposSanitizados([
    { nombre: 'A', categorias: [{ nombre: 'X', productos: [] }] },
    { nombre: 'B', categorias: [{ nombre: 'X' }] },
  ]);
  assert.strictEqual(out.length, 2);
  assert.deepStrictEqual(out[1].categorias, [{ nombre: 'X', productos: [] }]);
});

test('meses: validación, último cerrado y cruce de año', () => {
  assert.ok(mesValido('2026-11'));
  assert.ok(!mesValido('2026-13'));
  assert.ok(!mesValido('2026-1'));
  assert.ok(!mesValido("2026-11' OR 1=1"));
  assert.strictEqual(mesCerradoAnterior(new Date(2026, 11, 3)), '2026-11');
  assert.strictEqual(mesCerradoAnterior(new Date(2027, 0, 15)), '2026-12');
  assert.deepStrictEqual(mesesHasta('2026-11'), ['2026-08', '2026-09', '2026-10', '2026-11']);
  assert.deepStrictEqual(mesesHasta('2027-01'), ['2026-10', '2026-11', '2026-12', '2027-01']);
  assert.deepStrictEqual(rangoDeMeses(mesesHasta('2027-01')), { desde: '2026-10-01', hasta: '2027-01-31' });
  assert.deepStrictEqual(rangoDeMeses(mesesHasta('2028-02')), { desde: '2027-11-01', hasta: '2028-02-29' });
});

test('sqlVentasMensuales excluye sucursales 6/8/11, filtra ids y agrupa por mes', () => {
  const sql = sqlVentasMensuales({ desde: '2026-08-01', hasta: '2026-11-30' }, "'10','11'");
  assert.match(sql, /IdSucursal NOT IN \(6,8,11\)/);
  assert.match(sql, /vp\.IdProducto IN \('10','11'\)/);
  assert.match(sql, /v\.Fecha >= '2026-08-01 00:00:00' AND v\.Fecha <= '2026-11-30 23:59:59'/);
  assert.match(sql, /'SUCURSAL'/);
  assert.match(sql, /GROUP BY vp\.IdProducto, p\.NombreProducto, YEAR\(v\.Fecha\), MONTH\(v\.Fecha\)/);
  assert.doesNotMatch(sql, /NombreRubro/);
  assert.match(sql, /AND NOT \(v\.IdCliente = '1790' AND v\.Fecha < '2026-12-01'\)/);
  assert.doesNotMatch(sql, /ImporteTotal > 0/); // notas de crédito y devoluciones restan
});

test('armarResumen reparte filas, respeta el orden y cuenta un código repetido en cada categoría', () => {
  const meses = mesesHasta('2027-01');
  const grupos = [
    { nombre: 'Z grupo', categorias: [
      { nombre: 'C1', productos: [{ id: '10', nombre: 'viejo' }, { id: '99', nombre: 'sin venta' }] },
      { nombre: 'C2', productos: [{ id: '10', nombre: 'viejo' }] },
    ] },
    { nombre: 'A grupo', categorias: [{ nombre: 'C3', productos: [{ id: '20', nombre: 'B' }] }] },
  ];
  const rows = [
    { IdProducto: '10', Nombre: 'GRANOLA SIGA', Anio: 2026, Mes: 12, Unidades: 2, Facturacion: 100 },
    { IdProducto: '10', Nombre: 'GRANOLA SIGA', Anio: 2027, Mes: 1, Unidades: 1, Facturacion: 50 },
    { IdProducto: '20', Nombre: null, Anio: 2026, Mes: 10, Unidades: 5, Facturacion: 500 },
    { IdProducto: '20', Nombre: null, Anio: 2025, Mes: 1, Unidades: 9, Facturacion: 9 }, // fuera de rango
  ];
  const r = armarResumen(rows, grupos, meses);
  assert.deepStrictEqual(r.meses, meses);
  assert.deepStrictEqual(r.grupos.map(g => g.nombre), ['Z grupo', 'A grupo']);
  const [c1, c2] = r.grupos[0].categorias;
  assert.strictEqual(c1.productos[0].nombre, 'GRANOLA SIGA');
  assert.strictEqual(c1.productos[1].nombre, 'sin venta');
  assert.deepStrictEqual(c1.meses[2], { unidades: 2, facturacion: 100 });
  assert.deepStrictEqual(c2.meses[3], { unidades: 1, facturacion: 50 });
  assert.deepStrictEqual(r.grupos[0].meses[2], { unidades: 4, facturacion: 200 });
  assert.strictEqual(r.grupos[1].categorias[0].productos[0].nombre, 'B');
  assert.deepStrictEqual(r.grupos[1].meses[0], { unidades: 5, facturacion: 500 });
  // Totales por código único: el 10 no se duplica.
  assert.deepStrictEqual(r.totales.meses, [
    { unidades: 5, facturacion: 500 }, { unidades: 0, facturacion: 0 },
    { unidades: 2, facturacion: 100 }, { unidades: 1, facturacion: 50 },
  ]);
  // Mutar un producto no toca a su gemelo en la otra categoría.
  c1.productos[0].meses[2].unidades = 999;
  assert.strictEqual(c2.productos[0].meses[2].unidades, 2);
});

test('armarResumen sin códigos devuelve la estructura en cero', () => {
  const grupos = gruposSanitizados([{ nombre: 'G', categorias: [{ nombre: 'C', productos: [] }] }]);
  assert.deepStrictEqual(idsDeGrupos(grupos), []);
  const r = armarResumen([], grupos, mesesHasta('2026-11'));
  assert.strictEqual(r.grupos[0].categorias[0].meses.length, 4);
  assert.ok(r.totales.meses.every(m => m.unidades === 0 && m.facturacion === 0));
});
