'use strict';
// Helpers puros del editor de Envasado (rediseño Producción F2). Scripts de browser: sin `document` sólo exportan.
const test = require('node:test');
const assert = require('node:assert');
globalThis.API_PROD = '/api/precios/produccion';
globalThis.prrTxt = n => (n == null ? '' : String(n).replace('.', ','));
globalThis.prrNum = v => { const t = String(v ?? '').trim().replace(',', '.'); return t === '' ? null : Number(t); };
const env = require('../public/js/precios_prod_envasado.js');
const arbol = require('../public/js/precios_prod_env_arbol.js');
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const FAMILIAS = [
  { familia: 'Dulces', variedades: [{ id: 'p-dl', nombre: 'Leche', plus: 2 }] },
  { familia: 'Miel', variedades: [{ id: 'p-pr', nombre: 'Pradera', plus: 3 }, { id: 'p-mo', nombre: 'Monte', plus: 0 }] },
  { familia: '', variedades: [{ id: 'p-x', nombre: 'Suelta', plus: 1 }] },
];

test('árbol: advertencia por variedad sin códigos y por familia con alguna', () => {
  assert.strictEqual(env.preMotivoVariedad(FAMILIAS[1].variedades[0]), '');
  assert.match(env.preMotivoVariedad(FAMILIAS[1].variedades[1]), /Sin códigos/);
  assert.strictEqual(env.preMotivoFamilia(FAMILIAS[0]), '');
  assert.strictEqual(env.preMotivoFamilia(FAMILIAS[1]), '1 variedad sin códigos');
});

test('árbol: buscador por familia (muestra todas) o variedad, sin tildes ni mayúsculas', () => {
  assert.strictEqual(env.preFiltrarArbol(FAMILIAS, '', norm), FAMILIAS);
  assert.deepStrictEqual(env.preFiltrarArbol(FAMILIAS, 'MIEL', norm).map(f => [f.familia, f.variedades.length]), [['Miel', 2]]);
  assert.deepStrictEqual(env.preFiltrarArbol(FAMILIAS, 'mont', norm).map(f => f.variedades.map(v => v.id)), [['p-mo']]);
  assert.deepStrictEqual(env.preFiltrarArbol(FAMILIAS, 'sin familia', norm).map(f => f.familia), ['']);
  assert.deepStrictEqual(env.preFiltrarArbol(FAMILIAS, 'nada', norm), []);
});

test('árbol: totales y búsqueda de familia/variedad', () => {
  assert.deepStrictEqual(env.preTotales(FAMILIAS[1]), { variedades: 2, plus: 3 });
  assert.strictEqual(env.preFamiliaDe(FAMILIAS, ' MIEL ').familia, 'Miel');
  assert.strictEqual(env.preVariedadDe(FAMILIAS, 'p-mo').familia.familia, 'Miel');
  assert.strictEqual(env.preVariedadDe(FAMILIAS, 'nope'), null);
});

test('baja: el texto dice cuántas variedades y PLUs se pierden', () => {
  const t = env.preTextoBorrado('familia', 'Miel', { variedades: 2, plus: 3 });
  assert.match(t, /2 variedades/);
  assert.match(t, /3 códigos/);
  assert.match(env.preTextoBorrado('familia', 'X', { variedades: 1, plus: 1 }), /1 variedad y 1 código/);
  assert.match(env.preTextoBorrado('variedad', 'Pradera', { plus: 0 }), /0 códigos/);
});

test('URL de familia: la vacía viaja como "~"; el resto, codificada', () => {
  assert.strictEqual(arbol.preUrlFamilia(''), '/api/precios/produccion/envasado/familias/~');
  assert.strictEqual(arbol.preUrlFamilia('Dulces de leche'), '/api/precios/produccion/envasado/familias/Dulces%20de%20leche');
});

test('menú del nodo: familia sin costo por kg; variedad con renombrar y eliminar', () => {
  assert.deepStrictEqual(arbol.preItemsMenu('fam').map(i => i[0]), ['nueva', 'renombrar', 'borrar']);
  assert.deepStrictEqual(arbol.preItemsMenu('var').map(i => i[0]), ['renVar', 'borrarVar']);
});

test('punto ●: variedad sin códigos; códigos sin materia prima, sin SIGA o con costo incompleto', () => {
  assert.deepStrictEqual(env.preMotivosVariedad({ plus: 0 }), ['Sin códigos']);
  assert.deepStrictEqual(env.preMotivosVariedad({ plus: 2 }), []);
  const det = { definicion: { presentaciones: { 9001: { granelPlu: '7067' }, 9002: {}, 9003: { granelPlu: '7067' }, 'n-1': {} } }, presentaciones: { 9003: { faltantes: ['6334'] } } };
  assert.deepStrictEqual(env.preMotivosVariedad({ plus: 4 }, det), ['1 código sin SIGA', '1 código sin materia prima', '1 código con costo incompleto']);
  assert.deepStrictEqual(env.preMotivosCodigos({ definicion: { presentaciones: {} } }), ['Sin códigos']);
});

