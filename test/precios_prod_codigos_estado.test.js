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

// ── Qué falta, resumen por estado y salto ──
test('faltantes: PLU sin costo junto, claves fijas con texto, nombres sólo en el tooltip', () => {
  const d = { presentaciones: { 101: { faltantes: ['493', '9607', 'granelPlu'], componentes: [{ plu: 493, nombre: 'Envase Alba' }] }, 102: { faltantes: [] } } };
  const f = e.prceFaltantes('101', d);
  assert.strictEqual(f.corto, 'Falta materia prima · Falta costo: 493, 9607');
  assert.strictEqual(f.completo, 'Falta materia prima · Falta costo: Envase Alba (493), 9607');
  assert.strictEqual(f.n, 3);
  assert.deepStrictEqual(e.prceFaltantes('102', d), { corto: '', completo: '', n: 0 });
  assert.strictEqual(e.prceFaltantes('999', d).n, 0);
  assert.strictEqual(e.prceFaltantes('101', null).n, 0);
});
test('resumen: conteos, primer índice y errores por fila; editadas sin guardar no cuentan como estado', () => {
  const d = { presentaciones: { 1: { estado: 'ok', faltantes: [] }, 2: { estado: 'cambio', faltantes: [] }, 3: { faltantes: ['granelPlu'] } } };
  const filas = [{ plu: '1', err: {} }, { plu: '2', err: {} }, { plu: '3', err: { kg: 'x' } }, { plu: '4', err: {}, editada: true }, { plu: 'n-5', sinSiga: true, err: {} }, { plu: '6', err: {} }];
  const r = e.prceResumen(filas, d);
  assert.deepStrictEqual([r.total, r.sinValidar, r.faltantes, r.error, r.sinSiga], [6, 2, 1, 1, 1]);
  assert.deepStrictEqual(r.primero, { sinValidar: 1, faltantes: 2, error: 2, sinSiga: 4 });
  assert.deepStrictEqual(e.prceResumen([], d).primero, {});
});
test('resumen: textos con singular/plural y error con salto', () => {
  const txt = r => e.prceTextoResumen(r).map(p => p.txt).join(' · ');
  assert.strictEqual(txt({ total: 3, sinValidar: 1, faltantes: 2, error: 0, sinSiga: 0 }), '3 códigos · 1 sin validar · 2 con faltantes · 0 con error');
  assert.strictEqual(txt({ total: 1, sinValidar: 0, faltantes: 0, error: 1, sinSiga: 0 }), '1 código · 0 sin validar · 0 con faltantes · 1 código con error');
  assert.ok(txt({ total: 4, sinValidar: 0, faltantes: 0, error: 2, sinSiga: 1 }).endsWith('2 códigos con error · 1 sin SIGA'));
});
