'use strict';
const test = require('node:test');
const assert = require('node:assert');
const H = require('../lib/precios_produccion_herencia');
const { recetaEfectiva, costearReceta, validarReceta, escalarVariantes } = require('../lib/precios_produccion');

const BASE = { nombre: 'Base', rendimientoKg: 10, materiasPrimas: [
  { plu: '300', cantidad: 5, unidad: 'kg' }, { plu: '7067', cantidad: 1, unidad: 'kg' }, { plu: '50', cantidad: 2, unidad: 'u' }] };
const RECETAS = { base: BASE };

test('filasEfectivas: base − quita, cantidades sobrescritas, + extras (orden: base, luego extras)', () => {
  const v = { varianteDe: 'base', sobrescribe: { 300: 6 }, quita: ['7067'], extras: [{ plu: '9', cantidad: 1, unidad: 'kg' }] };
  assert.deepStrictEqual(H.filasEfectivas(v, BASE).map(f => [f.plu, f.cantidad]), [['300', 6], ['50', 2], ['9', 1]]);
});

test('rendimientoVariante: base + Δkg de filas efectivas (las "u" no suman); explícito gana', () => {
  // +1 (300: 5→6) −1 (quita 7067) +1 (extra kg) +3 (extra u: no suma) → 10 + 1
  const v = { sobrescribe: { 300: 6 }, quita: ['7067'], extras: [{ plu: '9', cantidad: 1, unidad: 'kg' }, { plu: '8', cantidad: 3, unidad: 'u' }] };
  assert.strictEqual(H.rendimientoVariante(v, BASE), 11);
  assert.strictEqual(H.rendimientoVariante({ ...v, rendimientoKg: 7 }, BASE), 7);
  assert.strictEqual(H.rendimientoVariante({ sobrescribe: { 50: 9 } }, BASE), 10); // fila en u
});

test('sin delta: el mismo costo que la herencia vieja (base + extras)', () => {
  const costoDe = plu => ({ 300: { costo: 400 }, 7067: { costo: 2800 }, 50: { costo: 10 }, 9: { costo: 100 } })[plu] || null;
  const v = { nombre: 'Miel', varianteDe: 'base', extras: [{ plu: '9', cantidad: 1, unidad: 'kg' }] };
  const c = costearReceta({ receta: v, recetasDelProducto: { ...RECETAS, miel: v }, costoDe });
  // (2000 + 2800 + 20 + 100) / 11
  assert.strictEqual(c.costoKg, 447.27);
  assert.strictEqual(c.costoBaseIngredientes, 4820);
  assert.strictEqual(recetaEfectiva(v, RECETAS).rendimientoKg, 11);
});

test('costearReceta con delta: costoBaseIngredientes cuenta sólo las filas de base que quedan', () => {
  const costoDe = plu => ({ 300: { costo: 400 }, 7067: { costo: 2800 }, 50: { costo: 10 } })[plu] || null;
  const v = { nombre: 'Light', varianteDe: 'base', quita: ['7067'], sobrescribe: { 300: 4 } };
  const c = costearReceta({ receta: v, recetasDelProducto: { ...RECETAS, v }, costoDe });
  assert.strictEqual(c.costoBaseIngredientes, 1620);
  assert.strictEqual(c.rendimientoKg, 8); // 10 − 1 − 1
});

test('variantesAfectadas: base que borra una fila sobrescrita por una variante', () => {
  const recetas = { base: BASE, a: { nombre: 'A', varianteDe: 'base', sobrescribe: { 300: 6 } }, b: { nombre: 'B', varianteDe: 'base', quita: ['300'] } };
  const nueva = [{ plu: '7067', cantidad: 1, unidad: 'kg' }];
  assert.deepStrictEqual(H.variantesAfectadas(recetas, 'base', nueva), [{ id: 'a', nombre: 'A', claves: ['300'] }]);
  assert.deepStrictEqual(H.variantesAfectadas(recetas, 'base', BASE.materiasPrimas), []);
});

test('podarQuitas: saca de las variantes las quitas que ya no están en la base', () => {
  const recetas = { base: { ...BASE, materiasPrimas: [BASE.materiasPrimas[0]] }, b: { nombre: 'B', varianteDe: 'base', quita: ['300', '7067'] } };
  const r = H.podarQuitas(recetas, 'base');
  assert.deepStrictEqual(r.b.quita, ['300']);
  assert.deepStrictEqual(recetas.b.quita, ['300', '7067']); // no muta
  const sinNada = H.podarQuitas({ base: { ...BASE, materiasPrimas: [BASE.materiasPrimas[1]] }, b: { varianteDe: 'base', quita: ['300'] } }, 'base');
  assert.ok(!('quita' in sinNada.b));
});

test('validarReceta: variante con sobrescribe/quita válidos; claves fuera de la base o repetidas fallan', () => {
  const prod = { recetas: RECETAS };
  const ok = validarReceta({ nombre: 'V', varianteDe: 'base', sobrescribe: { 300: 6 }, quita: ['7067'] }, prod, 'v');
  assert.deepStrictEqual([ok.sobrescribe, ok.quita, ok.extras], [{ 300: 6 }, ['7067'], []]);
  const sinDelta = validarReceta({ nombre: 'V', varianteDe: 'base' }, prod, 'v');
  assert.ok(!('sobrescribe' in sinDelta) && !('quita' in sinDelta));
  assert.throws(() => validarReceta({ nombre: 'V', varianteDe: 'base', sobrescribe: { 999: 1 } }, prod, 'v'), /sobrescribe.*999/);
  assert.throws(() => validarReceta({ nombre: 'V', varianteDe: 'base', sobrescribe: { 300: 0 } }, prod, 'v'), /mayor a 0/);
  assert.throws(() => validarReceta({ nombre: 'V', varianteDe: 'base', quita: ['999'] }, prod, 'v'), /quita.*999/);
  assert.throws(() => validarReceta({ nombre: 'V', varianteDe: 'base', quita: ['300'], sobrescribe: { 300: 2 } }, prod, 'v'), /quita y sobrescribe/);
});

test('escalarVariantes: también escala sobrescribe', () => {
  const r = escalarVariantes({ base: BASE, v: { varianteDe: 'base', sobrescribe: { 300: 6 }, extras: [] } }, 'base', 2);
  assert.deepStrictEqual(r.v.sobrescribe, { 300: 12 });
});

test('insumosDe: forma común de insumos (Con receta) y componentes (Envasado)', () => {
  assert.deepStrictEqual(H.insumosDe({ insumos: [{ plu: '1', cantidad: 1, rol: 'tapa' }] }), [{ plu: '1', cantidad: 1, rol: 'tapa' }]);
  assert.deepStrictEqual(H.insumosDe({ componentes: [{ plu: '2', cantidad: 3 }] }), [{ plu: '2', cantidad: 3, rol: null }]);
  assert.deepStrictEqual(H.insumosDe({}), []);
});
