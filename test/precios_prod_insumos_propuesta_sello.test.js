'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { piSelloParaVariedad } = require('../public/js/precios_prod_insumos_propuesta.js');

test('Con receta encadena el sello de la respuesta anterior; Envasado usa el del árbol releído', () => {
  assert.strictEqual(piSelloParaVariedad('receta', 'encadenado', 'arbol'), 'encadenado');
  assert.strictEqual(piSelloParaVariedad('envasado', 'base-viejo', 'arbol-fresco'), 'arbol-fresco');
});
