'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Funciones del front de compras.html ejecutadas en un sandbox: se extrae el texto de
// cada función (hasta el primer "\n}\n") y se corre con los globales que usa.
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'compras.html'), 'utf8');
function fuente(nombre) {
  const ini = HTML.search(new RegExp(`\\n(async )?function ${nombre}\\(`));
  assert.ok(ini >= 0, `no está ${nombre} en compras.html`);
  return HTML.slice(ini, HTML.indexOf('\n}\n', ini) + 3);
}
function sandbox(nombre, globales) {
  const ctx = vm.createContext({ ...globales });
  vm.runInContext(fuente(nombre), ctx);
  return ctx;
}

const comparacion = filas => ({ filas, comprobantes: [] });

test('front aplicarComparacionAPedido: extra guardada sigue extra y toma lo cargado (no queda en 0)', () => {
  const pedidoSel = { items: [
    { plu: '4409', cantidad: 10, cantidadEntregada: null, estado: 'pedido' },
    { plu: '5555', cantidad: 0, precioUnitario: 80, cantidadEntregada: 3, estado: 'extra' },
  ], fechaRetiro: '2026-12-01' };
  const ctx = sandbox('aplicarComparacionAPedido', { pedidoSel, segQuitados: new Set() });
  ctx.aplicarComparacionAPedido(comparacion([
    { plu: '4409', enPedido: true, estado: 'ok', cargado: 10, precioUnitario: 100 },
    { plu: '5555', enPedido: true, estado: 'excedente', cargado: 4, precioUnitario: 90 },
  ]));
  const pasas = pedidoSel.items.filter(i => i.plu === '5555');
  assert.strictEqual(pasas.length, 1, 'sin duplicar la extra');
  assert.deepStrictEqual([pasas[0].estado, pasas[0].cantidadEntregada, pasas[0].precioUnitario], ['extra', 4, 90]);
  assert.deepStrictEqual([pedidoSel.items[0].estado, pedidoSel.items[0].cantidadEntregada], ['entregado', 10]);
});

test('front aplicarComparacionAPedido: extra nueva se agrega una vez y reaplicar no la duplica', () => {
  const pedidoSel = { items: [{ plu: '4409', cantidad: 10, cantidadEntregada: null, estado: 'pedido' }], fechaRetiro: null };
  const segQuitados = new Set(['7777']);
  const ctx = sandbox('aplicarComparacionAPedido', { pedidoSel, segQuitados });
  const filas = [
    { plu: '4409', enPedido: true, estado: 'faltante', cargado: 15, precioUnitario: 100 },
    { plu: '7777', enPedido: false, estado: 'no_pedido', cargado: 2, precioUnitario: 50, nombre: 'Maní' },
  ];
  ctx.aplicarComparacionAPedido(comparacion(filas));
  ctx.aplicarComparacionAPedido(comparacion(filas));
  const extras = pedidoSel.items.filter(i => i.plu === '7777');
  assert.strictEqual(extras.length, 1);
  assert.deepStrictEqual([extras[0].estado, extras[0].cantidad, extras[0].cantidadEntregada], ['extra', 0, 2]);
  assert.strictEqual(pedidoSel.items[0].cantidadEntregada, 10, 'excedente acotado a lo pedido');
  assert.ok(!segQuitados.has('7777'));
});

test('front aplicarComparacionAPedido: extra guardada sin_cargar no se toca', () => {
  const pedidoSel = { items: [{ plu: '5555', cantidad: 0, cantidadEntregada: 3, estado: 'extra' }], fechaRetiro: 'x' };
  const ctx = sandbox('aplicarComparacionAPedido', { pedidoSel, segQuitados: new Set() });
  ctx.aplicarComparacionAPedido(comparacion([{ plu: '5555', enPedido: true, estado: 'sin_cargar', cargado: 0, precioUnitario: null }]));
  assert.deepStrictEqual([pedidoSel.items[0].estado, pedidoSel.items[0].cantidadEntregada], ['extra', 3]);
});

function guardar({ editando, fresco, items }) {
  let llamada = null;
  const ctx = sandbox('guardarPedidoEditado', {
    pedidoEditando: editando,
    apiFetch: (url, opts) => { llamada = { url, body: JSON.parse(opts.body) }; return Promise.resolve({}); },
  });
  ctx.guardarPedidoEditado(items, fresco);
  return llamada;
}

test('front guardarPedidoEditado: precio solo para PLU nuevos, bultos null en unidades', () => {
  const fresco = { numero: 'P-1', items: [
    { plu: '4409', estado: 'pedido' }, { plu: '5555', estado: 'extra' },
  ] };
  const { url, body } = guardar({ editando: fresco, fresco, items: [
    { plu: '4409', cantidad: 5, precio: 100 },
    { plu: '5555', cantidad: 2, precio: 70, bultos: 1 },
    { plu: '8888', cantidad: 1, precio: 30 },
  ] });
  assert.strictEqual(url, '/api/compras/pedidos/P-1');
  const por = Object.fromEntries(body.items.map(i => [i.plu, i]));
  assert.ok(!('precioUnitario' in por['4409']) && !('precioUnitario' in por['5555']));
  assert.strictEqual(por['8888'].precioUnitario, 30);
  assert.deepStrictEqual([por['4409'].bultos, por['5555'].bultos], [null, 1]);
  assert.ok(body.items.every(i => !('precio' in i) && !('estado' in i)), 'el parche de Armar nunca trae estado');
});

test('front guardarPedidoEditado: quita solo lo pedido al abrir que ya no está en el armado', () => {
  const editando = { numero: 'P-1', items: [
    { plu: 'A', estado: 'pedido' }, { plu: 'B', estado: 'pedido' }, { plu: 'X', estado: 'extra' }, { plu: 'Q', estado: 'pedido' },
  ] };
  // C se agregó en Seguimiento después de abrir; Q ya se había quitado allá.
  const fresco = { numero: 'P-1', items: [
    { plu: 'A', estado: 'pedido' }, { plu: 'B', estado: 'pedido' }, { plu: 'C', estado: 'pedido' }, { plu: 'X', estado: 'extra' },
  ] };
  const { body } = guardar({ editando, fresco, items: [{ plu: 'A', cantidad: 1, precio: 1 }] });
  assert.deepStrictEqual(body.items.filter(i => i.quitar).map(i => i.plu), ['B']);
});
