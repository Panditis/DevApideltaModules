'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const crearRutasProd2 = require('../routes/rutas_prod2');
const { crearStore } = require('../lib/prod2_store');

const SIGA = new Set(['100', '301', '302', '500', '501', '800']);
const NOMBRES = { 100: 'Avena', 301: 'Frasco', 500: 'Granola 500g' };

async function montar({ caido = false, nombresCaido = false } = {}) {
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prod2c-')), 'produccion_v2.json');
  const store = crearStore(ruta);
  const app = express();
  app.use(express.json());
  app.use(crearRutasProd2({
    store,
    plusV2: () => new Set(),
    plusEnSiga: async plus => { if (caido) throw new Error('down'); return new Set(plus.filter(p => SIGA.has(p))); },
    nombresSiga: async plus => { if (nombresCaido) throw new Error('down'); return new Map(plus.filter(p => NOMBRES[p]).map(p => [p, NOMBRES[p]])); },
    costosMP: async plus => new Map(plus.filter(p => p !== '302').map(p => [p, { costo: 10, fuente: 'mock', porActualizar: false }])),
    vinculosSiga: async () => { if (caido) throw new Error('down'); return { vinculos: [{ plu: '800', nombre: 'Granola Caja', basePlu: '500', cantidad: 6, tipo: 'bulto' }] }; },
  }));
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/precios/prod2`;
  const pedir = async (metodo, url, body) => {
    const r = await fetch(base + url, { method: metodo, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const receta = await store.guardar('recetas', { nombre: 'Base', rindeKg: 10, mermaPct: 0, ingredientes: [{ plu: '100', cantidad: 5, unidad: 'kg' }], insumos: [], costosIndirectos: { manoObra: 2 } }); // costosIndirectos guardado: no suma
  const leer = () => (fs.existsSync(ruta) ? JSON.parse(fs.readFileSync(ruta, 'utf8')) : null);
  return { pedir, leer, store, receta, cerrar: () => server.close() };
}

const cod = r => ({ plu: '500', dueno: { tipo: 'receta', id: r.id }, kgMP: 0.5, tipo: 'minorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }] });
const VAR = { plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' } };

test('códigos: alta, lista con costo/fuente/nombres, filtro por dueño, variante', async () => {
  const t = await montar();
  try {
    assert.equal((await t.pedir('POST', '/codigos', cod(t.receta))).status, 200);
    assert.equal((await t.pedir('POST', '/codigos', VAR)).status, 200);
    const lista = (await t.pedir('GET', `/codigos?dueno=receta:${t.receta.id}`)).body;
    assert.equal(lista.length, 2);
    const [min, bulto] = lista;
    assert.equal(min.costeo.costo, 12.5); // 0.5 × 5 + 1 × 10
    assert.deepStrictEqual(min.fuente, { tipo: 'receta', id: t.receta.id, costoKg: 5 });
    assert.equal(min.nombre, 'Granola 500g');
    assert.deepStrictEqual(min.fuentes['301'], { costo: 10, fuente: 'mock', porActualizar: false, nombre: 'Frasco' });
    assert.equal(bulto.costeo.costo, 12.5); // mismo costo final que el minorista
    assert.deepStrictEqual(bulto.costeo, { base: { tipo: 'codigoBase', plu: '500', cantidad: 1, costoUnit: 12.5, importe: 12.5 }, lineas: [], faltantes: [], costo: 12.5 });
    assert.deepStrictEqual(bulto.fuente, { tipo: 'receta', id: t.receta.id, costoKg: 5 });
    assert.deepStrictEqual(bulto.dueno, min.dueno);
    assert.equal((await t.pedir('GET', '/codigos?dueno=receta:otra')).body.length, 0);
    assert.equal((await t.pedir('GET', '/codigos/800')).body.costeo.costo, 12.5);
    assert.equal((await t.pedir('GET', '/codigos/999')).status, 404);
  } finally { t.cerrar(); }
});

test('códigos: PLU inexistente 400, SIGA caído 503, repetido 400; nada se escribe', async () => {
  const t = await montar();
  try {
    const antes = JSON.stringify(t.leer());
    assert.equal((await t.pedir('POST', '/codigos', { ...cod(t.receta), plu: '777' })).status, 400);
    assert.equal(JSON.stringify(t.leer()), antes);
    await t.pedir('POST', '/codigos', cod(t.receta));
    assert.equal((await t.pedir('POST', '/codigos', cod(t.receta))).status, 400);
  } finally { t.cerrar(); }
  const c = await montar({ caido: true });
  try {
    const antes = JSON.stringify(c.leer());
    assert.equal((await c.pedir('POST', '/codigos', cod(c.receta))).status, 503);
    assert.equal(JSON.stringify(c.leer()), antes);
  } finally { c.cerrar(); }
});

test('códigos: PUT 409, DELETE bloqueado por variante, receta con códigos no se borra', async () => {
  const t = await montar();
  try {
    const { body: m } = await t.pedir('POST', '/codigos', cod(t.receta));
    const { body: v } = await t.pedir('POST', '/codigos', VAR);
    const ed = await t.pedir('PUT', '/codigos/500', { ...cod(t.receta), kgMP: 1, actualizado: m.actualizado });
    assert.equal(ed.status, 200);
    assert.equal((await t.pedir('PUT', '/codigos/500', { ...cod(t.receta), actualizado: m.actualizado })).status, 409);
    assert.equal((await t.pedir('DELETE', `/codigos/500?actualizado=${encodeURIComponent(ed.body.actualizado)}`)).status, 409);
    const delR = await t.pedir('DELETE', `/recetas/${t.receta.id}?actualizado=${encodeURIComponent(t.receta.actualizado)}`);
    assert.equal(delR.status, 409);
    assert.match(delR.body.error, /500/);
    assert.equal((await t.pedir('DELETE', `/codigos/800?actualizado=${encodeURIComponent(v.actualizado)}`)).status, 200);
    assert.equal((await t.pedir('DELETE', `/codigos/500?actualizado=${encodeURIComponent(ed.body.actualizado)}`)).status, 200);
    assert.equal(t.leer().codigos.length, 0);
  } finally { t.cerrar(); }
});

test('candidatos bulto/pack del minorista; SIGA caído 503', async () => {
  const t = await montar();
  try {
    await t.pedir('POST', '/codigos', cod(t.receta));
    assert.deepStrictEqual((await t.pedir('GET', '/codigos/candidatos/500')).body, [{ plu: '800', nombre: 'Granola Caja', tipo: 'bulto', yaCargado: false }]);
    assert.equal((await t.pedir('GET', '/codigos/candidatos/999')).status, 404);
  } finally { t.cerrar(); }
  const c = await montar({ caido: true });
  try {
    await c.store.guardar('codigos', { plu: '500', dueno: { tipo: 'receta', id: c.receta.id }, kgMP: 1, tipo: 'minorista', insumos: [] });
    assert.equal((await c.pedir('GET', '/codigos/candidatos/500')).status, 503);
  } finally { c.cerrar(); }
});

test('insumos-masivo: atómico, reemplazar/agregar, 409 si alguna versión no coincide', async () => {
  const t = await montar();
  try {
    const { body: a } = await t.pedir('POST', '/codigos', cod(t.receta));
    const { body: b } = await t.pedir('POST', '/codigos', { ...cod(t.receta), plu: '501', insumos: [] });
    const juego = [{ plu: '302', cantidad: 2, rol: 'etiqueta' }];
    const mal = await t.pedir('POST', '/codigos/insumos-masivo', { plus: ['500', '501'], insumos: juego, modo: 'agregar', expectedActualizados: { 500: a.actualizado, 501: 'viejo' } });
    assert.equal(mal.status, 409, JSON.stringify(mal.body));
    assert.deepStrictEqual(t.leer().codigos.map(c => c.insumos.length), [1, 0]);
    const ok = await t.pedir('POST', '/codigos/insumos-masivo', { plus: ['500', '501'], insumos: juego, modo: 'agregar', expectedActualizados: { 500: a.actualizado, 501: b.actualizado } });
    assert.equal(ok.status, 200);
    assert.deepStrictEqual(t.leer().codigos.map(c => c.insumos.map(i => i.plu)), [['301', '302'], ['302']]);
    const rep = await t.pedir('POST', '/codigos/insumos-masivo', { plus: ['500'], insumos: juego, modo: 'reemplazar', expectedActualizados: { 500: ok.body.codigos[0].actualizado } });
    assert.deepStrictEqual(rep.body.codigos[0].insumos, juego);
    assert.equal((await t.pedir('POST', '/codigos/insumos-masivo', { plus: ['500'], insumos: juego, modo: 'x', expectedActualizados: {} })).status, 400);
    const { body: v } = await t.pedir('POST', '/codigos', { ...VAR, insumos: juego });
    assert.deepStrictEqual(v.insumos, []); // la variante descarta los insumos
    const aVar = await t.pedir('POST', '/codigos/insumos-masivo', { plus: ['800'], insumos: juego, modo: 'agregar', expectedActualizados: { 800: v.actualizado } });
    assert.equal(aVar.status, 400);
    assert.match(aVar.body.error, /variante/);
    // Sin costo para 302 → costo null y faltante, nombre aparte en `nombres`.
    const det = (await t.pedir('GET', '/codigos/500')).body;
    assert.strictEqual(det.costeo.costo, null);
    assert.strictEqual(det.fuentes['302'], null);
    assert.ok(Object.hasOwn(det.nombres, '302'));
  } finally { t.cerrar(); }
});

test('nombres: SIGA caído al leer no rompe (nombre null); receta trae nombre en fuentes', async () => {
  const t = await montar({ nombresCaido: true });
  try {
    const r = await t.pedir('GET', `/recetas/${t.receta.id}`);
    assert.equal(r.status, 200);
    assert.strictEqual(r.body.fuentes['100'].nombre, null);
  } finally { t.cerrar(); }
  const u = await montar();
  try {
    const r = (await u.pedir('GET', `/recetas/${u.receta.id}`)).body;
    assert.equal(r.fuentes['100'].nombre, 'Avena');
    assert.deepStrictEqual(r.nombres, { 100: 'Avena' });
  } finally { u.cerrar(); }
});
