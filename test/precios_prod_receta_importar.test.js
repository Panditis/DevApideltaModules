'use strict';
const test = require('node:test');
const assert = require('node:assert');
const ed = require('../public/js/precios_prod_receta_editor.js');
globalThis.prrNum = ed.prrNum;
globalThis.prrTxt = n => (n == null ? '' : String(n).replace('.', ','));
const { mezclarFormula, textoImportado } = require('../public/js/precios_prod_receta_importar.js');

const COMPS = [{ plu: 100, nombre: 'Harina', cantidad: 0.5, unidad: 'kg' }, { plu: '200', nombre: 'Huevo', cantidad: 2, unidad: 'u' }, { plu: '300', nombre: 'Sal', cantidad: 0.01, unidad: 'kg' }];
const PREVIOS = [{ plu: '200', cant: '9', unidad: 'kg', nombre: 'Huevo' }, { plu: '999', cant: '1', unidad: 'kg', nombre: 'Otro' }];

test('reemplazar: sólo queda la fórmula, cantidades con coma y unidad de SIGA', () => {
  const r = mezclarFormula(PREVIOS, COMPS, { modo: 'reemplazar', esVar: false, baseMp: [] });
  assert.deepStrictEqual(r.items.map(i => [i.plu, i.cant, i.unidad]), [['100', '0,5', 'kg'], ['200', '2', 'u'], ['300', '0,01', 'kg']]);
  assert.strictEqual(r.importados, 3);
});
test('agregar: conserva lo previo y suma sólo los PLUs que faltan', () => {
  const r = mezclarFormula(PREVIOS, COMPS, { modo: 'agregar', esVar: false, baseMp: [] });
  assert.deepStrictEqual(r.items.map(i => i.plu), ['200', '999', '100', '300']);
  assert.strictEqual(r.items[0].cant, '9');
  assert.strictEqual(r.importados, 2);
});
test('variante: omite PLUs que la base hereda y los cuenta', () => {
  const r = mezclarFormula([], COMPS, { modo: 'reemplazar', esVar: true, baseMp: [{ plu: 100, cantidad: 1 }] });
  assert.deepStrictEqual(r.items.map(i => i.plu), ['200', '300']);
  assert.strictEqual(r.omitidosBase, 1);
});
test('base ignora baseMp; unidad desconocida cae a kg; repetidos se descartan; no muta la entrada', () => {
  const previos = [...PREVIOS];
  const r = mezclarFormula(previos, [{ plu: '1', cantidad: 1, unidad: 'lt' }, { plu: '1', cantidad: 2, unidad: 'kg' }], { modo: 'agregar', esVar: false, baseMp: [{ plu: '1' }] });
  assert.deepStrictEqual(r.items.slice(2).map(i => [i.plu, i.unidad]), [['1', 'kg']]);
  assert.strictEqual(previos.length, 2);
});
test('textoImportado: plural, omitidos y caso sin nada', () => {
  const f = { nombre: 'Pepas', plu: '55' };
  assert.match(textoImportado(f, 1, 0), /Importados 1 ingrediente de «Pepas» \(PLU 55\)\./);
  assert.match(textoImportado(f, 3, 2), /Se omitieron 2 que la base ya hereda/);
  assert.match(textoImportado(f, 0, 0), /No se importó nada/);
});
