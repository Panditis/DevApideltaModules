'use strict';
// UI del modo "recetas independientes" (producto Con receta sin receta base compartida) y regresión del modo compartida.
// Lógica pura: estructura del producto, chips, pestañas, ayudas, body del alta, editor de receta completa.
const test = require('node:test');
const assert = require('node:assert');
Object.assign(globalThis, require('../public/js/precios_comun.js'));
const rec = require('../public/js/precios_prod_recetas.js');
const ed = require('../public/js/precios_prod_receta_editor.js');
const ui = require('../public/js/precios_produccion.js');

const MP = [{ plu: '100', cantidad: 4, unidad: 'kg' }];
const INDEP = { definicion: { modoRecetas: 'independiente', recetas: {
  g1: { nombre: 'Granola miel', rendimientoKg: 10, materiasPrimas: MP }, g2: { nombre: 'Granola cacao', rendimientoKg: 8, materiasPrimas: MP } },
  presentaciones: { 'n-1': { recetaId: 'g1' } } }, recetas: { g1: { costoKg: 1 }, g2: { costoKg: 2, faltantes: ['100'] } }, presentaciones: {} };
const COMP = { definicion: { recetas: { b: { nombre: 'Pepas', rendimientoKg: 10, materiasPrimas: MP }, v: { nombre: 'Membrillo', varianteDe: 'b' } }, presentaciones: {} }, recetas: {} };

test('estructuraProducto independiente: sin base, toda receta es variedad, abre en la primera', () => {
  const e = rec.estructuraProducto(INDEP, {});
  assert.strictEqual(e.modo, 'independiente');
  assert.strictEqual(e.baseId, null);
  assert.strictEqual(e.baseTab, rec.TAB_INSUMOS_PRODUCTO);
  assert.strictEqual(e.tabInicial, 'g1');
  assert.deepStrictEqual(e.variantes.map(v => [v.id, v.nombre, v.codigos]), [['g1', 'Granola miel', 1], ['g2', 'Granola cacao', 0]]);
  assert.strictEqual(e.variantes[1].recetaIncompleta, true);
  assert.strictEqual(e.puedeNuevaVariedad, true);
});
test('estructuraProducto independiente vacío: abre en Insumos del producto y deja crear variedades', () => {
  const e = rec.estructuraProducto({ definicion: { modoRecetas: 'independiente', recetas: {} } }, {});
  assert.strictEqual(e.tabInicial, e.baseTab);
  assert.strictEqual(e.puedeNuevaVariedad, true);
  assert.deepStrictEqual(e.variantes, []);
});
test('estructuraProducto independiente suma los borradores sin guardar', () => {
  const e = rec.estructuraProducto(INDEP, { g3: 'Granola nueva' });
  assert.deepStrictEqual(e.variantes.map(v => v.id), ['g1', 'g2', 'g3']);
  assert.strictEqual(e.variantes[2].borrador, true);
  assert.strictEqual(e.variantes[2].nombre, 'Granola nueva');
});
test('estructuraProducto compartida (regresión): base = receta sin varianteDe; los borradores no cuentan', () => {
  const e = rec.estructuraProducto(COMP, { x: 'ignorada' });
  assert.strictEqual(e.modo, 'compartida');
  assert.strictEqual(e.baseId, 'b');
  assert.strictEqual(e.baseTab, 'b');
  assert.strictEqual(e.tabInicial, 'b');
  assert.deepStrictEqual(e.variantes.map(v => v.id), ['v']);
  assert.strictEqual(rec.estructuraProducto({ definicion: { recetas: {} } }, {}).puedeNuevaVariedad, false);
});

test('prrChips independiente: variedades y al final "Insumos del producto"; nunca "Receta base"', () => {
  const c = rec.prrChips(rec.estructuraProducto(INDEP, {}));
  assert.deepStrictEqual(c.map(x => x.rotulo), ['Granola miel', 'Granola cacao', 'Insumos del producto']);
  assert.strictEqual(c[2].id, rec.TAB_INSUMOS_PRODUCTO);
  assert.ok(!c.some(x => x.rotulo === 'Receta base'));
});
test('prrChips compartida (regresión): la base primero como "Receta base"', () => {
  assert.deepStrictEqual(rec.prrChips(rec.estructuraProducto(COMP, {})).map(x => x.rotulo), ['Receta base', 'Membrillo']);
});

test('subsDe / subValida / prrSecciones por modo', () => {
  assert.deepStrictEqual(rec.subsDe(true, 'independiente'), ['receta', 'codigos', 'insumos']);
  assert.deepStrictEqual(rec.subsDe(false, 'independiente'), ['insumos']);
  assert.deepStrictEqual(rec.subsDe(false), ['receta', 'variedades', 'insumos']);
  assert.strictEqual(rec.subValida('variedades', false, 'independiente'), 'insumos');
  assert.strictEqual(rec.subValida('variedades', true, 'independiente'), 'receta');
  assert.strictEqual(rec.subValida('variedades', false), 'variedades');
  assert.deepStrictEqual(rec.prrSecciones(true, 2, 3, 'independiente').map(s => s.k), ['receta', 'codigos', 'insumos']);
  assert.deepStrictEqual(rec.prrSecciones(false, 0, 3, 'independiente').map(s => s.k), ['insumos']);
  assert.ok(!rec.prrSecciones(false, 0, 3, 'independiente').some(s => s.k === 'variedades'));
  assert.deepStrictEqual(rec.prrSecciones(false, 0, 3).map(s => s.k), ['receta', 'variedades', 'insumos']);
});

test('textos por modo: ayudas e insignia', () => {
  assert.strictEqual(rec.prrAyudaSub('receta', true, 'receta', 'independiente'), 'Receta completa de esta variedad: ingredientes, rinde y merma.');
  assert.strictEqual(rec.prrAyudaSub('insumos', false, 'receta', 'independiente'), 'Catálogo de insumos y minutos de mano de obra que comparten todas las variedades.');
  assert.match(rec.prrAyudaSub('insumos', true, 'receta', 'independiente'), /catálogo del producto/);
  assert.strictEqual(rec.prrAyudaSub('receta', true), rec.PRR_AYUDA.receta); // compartida igual que antes
  assert.strictEqual(rec.prrAyudaSub('receta', false), rec.PRR_AYUDA.recetaBase);
  assert.strictEqual(rec.prrNivel('receta', true, 'independiente'), 'Variedad');
  assert.notStrictEqual(rec.prrNivel('receta', false, 'independiente'), 'Receta base');
  assert.strictEqual(rec.prrNivel('receta', false), 'Receta base');
});

test('alta de producto: selector de modo (default compartida) y body del POST', () => {
  const campos = ui.camposAltaProducto();
  const modo = campos.find(c => c.name === 'modoRecetas');
  assert.strictEqual(modo.value, 'compartida');
  assert.deepStrictEqual(modo.options.map(o => o[0]), ['compartida', 'independiente']);
  assert.match(modo.options[0][1], /receta base compartida/);
  assert.match(modo.options[1][1], /independientes/);
  assert.ok(modo.ayuda);
  assert.deepStrictEqual(ui.bodyAltaProducto({ nombre: 'Granola', modoRecetas: 'independiente' }), { nombre: 'Granola', modoRecetas: 'independiente' });
  assert.deepStrictEqual(ui.bodyAltaProducto({ nombre: 'Pepas', modoRecetas: 'compartida' }), { nombre: 'Pepas' });
  assert.deepStrictEqual(ui.bodyAltaProducto({ nombre: 'Pepas' }), { nombre: 'Pepas' });
});

test('editor de receta completa (independiente): body sin herencia y validación propia', () => {
  const e = { esVar: false, indep: true, nombre: ' Granola miel ', rend: '10', merma: '', items: [{ plu: '100', cant: '4', unidad: 'kg' }], sob: {}, quita: [] };
  const body = ed.bodyReceta2(e, null, [], 'sello');
  assert.deepStrictEqual(body, { nombre: 'Granola miel', rendimientoKg: 10, actualizado: 'sello', materiasPrimas: [{ plu: '100', cantidad: 4, unidad: 'kg' }] });
  for (const k of ['varianteDe', 'extras', 'sobrescribe', 'quita']) assert.ok(!(k in body), k);
  assert.strictEqual(ed.errorReceta(e), '');
  assert.match(ed.errorReceta({ ...e, items: [] }), /^La receta necesita al menos un ingrediente/);
  assert.match(ed.errorReceta({ ...e, rend: '' }), /rinde/);
  assert.match(ed.errorReceta({ ...e, nombre: '' }), /nombre/);
  assert.match(ed.errorReceta({ ...e, indep: false, items: [] }), /receta base necesita/); // compartida: mensaje de siempre
});
test('prrTextoBorrar: independiente descarta el borrador y elimina lo guardado; compartida como antes', () => {
  assert.strictEqual(ed.prrTextoBorrar({ indep: true, nueva: true }), 'Descartar variedad nueva');
  assert.strictEqual(ed.prrTextoBorrar({ indep: true, nueva: false }), 'Eliminar variedad');
  assert.strictEqual(ed.prrTextoBorrar({ esVar: false, nueva: false }), 'Eliminar receta base');
  assert.strictEqual(ed.prrTextoBorrar({ esVar: true, nueva: false }), 'Eliminar variedad');
  assert.strictEqual(ed.prrTextoBorrar({ esVar: false, nueva: true }), '');
});

test('Detalle completo (UI vieja) en independiente: pasos libres y variedades elegibles', () => {
  assert.strictEqual(ui.esModoIndependiente(INDEP), true);
  assert.strictEqual(ui.esModoIndependiente(COMP), false);
  const hab = ui.pasosHabilitados(INDEP);
  assert.deepStrictEqual([hab[1].ok, hab[2].ok, hab[3].ok], [true, true, true]);
  assert.strictEqual(ui.pasosHabilitados({ definicion: { modoRecetas: 'independiente' }, recetas: {} })[3].ok, false);
  assert.strictEqual(ui.pasosHabilitados({ definicion: {}, recetas: { b: {} } })[3].ok, false); // compartida: sin variedad no hay presentaciones
  assert.strictEqual(ui.progresoProducto(INDEP).find(p => p.clave === 'variedades').estado, 'ok');
  assert.deepStrictEqual(ui.opcionesVariedad(INDEP.definicion.recetas, true).map(o => o[0]), ['g1', 'g2']);
  assert.deepStrictEqual(ui.opcionesVariedad(COMP.definicion.recetas).map(o => o[0]), ['v']);
});
