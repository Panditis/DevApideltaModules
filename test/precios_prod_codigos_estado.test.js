'use strict';
// Estado y Validar de la pestaña Códigos (funciones puras, portado de los tests de la vista global). Script de browser sin DOM: sólo exporta.
const test = require('node:test');
const assert = require('node:assert');
const e = require('../public/js/precios_prod_codigos_estado.js');

const C = (o) => ({ plu: '101', sinSiga: false, validado: false, ...o });
const det = pres => ({ presentaciones: { 101: pres } });

test('estado: Sin SIGA, snapshot si el costeo no llegó, y severidad faltantes > cambio > sin-validar > ok', () => {
  assert.strictEqual(e.prceEstado(C({ plu: 'n-x', sinSiga: true }), null).t, 'sin-siga');
  assert.deepStrictEqual(e.prceEstado(C({ validado: true }), null), { t: 'ok', m: 'Validado' });
  assert.strictEqual(e.prceEstado(C({}), null).t, 'sin-validar');
  assert.strictEqual(e.prceEstado(C({}), det({ estado: 'cambio', faltantes: [] })).t, 'cambio');
  assert.strictEqual(e.prceEstado(C({}), det({ estado: 'ok', faltantes: [] })).t, 'ok');
  assert.strictEqual(e.prceEstado(C({}), det({ estado: 'ok', faltantes: ['mermaPct'] })).t, 'faltantes'); // faltantes gana
  assert.strictEqual(e.prceEstado(C({}), det({ estado: 'sin-validar', faltantes: [] })).t, 'sin-validar');
  assert.strictEqual(e.prceEstado(C({ plu: '999' }), det({ estado: 'ok' })).t, 'sin-validar'); // no hay costeo de ese código: snapshot
});

test('validar todos: sólo sin validar o con cambios (no faltantes ni Sin SIGA)', () => {
  const d = { presentaciones: { 101: { estado: 'ok', faltantes: [] }, 102: { estado: 'cambio', faltantes: [] }, 103: { estado: 'cambio', faltantes: ['x'] } } };
  const cods = [C({}), C({ plu: '102' }), C({ plu: '103' }), C({ plu: '201' }), C({ plu: 'n-v', sinSiga: true })];
  assert.deepStrictEqual(e.prceParaValidar(cods, d).map(c => c.plu), ['102', '201']); // 201 sin costeo cargado → snapshot sin validar
  assert.strictEqual(e.prceValidable({ t: 'faltantes' }), false);
  assert.deepStrictEqual(e.prceParaValidar(null, d), []);
});

test('pedidos de validar: por código, por receta y todo', () => {
  assert.deepStrictEqual(e.prcePedidoCodigo(101), { tipo: 'presentacion', id: '101' });
  assert.deepStrictEqual(e.prcePedidoTodos('membrillo'), { tipo: 'receta', id: 'membrillo' });
  assert.deepStrictEqual(e.prcePedidoTodos(null), { tipo: 'todo' });
});

test('respuesta de validar: red, SIGA, conflicto, error y éxito con omitidos', () => {
  const r = (status, datos, ok = status === 200 && !datos.error) => ({ status, ok, datos });
  assert.strictEqual(e.prceInterpretar(r(0, { error: 'sin red' }, false)).tipo, 'red');
  assert.strictEqual(e.prceInterpretar(r(503, { error: 'SIGA no responde' }, false)).tipo, 'siga');
  assert.strictEqual(e.prceInterpretar(r(409, {}, false)).tipo, 'conflicto');
  assert.strictEqual(e.prceInterpretar(r(200, { error: 'tipo: inválido' }, false)).tipo, 'error');
  const om = [{ tipo: 'presentacion', id: '101', faltantes: ['mermaPct'] }];
  const ok = e.prceInterpretar(r(200, { omitidos: om }));
  assert.deepStrictEqual([ok.tipo, ok.omitidos], ['ok', om]);
  assert.deepStrictEqual(e.prceInterpretar(r(200, {})).omitidos, []);
  assert.match(e.prceTextoOmitidos(om, o => `Pepas ${o.id}`, () => 'merma'), /Pepas 101 \(merma\)/);
  assert.strictEqual(e.prceTextoOmitidos([]), '');
});
