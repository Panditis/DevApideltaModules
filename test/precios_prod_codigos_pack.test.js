'use strict';
// Pack/Bulto de la pestaña Códigos (funciones puras, portado de los tests de la vista global). Script de browser sin DOM: sólo exporta.
const test = require('node:test');
const assert = require('node:assert');
const p = require('../public/js/precios_prod_codigos_pack.js');

const esquema = {
  nombre: 'Pepas 500 g',
  mayoristas: [{ plu: '5001', nombre: 'Pack x6', tipo: 'pack', origen: 'siga', unidades: 6, vigente: 2900 }, { plu: '5002', nombre: 'Bulto x24', tipo: 'bulto', unidades: 24, vigente: 11000 }],
  sugeridos: { sistema: { mayoristas: [{ plu: '5001', neto: 2500, conIva: 3025, deltaPct: 4.3, estado: 'subir', margenTotalNetoPct: 31.2, margenTotalIvaPct: 58 }] } },
};
const det = { presentaciones: { 101: { nombre: 'Pepas 500 g', esquema }, 102: { esquema: { mayoristas: [] } } } };

test('filas pack/bulto de un código: vínculos con sugerido del sistema', () => {
  const f = p.prcpFilas(det, '101');
  assert.strictEqual(f.length, 2);
  assert.deepStrictEqual(f[0], { plu: '5001', nombre: 'Pack x6', tipo: 'pack', origen: 'siga', unidades: 6, vigente: 2900, neto: 2500, conIva: 3025, deltaPct: 4.3, estado: 'subir', margenNetoPct: 31.2, margenIvaPct: 58, faltante: null });
  assert.strictEqual(f[1].neto, null); // sin sugerido para ese bulto
});

test('filas: sin vínculos = [], sin costeo = null, sugerido con error muestra el vigente sin precios', () => {
  assert.deepStrictEqual(p.prcpFilas(det, '102'), []);
  assert.strictEqual(p.prcpFilas(det, '201'), null);
  assert.strictEqual(p.prcpFilas(null, '101'), null);
  const roto = { presentaciones: { 101: { esquema: { ...esquema, sugeridos: { sistema: { error: 'sin costo' } } } } } };
  const f = p.prcpFilas(roto, '101');
  assert.deepStrictEqual([f[0].neto, f[0].vigente], [null, 2900]);
});

test('filas: origen manual se respeta; sin campo = de SIGA (no se ofrece Quitar)', () => {
  const d = { presentaciones: { 101: { esquema: { mayoristas: [{ plu: '5001', nombre: 'Pack x6', tipo: 'pack', origen: 'manual' }, { plu: '5002', nombre: 'Bulto', tipo: 'bulto' }] } } } };
  assert.deepStrictEqual(p.prcpFilas(d, '101').map(f => f.origen), ['manual', 'siga']);
});

test('tipo sugerido de pack/bulto por nombre', () => {
  assert.strictEqual(p.prcpTipoSugerido('Pack x6 pepas'), 'pack');
  assert.strictEqual(p.prcpTipoSugerido('Packaging caja'), 'bulto');
  assert.strictEqual(p.prcpTipoSugerido(null), 'bulto');
});

test('chequeo de asignación de pack/bulto', () => {
  const vinc = [{ plu: '5001', basePlu: '101', baseNombre: 'Pepas' }, { plu: '5002', basePlu: '300', baseNombre: 'Otro' }];
  assert.strictEqual(p.prcpChequear('101', '', vinc).ok, false);
  assert.strictEqual(p.prcpChequear('101', '101', vinc).ok, false); // el propio código
  assert.deepStrictEqual(p.prcpChequear('101', '5001', vinc), { ok: true, mueveDe: null }); // ya es de este código
  assert.deepStrictEqual(p.prcpChequear('101', '5002', vinc), { ok: true, mueveDe: { basePlu: '300', baseNombre: 'Otro' } });
  assert.deepStrictEqual(p.prcpChequear('101', '9999', vinc), { ok: true, mueveDe: null });
});
