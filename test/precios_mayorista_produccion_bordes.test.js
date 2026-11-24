'use strict';
// Código mayorista en Producción: bordes del piso (QA 2026-11-24).
const test = require('node:test');
const assert = require('node:assert');
const E = require('../lib/precios_esquema');
const L = require('../lib/precios_listado_esquema');
const { CFG } = require('./precios_esquema_fixture');

const vinc = (plu, basePlu, tipo = 'bulto') => ({ plu, nombre: plu, basePlu, cantidad: 6, tipo });
const listar = (presentaciones, vinculos, costeo = {}) => L.listadoProduccion({ presentaciones, vigentes: new Map(),
  mayoristasDe: L.crearMayoristasDe({ vinculos, vigentes: new Map() }), costeo, cfg: CFG });
const pres = (plu, extra) => ({ productoId: 'p', recetaId: 'r1', plu, nombre: `N${plu}`, ...extra });
const fila = (filas, plu) => filas.find(f => f.plu === plu);
const vinculo = (filas, plu) => fila(filas, plu).sugeridos.sistema.mayoristas[0];

test('piso: dos bolsas Pack → la más barata en $/kg; el vínculo nunca baja y el minorista no cambia', () => {
  const filas = listar([pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'pack' }), pres('4', { costoUnidad: 1500, kgPorUnidad: 20, mayorista: 'pack' }),
    pres('2', { costoUnidad: 50, kgPorUnidad: 1 }), pres('3', { costoUnidad: 5000, kgPorUnidad: 1 })], [vinc('50', '2'), vinc('51', '3')]);
  const kg = Math.min(fila(filas, '1').sugeridos.sistema.minorista.precio / 10, fila(filas, '4').sugeridos.sistema.minorista.precio / 20);
  assert.strictEqual(vinculo(filas, '2').pisoKg, E.r2(kg * 1.02));
  assert.ok(vinculo(filas, '2').neto >= vinculo(filas, '2').netoSinPiso);
  const sinPiso = listar([pres('3', { costoUnidad: 5000, kgPorUnidad: 1 })], [vinc('51', '3')]);
  assert.deepStrictEqual(vinculo(filas, '3'), vinculo(sinPiso, '3')); // ya por encima: intacto
  const solo2 = listar([pres('2', { costoUnidad: 50, kgPorUnidad: 1 })], [vinc('50', '2')]);
  assert.deepStrictEqual(fila(filas, '2').sugeridos.sistema.minorista, fila(solo2, '2').sugeridos.sistema.minorista);
});

test('piso: la bolsa de otro producto no alcanza; recetas independientes (otra recetaId) tampoco', () => {
  const filas = listar([{ ...pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'pack' }), productoId: 'otro' }, pres('2', { costoUnidad: 90, kgPorUnidad: 1 })], [vinc('50', '2')]);
  assert.strictEqual(vinculo(filas, '2').pisoAplicado, undefined);
});

test('piso: vínculo con kg por paquete del no mayorista → $/kg = neto ÷ (unidades × kgPorUnidad)', () => {
  const filas = listar([pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'pack' }), pres('2', { costoUnidad: 40, kgPorUnidad: 0.5 })], [vinc('50', '2')]);
  const v = vinculo(filas, '2');
  assert.strictEqual(v.pisoAplicado, true);
  assert.ok(v.neto / (1 * 0.5) >= v.pisoKg - 1e-9);
});

test('sin marca: Producción idéntica con y sin la rama mayorista (mayoristaCfg no influye)', () => {
  const p = [pres('2', { costoUnidad: 90, kgPorUnidad: 1, margenExtra: { minorista: 3 } })];
  const a = L.listadoProduccion({ presentaciones: p, vigentes: new Map(), mayoristasDe: L.crearMayoristasDe({ vinculos: [vinc('50', '2')], vigentes: new Map() }), costeo: {}, cfg: CFG });
  const b = L.listadoProduccion({ presentaciones: p, vigentes: new Map(), mayoristasDe: L.crearMayoristasDe({ vinculos: [vinc('50', '2')], vigentes: new Map() }), costeo: {}, cfg: CFG, mayoristaCfg: { descPackPct: 30, descBultoPct: 30, pisoVinculadoPct: 0 } });
  assert.deepStrictEqual(a, b);
});

test('código mayorista con margen fijo del producto: minorista CON IVA y no sirve de piso', () => {
  const costeo = { margenProducto: { 1: { modo: 'fijo', minorista: 40 } } };
  const filas = listar([pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'pack' }), pres('2', { costoUnidad: 10, kgPorUnidad: 1 })], [vinc('50', '2')], costeo);
  assert.strictEqual(fila(filas, '1').mayorista, true);
  assert.notStrictEqual(fila(filas, '1').sugeridos.sistema.minorista.sinIva, true);
  assert.strictEqual(vinculo(filas, '2').pisoAplicado, undefined);
});

test('margen fijo en una bolsa mayorista, otra sin margen fijo → esa sí sirve de piso', () => {
  const costeo = { margenProducto: { 1: { modo: 'fijo', minorista: 40 } } };
  const filas = listar([pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'pack' }), pres('4', { costoUnidad: 1500, kgPorUnidad: 20, mayorista: 'pack' }),
    pres('2', { costoUnidad: 10, kgPorUnidad: 1 })], [vinc('50', '2')], costeo);
  const b = fila(filas, '4').sugeridos.sistema.minorista;
  assert.strictEqual(b.sinIva, true);
  assert.strictEqual(vinculo(filas, '2').pisoKg, E.r2((b.precio / 20) * 1.02));
});

test('vínculo de granel no lleva piso (unidades ya en kg)', () => {
  const filas = listar([pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'pack' }), pres('2', { costoUnidad: 10, kgPorUnidad: 2 })],
    [{ ...vinc('50', '2'), granel: true }]);
  assert.strictEqual(vinculo(filas, '2').pisoAplicado, undefined);
});
