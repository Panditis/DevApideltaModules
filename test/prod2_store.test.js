'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { crearStore, ErrorProd2 } = require('../lib/prod2_store');

const tmpRuta = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prod2-')), 'produccion_v2.json');

test('leer sin archivo devuelve estructura vacía', async () => {
  const s = crearStore(tmpRuta());
  assert.deepStrictEqual(await s.leer(), { version: 1, config: { tolerancia: 3, redondeo: 50 }, recetas: [], familias: [], familiasEtiquetado: [], codigos: [] });
});

test('guardar crea con id y actualizado; 409 si actualizado no coincide', async () => {
  const ruta = tmpRuta();
  const s = crearStore(ruta);
  const nueva = await s.guardar('recetas', { nombre: 'A' });
  assert.ok(nueva.id && nueva.actualizado);
  assert.strictEqual(JSON.parse(fs.readFileSync(ruta, 'utf8')).recetas.length, 1);
  const editada = await s.guardar('recetas', { ...nueva, nombre: 'B' });
  assert.strictEqual(editada.nombre, 'B');
  await assert.rejects(s.guardar('recetas', { ...nueva, nombre: 'C' }), e => e instanceof ErrorProd2 && e.status === 409);
  await assert.rejects(s.guardar('recetas', { id: 'nope', nombre: 'X', actualizado: 'x' }), e => e.status === 404);
});

test('códigos se indexan por plu', async () => {
  const s = crearStore(tmpRuta());
  const c = await s.guardar('codigos', { plu: '55', kgMP: 1 });
  assert.strictEqual(c.id, undefined);
  await s.guardar('codigos', { ...c, kgMP: 2 });
  assert.strictEqual((await s.leer()).codigos.length, 1);
});

test('escrituras concurrentes no se pisan', async () => {
  const s = crearStore(tmpRuta());
  await Promise.all(Array.from({ length: 10 }, (_, i) => s.guardar('recetas', { nombre: `R${i}` })));
  assert.strictEqual((await s.leer()).recetas.length, 10);
});

test('eliminar con control de versión y backup', async () => {
  const ruta = tmpRuta();
  const s = crearStore(ruta);
  const r = await s.guardar('recetas', { nombre: 'A' });
  await assert.rejects(s.eliminar('recetas', r.id, 'viejo'), e => e.status === 409);
  await s.eliminar('recetas', r.id, r.actualizado);
  assert.strictEqual((await s.leer()).recetas.length, 0);
  const bak = await s.backup('prueba');
  assert.ok(bak.endsWith('.bak-prueba') && fs.existsSync(bak));
  await assert.rejects(s.backup('../x'), e => e.status === 400);
});

test('colección desconocida → 400', async () => {
  await assert.rejects(crearStore(tmpRuta()).guardar('otra', {}), e => e.status === 400);
});

test('guardarVarios: todo o nada, 409 si alguna versión no coincide', async () => {
  const s = crearStore(tmpRuta());
  const a = await s.guardar('codigos', { plu: '1', kgMP: 1 });
  const b = await s.guardar('codigos', { plu: '2', kgMP: 1 });
  await assert.rejects(s.guardarVarios('codigos', [{ ...a, kgMP: 5 }, { ...b, kgMP: 5, actualizado: 'viejo' }]), e => e.status === 409);
  assert.deepStrictEqual((await s.leer()).codigos.map(c => c.kgMP), [1, 1]);
  const r = await s.guardarVarios('codigos', [{ ...a, kgMP: 5 }, { ...b, kgMP: 6 }]);
  assert.deepStrictEqual(r.map(c => c.kgMP), [5, 6]);
  assert.deepStrictEqual((await s.leer()).codigos.map(c => c.kgMP), [5, 6]);
});
