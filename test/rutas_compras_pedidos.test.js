'use strict';
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');

// PUT /api/compras/pedidos/:numero (compartido por Seguimiento y "Modificar pedido" de
// Armar) sobre el router real, con pedidos_compra.json en memoria: ningún test toca SIGA ni disco.
const PEDIDO = {
  numero: 'P-0042', idProveedor: 328, proveedor: 'PROVEEDOR', fecha: '2026-12-01', estado: 'PENDIENTE',
  items: [
    { plu: '4409', nombre: 'Nuez', unidad: 'kg', cantidad: 10, precioUnitario: 100, cantidadEntregada: null, estado: 'pedido', obs: '' },
    { plu: '5555', nombre: 'Pasas', unidad: 'kg', cantidad: 0, precioUnitario: 80, cantidadEntregada: 3, estado: 'extra', obs: '' },
  ],
  historial: [],
};

function montar(pedido = PEDIDO) {
  let pedidos = [structuredClone(pedido)];
  const sinUso = () => { throw new Error('no se usa en estos tests'); };
  const apiRoute = fn => (req, res) => Promise.resolve().then(() => fn(req, res))
    .then(d => res.json(d), e => res.status(400).json({ error: e.message }));
  const app = express();
  app.use(express.json());
  app.use(require('../routes/rutas_compras')({
    apiRoute, leerJSON: (_p, def) => def, guardarJSON: sinUso, query: sinUso, getPool: sinUso,
    leerPedidosCompra: () => pedidos, guardarPedidosCompra: lista => { pedidos = lista; },
  }).router);
  return new Promise(ok => {
    const server = app.listen(0, () => ok({ server, pedido: () => pedidos[0], base: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function put(ctx, body) {
  const r = await fetch(`${ctx.base}/api/compras/pedidos/P-0042`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json() };
}

function cerrar({ server }) {
  if (server.closeAllConnections) server.closeAllConnections();
  server.close();
}

test('PUT pedido: Modificar pedido pide un PLU que era extra → queda pedido y se guarda', async () => {
  const ctx = await montar();
  try {
    // Forma que arma guardarPedidoEditado: la extra no está en `guardadas`, así que viaja con precio.
    const { status, data } = await put(ctx, { items: [
      { plu: '4409', nombre: 'Nuez', unidad: 'kg', cantidad: 10, bultos: null },
      { plu: '5555', nombre: 'Pasas', unidad: 'kg', cantidad: 7, bultos: null, precioUnitario: 90 },
    ] });
    assert.strictEqual(status, 200, JSON.stringify(data));
    const pasas = ctx.pedido().items.filter(l => l.plu === '5555');
    assert.deepStrictEqual(pasas.map(l => [l.estado, l.cantidad, l.cantidadEntregada, l.precioUnitario]),
      [['entregado', 7, 3, 90]]);
    assert.strictEqual(data.pedido.total, 10 * 100 + 7 * 90);
  } finally { cerrar(ctx); }
});

test('PUT pedido: extra pedida con cantidad inválida responde 400 sin guardar', async () => {
  const ctx = await montar();
  try {
    const { status, data } = await put(ctx, { items: [{ plu: '5555', cantidad: -1, bultos: null }] });
    assert.strictEqual(status, 400);
    assert.match(data.error, /Cantidad inválida en el PLU 5555/);
    assert.deepStrictEqual(ctx.pedido(), PEDIDO);
  } finally { cerrar(ctx); }
});

test('PUT pedido: Seguimiento guarda su extra tal cual (sin cantidad) y sigue extra', async () => {
  const ctx = await montar();
  try {
    const { status } = await put(ctx, { items: [
      { plu: '5555', nombre: 'Pasas', unidad: 'kg', precioUnitario: 80, estado: 'extra', cantidadEntregada: 4, obs: '' },
    ] });
    assert.strictEqual(status, 200);
    const pasas = ctx.pedido().items.find(l => l.plu === '5555');
    assert.deepStrictEqual([pasas.estado, pasas.cantidad, pasas.cantidadEntregada], ['extra', 0, 4]);
  } finally { cerrar(ctx); }
});

// public/compras.html aplicarComparacionAPedido: compararPedido marca las extras guardadas
// como enPedido, así que volver a aplicar comprobantes las manda con estado 'entregado' y
// cantidad: 0. Un parche con estado nunca convierte la extra en pedida (eso es solo de
// Armar pedido), así que se guarda igual que antes del cambio. Que la entrega quede en 0
// (min(cargado, 0)) es el comportamiento previo del front, no de este PUT.
test('PUT pedido: Seguimiento con comprobantes reaplicados sobre una extra guardada no se bloquea', async () => {
  const ctx = await montar();
  try {
    const { status, data } = await put(ctx, { items: [
      { plu: '4409', nombre: 'Nuez', unidad: 'kg', precioUnitario: 100, cantidad: 10, estado: 'entregado', cantidadEntregada: 10, obs: '' },
      { plu: '5555', nombre: 'Pasas', unidad: 'kg', precioUnitario: 80, cantidad: 0, estado: 'entregado', cantidadEntregada: 0, obs: '' },
    ] });
    assert.strictEqual(status, 200, JSON.stringify(data));
    const pasas = ctx.pedido().items.find(l => l.plu === '5555');
    assert.deepStrictEqual([pasas.estado, pasas.cantidad, pasas.cantidadEntregada], ['entregado', 0, 0]);
  } finally { cerrar(ctx); }
});
