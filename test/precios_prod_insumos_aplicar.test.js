'use strict';
// Diálogo "Aplicar a los códigos que lo usan" (funciones puras). Script de browser sin DOM: sólo exporta.
const test = require('node:test');
const assert = require('node:assert');
const p = require('../public/js/precios_prod_insumos_aplicar.js');

test('body de simulación: recetaId solo en variedad/receta; plu y campos solo en insumo', () => {
  assert.deepStrictEqual(
    p.piaBodySimulacion({ clase: 'receta', que: 'insumo', plu: 6334, alcance: 'variedad', recetaId: 'miel', campos: ['cantidad'] }),
    { que: 'insumo', alcance: 'variedad', confirmar: false, plu: '6334', campos: ['cantidad'], recetaId: 'miel' });
  assert.deepStrictEqual(
    p.piaBodySimulacion({ clase: 'envasado', que: 'insumo', plu: '1', alcance: 'variedad', recetaId: 'x', campos: [] }),
    { que: 'insumo', alcance: 'variedad', confirmar: false, plu: '1' });
  assert.deepStrictEqual(
    p.piaBodySimulacion({ clase: 'receta', que: 'minutos', plu: '9', alcance: 'producto', recetaId: 'x', campos: ['rol'] }),
    { que: 'minutos', alcance: 'producto', confirmar: false });
});

test('body de confirmación: copia la simulación con confirmar:true y los sellos', () => {
  const sim = { que: 'minutos', alcance: 'producto', confirmar: false };
  const b = p.piaBodyConfirmacion(sim, { a: 's1' });
  assert.deepStrictEqual(b, { que: 'minutos', alcance: 'producto', confirmar: true, actualizados: { a: 's1' } });
  assert.strictEqual(sim.confirmar, false);
});

test('productos a sellar: únicos y en orden; sello de la respuesta del GET', () => {
  assert.deepStrictEqual(p.piaProductosASellar([{ productoId: 'a' }, { productoId: 'b' }, { productoId: 'a' }]), ['a', 'b']);
  assert.deepStrictEqual(p.piaProductosASellar(null), []);
  assert.strictEqual(p.piaSelloDeRespuesta({ ok: true, datos: { actualizado: 'S' } }), 'S');
  assert.strictEqual(p.piaSelloDeRespuesta({ ok: false, datos: { error: 'x' } }), null);
  assert.strictEqual(p.piaSelloDeRespuesta({ ok: true, datos: {} }), null);
});

test('resumen: texto solo de lo que cambia y Δ% del costo', () => {
  assert.strictEqual(p.piaTextoCambio({ cantidad: 1, rol: 'envase', minutos: 3 }, { cantidad: 2, rol: 'envase', minutos: 3 }), 'cantidad 1 → 2');
  assert.strictEqual(p.piaTextoCambio({ minutos: 2 }, { minutos: 4 }), 'min 2 → 4');
  assert.strictEqual(p.piaTextoCambio({ rol: null }, { rol: 'tapa' }), 'rol — → tapa');
  assert.strictEqual(p.piaTextoCambio({ cantidad: 1 }, { cantidad: 1 }), 'sin cambios en el dato');
  assert.strictEqual(p.piaDeltaPct(100, 110), 10);
  assert.strictEqual(p.piaDeltaPct(0, 5), null);
  assert.strictEqual(p.piaDeltaPct(null, 5), null);
  const r = p.piaResumenCambios([{ productoId: 'p', recetaId: 'miel', plu: '101', antes: { cantidad: 1 }, despues: { cantidad: 2 }, costoAntes: 200, costoDespues: 150 }]);
  assert.strictEqual(r.codigos, 1);
  assert.strictEqual(r.filas[0].deltaPct, -25);
  assert.strictEqual(r.filas[0].recetaId, 'miel');
});

test('omitidos: nombre de variedad (o producto) y motivo legible', () => {
  assert.strictEqual(p.piaTextoOmitido({ id: 'p', recetaId: 'Con miel', motivo: 'sobrescribe este insumo' }), 'Con miel: sobrescribe este insumo (tiene su propio valor)');
  assert.strictEqual(p.piaTextoOmitido({ id: 'p-env', recetaId: null, motivo: 'sin minutos definidos' }), 'p-env: sin minutos definidos');
  assert.strictEqual(p.piaTextoOmitido({ id: 'p', motivo: 'motivo nuevo' }), 'p: motivo nuevo');
});

test('interpretar: simulación, confirmación, 409, 503/red, error de entrada y respuesta rara', () => {
  const sim = p.piaInterpretar({ status: 200, ok: true, datos: { simulacion: true, codigos: 1, cambios: [{ productoId: 'a' }], omitidos: [] } });
  assert.strictEqual(sim.t, 'simulacion'); assert.strictEqual(sim.codigos, 1);
  assert.strictEqual(p.piaInterpretar({ status: 200, ok: true, datos: { simulacion: true, cambios: [] } }).codigos, 0);
  const ok = p.piaInterpretar({ status: 200, ok: true, datos: { simulacion: false, codigos: 3, guardados: [{ productoId: 'a', actualizado: 'n' }] } });
  assert.deepStrictEqual([ok.t, ok.codigos, ok.guardados.length], ['confirmado', 3, 1]);
  const c = p.piaInterpretar({ status: 409, ok: false, datos: { error: 'x', productoId: 'granola' } });
  assert.strictEqual(c.t, 'conflicto'); assert.strictEqual(c.msg, 'Otro usuario cambió granola: recargá y volvé a simular');
  assert.strictEqual(p.piaInterpretar({ status: 503, ok: false, datos: { error: 'No se pudo verificar en SIGA, reintentá' } }).t, 'reintentar');
  assert.strictEqual(p.piaInterpretar({ status: 0, ok: false, datos: { error: 'sin red' } }).t, 'reintentar');
  assert.deepStrictEqual(p.piaInterpretar({ status: 200, ok: false, datos: { error: 'plu inválido' } }), { t: 'error', msg: 'plu inválido' });
  assert.strictEqual(p.piaInterpretar({ status: 500, ok: false, datos: {} }).msg, 'Error del servidor (500)');
  assert.strictEqual(p.piaInterpretar({ status: 200, ok: true, datos: {} }).t, 'error');
});

test('la confirmación usa los sellos de la simulación, no unos nuevos, y solo de los productos con cambios', () => {
  const cambios = [{ productoId: 'a' }, { productoId: 'b' }, { productoId: 'a' }];
  const deLaSimulacion = { a: 's-viejo-a', b: 's-viejo-b', c: 's-viejo-c' };
  const body = p.piaBodyConfirmacion({ que: 'minutos', alcance: 'todos', confirmar: false }, p.piaSellosParaConfirmar(cambios, deLaSimulacion));
  assert.deepStrictEqual(body.actualizados, { a: 's-viejo-a', b: 's-viejo-b' });
  assert.strictEqual(body.confirmar, true);
});
test('piaProductosSinSello detecta productos que la simulación vio sin sello previo', () => {
  assert.deepStrictEqual(p.piaProductosSinSello([{ productoId: 'a' }, { productoId: 'b' }], { a: 's' }), ['b']);
  assert.deepStrictEqual(p.piaProductosSinSello([{ productoId: 'a' }], { a: 's' }), []);
  assert.deepStrictEqual(p.piaProductosSinSello([{ productoId: 'a' }], null), ['a']);
});
