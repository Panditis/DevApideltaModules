'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { costosMP } = require('../lib/prod2_costos_mp');
const { ErrorProd2 } = require('../lib/prod2_store');

const fila = (plu, rubro, costoSistema, costoMercaderia = null) => ({ plu, nombre: `P${plu}`, rubro, costoSistema, costoMercaderia });
const siga = filas => async () => new Map(filas.map(f => [f.plu, f]));

test('costosMP: Reventa usa manual > decisión > sistema; Fraccionado granel e insumo; resto SIGA', async () => {
  const costeo = {
    costoPorProducto: { 1: 150 },
    decisiones: { 2: { fuente: 'ultimaCompra' } },
    fraccionado: { envasePorPeso: { 500: { bolsaPlu: '5' } } },
  };
  const r = await costosMP(['1', 2, '3', '4', '5', '9'], {
    leerCosteo: () => costeo,
    costosSiga: siga([fila('1', 'Almacen', 100), fila('2', 'Almacen', 100, 120), fila('3', 'Pesables Deposito', 80),
      fila('4', 'Envases', 7), fila('5', 'Envases', 3)]),
  });
  assert.deepStrictEqual(r.get('1'), { costo: 150, fuente: 'reventa', porActualizar: false });
  assert.deepStrictEqual(r.get('2'), { costo: 120, fuente: 'reventa', porActualizar: false });
  assert.deepStrictEqual(r.get('3'), { costo: 80, fuente: 'fraccionado', porActualizar: false });
  assert.deepStrictEqual(r.get('4'), { costo: 7, fuente: 'siga', porActualizar: false });
  assert.deepStrictEqual(r.get('5'), { costo: 3, fuente: 'fraccionado', porActualizar: false });
  assert.deepStrictEqual(r.get('9'), { costo: null, fuente: null, porActualizar: false });
});

test('costosMP: aplica costos extra del PLU y la decisión "precio" no es un costo', async () => {
  const costeo = { decisiones: { 1: { fuente: 'precio' } }, costosExtraFraccionado: { 3: [{ tipo: 'pct', valor: 10 }] } };
  const r = await costosMP(['1', '3'], { leerCosteo: () => costeo, costosSiga: siga([fila('1', 'Almacen', 100), fila('3', 'Pesables Deposito', 80)]) });
  assert.strictEqual(r.get('1').costo, 100);
  assert.strictEqual(r.get('1').fuente, 'reventa');
  assert.ok(r.get('3').costo >= 80);
});

test('costosMP: fuente decidida sin dato → costo null, no cae a otra fuente', async () => {
  const r = await costosMP(['2'], { leerCosteo: () => ({ decisiones: { 2: { fuente: 'ultimaCompra' } } }), costosSiga: siga([fila('2', 'Almacen', 100)]) });
  assert.deepStrictEqual(r.get('2'), { costo: null, fuente: 'reventa', porActualizar: false });
});

test('costosMP: SIGA caído → ErrorProd2 503; sin PLUs no consulta', async () => {
  const caido = async () => { throw new Error('ECONNREFUSED'); };
  await assert.rejects(costosMP(['1'], { leerCosteo: () => ({}), costosSiga: caido }), e => e instanceof ErrorProd2 && e.status === 503);
  const vacio = await costosMP([], { leerCosteo: () => ({}), costosSiga: caido });
  assert.strictEqual(vacio.size, 0);
});

test('costosMP: no muta el costeo', async () => {
  const costeo = Object.freeze({ costoPorProducto: Object.freeze({ 1: 150 }) });
  await costosMP(['1'], { leerCosteo: () => costeo, costosSiga: siga([fila('1', 'Almacen', 100)]) });
});
