'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { costoReceta } = require('../lib/prod2_costeo');

const receta = {
  ingredientes: [
    { plu: '100', cantidad: 10, unidad: 'kg' },
    { plu: '200', cantidad: 4, unidad: 'unid' },
  ],
  insumos: [{ plu: '300', cantidad: 2, rol: 'bolsa' }],
  rindeKg: 10,
  mermaPct: 20,
  costosIndirectos: { maquinaria: 5, manoObra: 10, servicios: 2.5, otros: 0 },
};

test('costoReceta: (ingredientes + insumos) ÷ (rinde × (1−merma)) + indirectos', () => {
  const costos = { 100: 50, 200: 25, 300: 10 };
  const r = costoReceta(receta, plu => costos[plu]);
  // lote = 10×50 + 4×25 + 2×10 = 620; kg netos = 10 × 0.8 = 8; 620/8 = 77.5; + 17.5 = 95
  assert.strictEqual(r.subtotalLote, 620);
  assert.strictEqual(r.kgNetos, 8);
  assert.strictEqual(r.indirectosKg, 17.5);
  assert.strictEqual(r.costoKg, 95);
  assert.deepStrictEqual(r.faltantes, []);
  assert.strictEqual(r.lineas.length, 3);
  assert.deepStrictEqual(r.lineas[0], { plu: '100', cantidad: 10, unidad: 'kg', rol: 'ingrediente', costoUnit: 50, importe: 500 });
});

test('costoReceta: PLU sin costo → faltante y costoKg null', () => {
  const r = costoReceta(receta, plu => (plu === '200' ? null : 1));
  assert.deepStrictEqual(r.faltantes, ['200']);
  assert.strictEqual(r.costoKg, null);
});

test('costoReceta no muta la receta', () => {
  const copia = JSON.parse(JSON.stringify(receta));
  costoReceta(receta, () => 1);
  assert.deepStrictEqual(receta, copia);
});

const { costoCodigo } = require('../lib/prod2_costeo');
const COSTOS = { 301: 20, 302: 5 };

test('costoCodigo: kgMP × costoKg + insumos', () => {
  const c = costoCodigo({ kgMP: 0.5, insumos: [{ plu: '301', cantidad: 2, rol: 'envase' }] }, { costoKgReceta: 1000, costoDe: p => COSTOS[p] });
  assert.strictEqual(c.base.importe, 500);
  assert.strictEqual(c.costo, 540);
  assert.deepStrictEqual(c.faltantes, []);
});

test('costoCodigo variante: unidades × costo minorista (con sus insumos) + insumos propios', () => {
  const c = costoCodigo({ variante: { deMinorista: '1', tipo: 'bulto', unidades: 6 }, insumos: [{ plu: '302', cantidad: 1, rol: 'otro' }] }, { costoMinorista: 540, costoDe: p => COSTOS[p] });
  assert.strictEqual(c.base.importe, 3240);
  assert.strictEqual(c.costo, 3245);
});

test('costoCodigo variante pesable: 0.5 × costo minorista', () => {
  const c = costoCodigo({ variante: { deMinorista: '1', tipo: 'bulto', unidades: 0.5 }, insumos: [] }, { costoMinorista: 540, costoDe: p => COSTOS[p] });
  assert.strictEqual(c.base.importe, 270);
  assert.strictEqual(c.costo, 270);
});

test('costoCodigo con faltantes → costo null', () => {
  const sinInsumo = costoCodigo({ kgMP: 1, insumos: [{ plu: '999', cantidad: 1, rol: 'otro' }] }, { costoKgReceta: 10, costoDe: () => null });
  assert.deepStrictEqual(sinInsumo.faltantes, ['999']);
  assert.strictEqual(sinInsumo.costo, null);
  const sinBase = costoCodigo({ kgMP: 1, insumos: [] }, { costoKgReceta: null, costoDe: () => 1 });
  assert.strictEqual(sinBase.costo, null);
  assert.deepStrictEqual(sinBase.faltantes, ['base']);
});
