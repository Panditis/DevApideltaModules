'use strict';
// Lógica pura de la navegación de Producción: chips de variedades, secciones, ayuda e insignia de nivel.
const test = require('node:test');
const assert = require('node:assert');
const rec = require('../public/js/precios_prod_recetas.js');

const est = { baseTab: 'b', baseIncompleta: false, variantes: [
  { id: 'v1', nombre: 'Membrillo', codigos: 2, falta: false, motivos: [] },
  { id: 'v2', nombre: 'Batata', codigos: 0, falta: true, motivos: ['Sin códigos'] }] };

test('prrChips: la base va primero como "Receta base" sin contador; las variedades llevan su cantidad de códigos', () => {
  const c = rec.prrChips(est);
  assert.deepStrictEqual(c.map(x => [x.id, x.rotulo, x.base, x.codigos, x.falta]),
    [['b', 'Receta base', true, null, false], ['v1', 'Membrillo', false, 2, false], ['v2', 'Batata', false, 0, true]]);
  assert.deepStrictEqual(c[2].motivos, ['Sin códigos']);
});

test('prrSecciones: variedad = Receta | Códigos (N) | Insumos; base = Receta | Variedades (N) | Insumos y MO', () => {
  assert.deepStrictEqual(rec.prrSecciones(true, 3, 9).map(s => [s.k, s.txt, s.n]), [['receta', 'Receta', null], ['codigos', 'Códigos', 3], ['insumos', 'Insumos', null]]);
  assert.deepStrictEqual(rec.prrSecciones(false, 3, 9).map(s => [s.k, s.txt, s.n]), [['receta', 'Receta', null], ['variedades', 'Variedades', 9], ['insumos', 'Insumos y MO', null]]);
});

test('prrAyudaSub: una línea por sección y nivel; Envasado siempre la de Códigos', () => {
  assert.match(rec.prrAyudaSub('receta', true), /heredado de la base se puede ocultar/);
  assert.match(rec.prrAyudaSub('codigos', true), /Lo que se vende/);
  assert.match(rec.prrAyudaSub('insumos', true), /parten de los de la base/);
  assert.match(rec.prrAyudaSub('variedades', false), /Todas las variedades/);
  assert.match(rec.prrAyudaSub('insumos', false), /Catálogo de insumos y minutos/);
  assert.match(rec.prrAyudaSub('receta', false), /receta base/);
  assert.match(rec.prrAyudaSub('lo-que-sea', true, 'envasado'), /materia prima, envase, tapa y extras/);
  for (const t of Object.values(rec.PRR_AYUDA)) assert.ok(!/variante/i.test(t), t);
});

test('prrNivel: etiqueta de nivel por clase', () => {
  assert.strictEqual(rec.prrNivel('receta', true), 'Variedad');
  assert.strictEqual(rec.prrNivel('receta', false), 'Receta base');
  assert.strictEqual(rec.prrNivel('envasado', true), 'Variedad');
  assert.strictEqual(rec.prrNivel('envasado', false), 'Familia');
});

test('CSS: chips y pestañas usan tokens --prr-* y la altura sale de la densidad', () => {
  const css = rec.CSS_PRR;
  assert.ok(css.includes('.prr-chip') && css.includes('.prr-sec') && css.includes('min-height:var(--prr-chip-h)'));
  assert.ok(!/\.prr \.cfg-tab/.test(css));
});
