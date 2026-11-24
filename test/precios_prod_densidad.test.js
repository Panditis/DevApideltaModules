'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { PRR_DENSIDAD, prrDensidadVars, prrDensidadCss, prrDensidadValida } = require('../public/js/precios_prod_recetas.js');

const px = v => parseFloat(v);

test('la densidad por defecto es cómoda y valores raros caen a ella', () => {
  assert.strictEqual(prrDensidadValida(undefined), 'comoda');
  assert.strictEqual(prrDensidadValida('xx'), 'comoda');
  assert.strictEqual(prrDensidadValida('compacta'), 'compacta');
});

test('cómoda cumple los mínimos de aire y es más grande que compacta', () => {
  const c = PRR_DENSIDAD.comoda, k = PRR_DENSIDAD.compacta;
  assert.ok(px(c['fila-alto']) >= 48 && px(c['cab-alto']) >= 40 && px(c['g1-alto']) >= 32);
  assert.ok(px(c['in-h']) >= 36 && px(c['btn-h']) >= 32 && px(c['chip-h']) >= 32 && px(c['nodo-alto']) >= 36);
  for (const t of ['fila-alto', 'pad-x', 'pad-y', 'in-h', 'btn-h', 'fs']) assert.ok(px(c[t]) > px(k[t]), t);
  assert.deepStrictEqual(Object.keys(c), Object.keys(k));
});

test('el CSS define ambas densidades y no lleva hex', () => {
  const css = prrDensidadCss();
  assert.ok(css.includes('.prr{--prr-fila-alto:48px') && css.includes('.prr[data-dens="compacta"]{--prr-fila-alto:36px'));
  assert.ok(!/#[0-9a-f]{3,6}/i.test(prrDensidadVars('comoda')));
});
