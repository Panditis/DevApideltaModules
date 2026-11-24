'use strict';
const test = require('node:test');
const assert = require('node:assert');
const V = require('../public/js/precios_listado_variedades.js');
const { filtrarFilas, ordenarListado } = require('../public/js/precios_listados.js');

const F = (plu, nombre, extra = {}) => ({ plu, nombre, productoId: 'p1', productoNombre: 'Granola', recetaId: 'base', variedad: 'Clásica', variedadDe: null, sugeridos: {}, ...extra });
const FILAS = [
  F('1', 'Granola 1kg'), F('2', 'Granola pasas 1kg', { recetaId: 'pasas', variedad: 'Con pasas', variedadDe: 'Clásica' }),
  F('3', 'Suelta', { variedad: null, recetaId: null }), F('4', 'Granola 5kg'),
];

test('agruparPorVariedad conserva el orden recibido y deja "Sin variedad" al final', () => {
  const g = V.agruparPorVariedad([FILAS[2], ...FILAS.filter((_, i) => i !== 2)]);
  assert.deepStrictEqual(g.map(x => x.titulo), ['Granola › Clásica', 'Granola › Con pasas', 'Sin variedad']);
  assert.deepStrictEqual(g[0].filas.map(f => f.plu), ['1', '4']);
  assert.strictEqual(g[1].variedadDe, 'Clásica');
  assert.strictEqual(g[2].sinVariedad, true);
});

test('Envasado usa Familia › Variedad', () => {
  const g = V.agruparPorVariedad([{ plu: '9', nombre: 'x', productoId: 'v1', familia: 'Frutos secos', variedad: 'Nuez' }], 'envasado');
  assert.strictEqual(g[0].titulo, 'Frutos secos › Nuez');
});

test('la clave distingue variedades de productos distintos con el mismo nombre', () => {
  assert.notStrictEqual(V.claveVariedadFila(F('1', 'a', { productoId: 'p1' })), V.claveVariedadFila(F('1', 'a', { productoId: 'p2' })));
});

test('sin producto en la fila, el título es sólo la variedad; sin variedad, texto vacío', () => {
  assert.strictEqual(V.textoVariedadFila({ variedad: 'Nuez' }, 'receta'), 'Nuez');
  assert.strictEqual(V.textoVariedadFila({ variedad: null }, 'receta'), '');
});

test('modoAgrupadoVar: sólo con toggle, variedades presentes y orden por nombre/variedad', () => {
  assert.strictEqual(V.modoAgrupadoVar(FILAS, { clave: 'nombre', dir: 'asc' }, true), true);
  assert.strictEqual(V.modoAgrupadoVar(FILAS, { clave: 'variedad', dir: 'desc' }, true), true);
  assert.strictEqual(V.modoAgrupadoVar(FILAS, { clave: 'costoSistema', dir: 'asc' }, true), false);
  assert.strictEqual(V.modoAgrupadoVar(FILAS, { clave: 'nombre' }, false), false);
  assert.strictEqual(V.modoAgrupadoVar([{ plu: '1', nombre: 'x' }], { clave: 'nombre' }, true), false); // server viejo: plano
});

test('textoCodigosVar pluraliza', () => {
  assert.strictEqual(V.textoCodigosVar(1), '1 código');
  assert.strictEqual(V.textoCodigosVar(3), '3 códigos');
});

test('filtrarFilas matchea producto y variedad (sin acentos)', () => {
  const filas = [F('1', 'Bolsa 1kg', { productoNombre: 'Pepas', variedad: 'Membrillo' }), F('2', 'Bolsa 2kg', { productoNombre: 'Granola', variedad: 'Clásica' })];
  assert.deepStrictEqual(filtrarFilas(filas, { texto: 'membri' }).map(f => f.plu), ['1']);
  assert.deepStrictEqual(filtrarFilas(filas, { texto: 'clasica' }).map(f => f.plu), ['2']);
  assert.deepStrictEqual(filtrarFilas(filas, { texto: 'pepas' }).map(f => f.plu), ['1']);
});

test('ordenar por Variedad: producto › variedad, sin variedad al final', () => {
  const r = ordenarListado(FILAS, { clave: 'variedad', dir: 'asc' }).map(f => f.plu);
  assert.strictEqual(r[r.length - 1], '3');
  assert.strictEqual(r[0] === '1' || r[0] === '4', true);
});
