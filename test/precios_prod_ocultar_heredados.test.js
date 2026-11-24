'use strict';
// Ocultar heredados (receta e insumos de una variedad): sólo render; el cálculo sigue con todas las filas.
const test = require('node:test');
const assert = require('node:assert');
const po = require('../public/js/precios_prod_ocultar_heredados.js');
const ed = require('../public/js/precios_prod_receta_editor.js');

const filas = [
  { plu: '1', origen: 'heredada', importe: 10, unidad: 'kg', cant: '1' },
  { plu: '2', origen: 'sobrescrita', importe: 20, unidad: 'kg', cant: '2' },
  { plu: '3', origen: 'quitada', importe: 30, unidad: 'kg', cant: '3' },
  { plu: '4', origen: 'heredada', importe: 40, unidad: 'kg', cant: '4' },
  { plu: '5', origen: 'propia', importe: 50, unidad: 'kg', cant: '5' },
];

test('poContar y poVisibles: sólo se ocultan las heredadas (receta y insumos)', () => {
  assert.strictEqual(po.poContar(filas), 2);
  assert.strictEqual(po.poContar([{ origen: 'heredado' }, { origen: 'propio' }]), 1);
  assert.deepStrictEqual(po.poVisibles(filas, true).map(f => f.plu), ['2', '3', '5']);
  assert.strictEqual(po.poVisibles(filas, false), filas);
  assert.strictEqual(filas.length, 5, 'no muta');
});

test('textos: singular y plural', () => {
  assert.strictEqual(po.poTextoResumen(1), '1 ingrediente heredado de la base oculto');
  assert.strictEqual(po.poTextoResumen(3), '3 ingredientes heredados de la base ocultos');
  assert.strictEqual(po.poTextoControl(2), 'Ocultar heredados (2)');
});

test('html: sin heredadas no hay control; resumen sólo con ocultar', () => {
  assert.strictEqual(po.poHtmlControl(0, true), '');
  assert.match(po.poHtmlControl(2, true), /checked/);
  assert.doesNotMatch(po.poHtmlControl(2, false), /checked/);
  assert.strictEqual(po.poHtmlResumen(2, false, 6), '');
  assert.match(po.poHtmlResumen(2, true, 6), /colspan="6".*2 ingredientes heredados de la base ocultos.*data-oh="mostrar"/);
});

test('poEmparejar: con filas ocultas los importes en vivo caen en la fila correcta', () => {
  const dom = po.poVisibles(filas, true).map(f => f.plu); // el DOM sólo tiene 2, 3, 5
  const par = po.poEmparejar(filas, dom);
  assert.deepStrictEqual(par.map(f => f.importe), [20, 30, 50]); // por posición habría dado 10, 20, 30
  assert.deepStrictEqual(po.poEmparejar(filas, ['9']), [null]);
});

test('ocultar no cambia el costo en vivo (usa todas las filas)', () => {
  const activas = filas.filter(f => f.origen !== 'quitada');
  const v = ed.costoVivo(filas, 100, 0);
  assert.strictEqual(v.costoBatch, activas.reduce((s, f) => s + f.importe, 0));
});

test('poLeer/poGuardar: sessionStorage con try/catch', () => {
  assert.strictEqual(po.poLeer('k'), false); // sin sessionStorage no rompe
  const mem = {};
  globalThis.sessionStorage = { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
  po.poGuardar('k', true);
  assert.strictEqual(po.poLeer('k'), true);
  po.poGuardar('k', false);
  assert.strictEqual(po.poLeer('k'), false);
  globalThis.sessionStorage = { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('bloqueado'); } };
  assert.strictEqual(po.poLeer('k'), false);
  assert.doesNotThrow(() => po.poGuardar('k', true));
  delete globalThis.sessionStorage;
});
