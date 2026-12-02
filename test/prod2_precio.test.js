'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { precioDeVenta, margenParaPrecio, precioConLocales, margenProduccionParaPrecio, descuentoParaPrecio, conIvaDe, costoDeVenta, factorUnidad } = require('../lib/prod2_precio');
const { estadoDe, snapshotValidado } = require('../lib/prod2_revision');

const IVA = { ivaPct: 21, conIva: true };
const SIN = { ivaPct: 21, conIva: false };

test('precioDeVenta: números fijos con y sin IVA', () => {
  assert.strictEqual(precioDeVenta(100, 50, IVA), 181.5);
  assert.strictEqual(precioDeVenta(100, 50, SIN), 150);
  assert.strictEqual(precioDeVenta(100, 0, SIN), 100);
  assert.strictEqual(precioDeVenta(null, 50, IVA), null);
  assert.strictEqual(precioDeVenta(100, null, IVA), null);
  assert.strictEqual(precioDeVenta(100, -100, IVA), null);
});

test('margenParaPrecio: números fijos e inválidos', () => {
  assert.ok(Math.abs(margenParaPrecio(181.5, 100, IVA) - 50) < 1e-9);
  assert.ok(Math.abs(margenParaPrecio(150, 100, SIN) - 50) < 1e-9);
  assert.strictEqual(margenParaPrecio(0, 100, SIN), null); // −100 no es válido
  assert.strictEqual(margenParaPrecio(150, 0, SIN), null);
  assert.strictEqual(margenParaPrecio(null, 100, SIN), null);
});

test('round-trip: margenParaPrecio ∘ precioDeVenta ≈ identidad', () => {
  for (const m of [-50, 0, 12.345, 37, 250]) {
    for (const op of [IVA, SIN]) assert.ok(Math.abs(margenParaPrecio(precioDeVenta(73.21, m, op), 73.21, op) - m) < 1e-9);
  }
});

test('convención IVA: minorista y mayorista exclusivo con IVA, variantes sin IVA', () => {
  assert.strictEqual(conIvaDe({ tipo: 'minorista' }), true);
  assert.strictEqual(conIvaDe({ tipo: 'mayorista' }), true);
  assert.strictEqual(conIvaDe({ tipo: 'mayorista', variante: { tipo: 'bulto' } }), false);
});

const comp = (plu, costo, fuente = 'reventa', porActualizar = false) => ({ plu, costo, fuente, porActualizar });

test('estadoDe: sin-margen, sin validar, ok, tolerancia, falta costo, fuente, por actualizar', () => {
  const base = { costo: 100, margenPct: 20, componentes: [comp('1', 10), comp('2', 50)], tolerancia: 3, precio: 120 };
  assert.strictEqual(estadoDe({ ...base, margenPct: null, validado: null }).estado, 'sin-margen');
  assert.deepStrictEqual(estadoDe({ ...base, validado: null }).motivos.map(m => m.tipo), ['sin-validar']);
  const validado = snapshotValidado({ costo: 100, componentes: base.componentes, precio: 120, fecha: 'f' });
  assert.deepStrictEqual(validado, { fecha: 'f', costo: 100, precio: 120, costosPorPlu: { 1: 10, 2: 50 }, fuentesPorPlu: { 1: 'reventa', 2: 'reventa' } });
  assert.strictEqual(estadoDe({ ...base, validado }).estado, 'ok');
  // 10 → 10.29 (2,9 %) dentro de la tolerancia; 10.31 afuera
  assert.strictEqual(estadoDe({ ...base, validado, componentes: [comp('1', 10.29), comp('2', 50)] }).estado, 'ok');
  const fuera = estadoDe({ ...base, validado, componentes: [comp('1', 10.31), comp('2', 50)] });
  assert.strictEqual(fuera.estado, 'a-revisar');
  assert.strictEqual(fuera.motivos[0].tipo, 'costo-plu');
  assert.strictEqual(fuera.motivos[0].plu, '1');
  assert.ok(estadoDe({ ...base, validado, componentes: [comp('1', null), comp('2', 50)], costo: null }).motivos.some(m => m.tipo === 'falta-costo'));
  assert.ok(estadoDe({ ...base, validado, componentes: [comp('1', 10, 'siga'), comp('2', 50)] }).motivos.some(m => m.tipo === 'fuente'));
  assert.ok(estadoDe({ ...base, validado, componentes: [comp('1', 10, 'reventa', true), comp('2', 50)] }).motivos.some(m => m.tipo === 'por-actualizar'));
  assert.ok(estadoDe({ ...base, validado, componentes: [comp('1', 10), comp('3', 50)] }).motivos.some(m => m.tipo === 'componentes'));
  assert.ok(estadoDe({ ...base, validado, costo: 110 }).motivos.some(m => m.tipo === 'costo'));
  assert.ok(estadoDe({ ...base, validado: { ...validado }, tolerancia: 50, componentes: [comp('1', 14), comp('2', 50)] }).estado === 'ok');
});

test('costoDeVenta: presentacion = costo; kg = costo ÷ kgMP (variante: del minorista); sin kgMP o costo → null', () => {
  assert.strictEqual(costoDeVenta({ kgMP: 0.5 }, 10), 10); // sin campo → presentacion
  assert.strictEqual(costoDeVenta({ kgMP: 0.5, venta: 'kg' }, 10), 20);
  assert.strictEqual(costoDeVenta({ kgMP: null, venta: 'kg', variante: { deMinorista: '1' } }, 10, 0.25), 40);
  assert.strictEqual(costoDeVenta({ kgMP: null, venta: 'presentacion', variante: { deMinorista: '1' } }, 10, 0.25), 10);
  for (const [c, costo, k] of [[{ kgMP: 0, venta: 'kg' }, 10], [{ venta: 'kg' }, 10], [{ kgMP: 1, venta: 'kg' }, null], [{ venta: 'kg', variante: {} }, 10, undefined], [{ kgMP: 1 }, null]]) {
    assert.strictEqual(costoDeVenta(c, costo, k), null, JSON.stringify(c));
  }
});

test('precioConLocales: márgenes sumados sobre el costo, con y sin IVA; inválidos → null', () => {
  assert.strictEqual(precioConLocales(100, 30, 25, SIN), 155);
  assert.ok(Math.abs(precioConLocales(100, 30, 25, IVA) - 187.55) < 1e-9);
  assert.strictEqual(precioConLocales(100, -125, 25, SIN), null); // factor 0
  assert.strictEqual(precioConLocales(null, 30, 25, SIN), null);
  assert.strictEqual(precioConLocales(100, null, 25, SIN), null);
  assert.strictEqual(precioConLocales(100, 30, null, SIN), null);
});

test('margenProduccionParaPrecio: inverso de precioConLocales; costo ≤ 0 o resultado ≤ −100 → null', () => {
  assert.ok(Math.abs(margenProduccionParaPrecio(155, 100, 25, SIN) - 30) < 1e-9);
  assert.ok(Math.abs(margenProduccionParaPrecio(187.55, 100, 25, IVA) - 30) < 1e-9);
  assert.strictEqual(margenProduccionParaPrecio(155, 0, 25, SIN), null);
  assert.strictEqual(margenProduccionParaPrecio(20, 100, 25, SIN), null); // −80 − 25 = −105
  assert.strictEqual(margenProduccionParaPrecio(null, 100, 25, SIN), null);
  for (const mp of [-50, 0, 12.345, 75]) assert.ok(Math.abs(margenProduccionParaPrecio(precioConLocales(73.21, mp, 25, IVA), 73.21, 25, IVA) - mp) < 1e-9);
});

test('precioConLocales con descuento: pack 10 % y bulto 20 % sobre $100 netos; exclusivo con IVA; d fuera de rango o null → null', () => {
  const neto = d => precioConLocales(12.5, 675, 25, { ...SIN, descuentoPct: d });
  assert.strictEqual(neto(0), 100);
  assert.ok(Math.abs(neto(10) - 90) < 1e-9);
  assert.ok(Math.abs(neto(20) - 80) < 1e-9);
  assert.ok(Math.abs(precioConLocales(12.5, 675, 25, { ...IVA, descuentoPct: 10 }) - 108.9) < 1e-9); // 100 × 1.21 × 0.9
  for (const d of [-1, 100, null, '10', NaN]) assert.strictEqual(neto(d), null);
  assert.strictEqual(precioConLocales(12.5, 675, 25, SIN), 100); // default 0: minoristas sin cambios
});

test('descuentoParaPrecio: inverso del descuento; puede dar < 0; inválidos → null', () => {
  assert.ok(Math.abs(descuentoParaPrecio(80, 100) - 20) < 1e-9);
  assert.strictEqual(descuentoParaPrecio(100, 100), 0);
  assert.ok(Math.abs(descuentoParaPrecio(150, 100) + 50) < 1e-9);
  assert.strictEqual(descuentoParaPrecio(null, 100), null);
  assert.strictEqual(descuentoParaPrecio(80, 0), null);
  assert.strictEqual(descuentoParaPrecio(80, null), null);
  for (const d of [0, 7.5, 33.333]) {
    const sinD = precioConLocales(73.21, 40, 25, IVA);
    assert.ok(Math.abs(descuentoParaPrecio(precioConLocales(73.21, 40, 25, { ...IVA, descuentoPct: d }), sinD) - d) < 1e-9);
  }
});

test('factorUnidad: kg→presentación × kgMP, presentación→kg ÷ kgMP, iguales 1 (sin kgMP), kgMP inválido con conversión → null', () => {
  const v = venta => ({ kgMP: null, venta, variante: { deMinorista: '1' } });
  assert.strictEqual(factorUnidad(v('presentacion'), { kgMP: 0.5, venta: 'kg' }), 0.5);
  assert.strictEqual(factorUnidad(v(undefined), { kgMP: 0.5, venta: 'kg' }), 0.5); // venta ausente = presentacion
  assert.strictEqual(factorUnidad(v('kg'), { kgMP: 0.5 }), 2);
  assert.strictEqual(factorUnidad(v('kg'), { kgMP: 0.5, venta: 'kg' }), 1);
  assert.strictEqual(factorUnidad(v('presentacion'), { kgMP: null }), 1);
  assert.strictEqual(factorUnidad(v('kg'), { kgMP: null, venta: 'kg' }), 1);
  for (const kgMP of [0, -1, null, undefined, NaN]) {
    assert.strictEqual(factorUnidad(v('presentacion'), { kgMP, venta: 'kg' }), null, String(kgMP));
    assert.strictEqual(factorUnidad(v('kg'), { kgMP }), null, String(kgMP));
  }
});
