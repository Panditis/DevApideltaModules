'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { candidatosVariante } = require('../lib/prod2_vinculos');
const { armarVinculos } = require('../lib/precios_pack_bulto');

test('candidatosVariante: productos de SIGA con un solo componente = el minorista', () => {
  const filas = [
    { plu: '9001', nombre: 'Miel Pack x6', basePlu: '500', cantidad: 6 },
    { plu: '9002', nombre: 'Miel Caja', basePlu: '500', cantidad: 12 },
    { plu: '9003', nombre: 'Mix Bulto', basePlu: '500', cantidad: 1 }, { plu: '9003', nombre: 'Mix Bulto', basePlu: '501', cantidad: 1 },
    { plu: '9004', nombre: 'Otro Bulto', basePlu: '777', cantidad: 3 },
  ];
  assert.deepStrictEqual(candidatosVariante('500', armarVinculos(filas, {}).vinculos, new Set(['9002'])), [
    { plu: '9001', nombre: 'Miel Pack x6', tipo: 'pack', unidades: 6, yaCargado: false },
    { plu: '9002', nombre: 'Miel Caja', tipo: 'bulto', unidades: 12, yaCargado: true },
  ]);
});

test('candidatosVariante: unidades fraccionarias (pesables) pasan tal cual', () => {
  const filas = [{ plu: '9005', nombre: 'Nuez Bulto', basePlu: '500', cantidad: 0.5 }];
  assert.deepStrictEqual(candidatosVariante('500', armarVinculos(filas, {}).vinculos, new Set()),
    [{ plu: '9005', nombre: 'Nuez Bulto', tipo: 'bulto', unidades: 0.5, yaCargado: false }]);
});
