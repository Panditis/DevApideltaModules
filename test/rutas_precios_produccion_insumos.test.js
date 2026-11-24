'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const rutas = require('../routes/rutas_precios_produccion');

// SIGA falso: existen los PLUs de EN_SIGA; sigaCaido=true hace fallar toda consulta.
const EN_SIGA = { 300: 'Harina', 7067: 'Azúcar', 6319: 'GRANOLA 500G', 6320: 'GRANOLA 1KG', 6321: 'GRANOLA 2KG', 6334: 'ENVASE', 6335: 'TAPA', 6336: 'ETIQUETA', 900: 'MIEL GRANEL', 901: 'MIEL 500', 902: 'MIEL 1KG' };
const BASE = { nombre: 'Base', rendimientoKg: 10, materiasPrimas: [{ plu: '300', cantidad: 5, unidad: 'kg' }] };
const DATOS = {
  familias: { Miel: { costoKg: 50 } },
  productos: {
    'p-granola': { nombre: 'Granola', actualizado: 'g0', recetas: { base: BASE, clasica: { nombre: 'Clásica', varianteDe: 'base', extras: [] }, miel: { nombre: 'Miel', varianteDe: 'base', extras: [] } },
      presentaciones: {
        6319: { recetaId: 'clasica', kgPorUnidad: 0.5, insumos: [{ plu: '6334', cantidad: 1, rol: 'envase' }], minutosPorUnidad: 2, validado: { fecha: 'x', costos: {} } },
        6320: { recetaId: 'miel', kgPorUnidad: 1, insumos: [{ plu: '6334', cantidad: 2, rol: 'envase' }, { plu: '6335', cantidad: 1 }], minutosPorUnidad: 4 },
      } },
    'p-miel': { tipo: 'envasado', familia: 'Miel', nombre: 'Pradera', granelPlu: '900', actualizado: 'm0', presentaciones: { 901: { kgPorUnidad: 0.5, componentes: [{ plu: '6334', cantidad: 1 }] } } },
    'p-miel2': { tipo: 'envasado', familia: 'Miel', nombre: 'Monte', granelPlu: '900', actualizado: 'n0', presentaciones: { 902: { kgPorUnidad: 1, componentes: [{ plu: '6334', cantidad: 3 }] } } },
  },
};

async function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'insumos-'));
  fs.writeFileSync(path.join(dir, 'recetas_produccion.json'), JSON.stringify(DATOS));
  const estado = { sigaCaido: false };
  const query = async (sql) => {
    if (estado.sigaCaido) throw new Error('timeout SQL');
    const ids = [...sql.matchAll(/'(\d+)'/g)].map(m => m[1]);
    return ids.filter(id => EN_SIGA[id]).map(id => ({ IdProducto: id, NombreProducto: EN_SIGA[id], CostoSistema: 100, IvaCompraPct: 21, Rubro: null }));
  };
  const leerJSON = (p, def) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : def);
  const guardarJSON = (p, d) => fs.writeFileSync(p, JSON.stringify(d, null, 2));
  const apiRoute = fn => async (req, res) => { try { res.json(await fn(req)); } catch (err) { res.status(500).json({ error: err.message }); } };
  const app = express();
  app.use(express.json());
  app.use(rutas({ apiRoute, query, leerJSON, guardarJSON, DATA_DIR: dir, LISTA_PRECIOS_VENTA: 0, tiposPackaging: () => ({}), FORMULA_ACTIVA_SQL: '1=1', SIN_FORMULA_GENERICO_SQL: '1=1' }));
  const server = await new Promise(ok => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/precios/produccion`;
  const pedir = async (metodo, url, body) => {
    const r = await fetch(base + url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...(await r.json()) };
  };
  const crudo = () => fs.readFileSync(path.join(dir, 'recetas_produccion.json'), 'utf8');
  const archivo = () => JSON.parse(crudo());
  const lista = async url => (await fetch(base + url)).json();
  return { pedir, lista, archivo, crudo, estado, cerrar: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const conM = fn => async () => { const m = await montar(); try { await fn(m); } finally { m.cerrar(); } };
const CAT = [{ plu: '6334', cantidad: 1, rol: 'envase' }, { plu: '6335', cantidad: 1, rol: 'tapa' }];

test('GET insumos Con receta: sin variedad delta/efectivo null; con variedad hereda; recetaId base → error 200', conM(async (m) => {
  const r = await m.pedir('GET', '/productos/p-granola/insumos');
  assert.deepStrictEqual(r, { status: 200, id: 'p-granola', tipo: 'receta', recetaId: null, actualizado: 'g0',
    base: { origen: 'producto', actualizado: 'g0', catalogo: [], minutosDefault: null }, delta: null, efectivo: null });
  const v = await m.pedir('GET', '/productos/p-granola/insumos?recetaId=clasica');
  assert.deepStrictEqual(v.efectivo, { catalogo: [], minutos: null, minutosOrigen: 'heredado' });
  const e = await m.pedir('GET', '/productos/p-granola/insumos?recetaId=base');
  assert.deepStrictEqual([e.status, /variedad/.test(e.error)], [200, true]);
}));

test('PUT base + variedad Con receta: efectivo, nombres de SIGA, 409 sello, 409 huerfanos, 503 sin escribir', conM(async (m) => {
  const b = await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: 'g0', catalogo: CAT, minutosDefault: 3 });
  assert.strictEqual(b.status, 200);
  assert.deepStrictEqual(b.base.catalogo[0], { plu: '6334', cantidad: 1, rol: 'envase', nombre: 'ENVASE' });
  const v = await m.pedir('PUT', '/productos/p-granola/insumos/variedad', { recetaId: 'miel', actualizado: b.actualizado,
    delta: { extras: [{ plu: '6336', cantidad: 1, rol: 'etiqueta' }], quita: [], sobrescribe: { 6334: { cantidad: 2 } }, minutosDefault: 4 } });
  assert.strictEqual(v.status, 200);
  assert.deepStrictEqual(v.efectivo.catalogo.map(i => [i.plu, i.cantidad, i.origen, i.nombre]), [['6334', 2, 'sobrescrito', 'ENVASE'], ['6335', 1, 'heredado', 'TAPA'], ['6336', 1, 'propio', 'ETIQUETA']]);
  assert.deepStrictEqual([v.efectivo.minutos, v.efectivo.minutosOrigen], [4, 'propio']);
  // Sello viejo → 409 con actualizado.
  const s = await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: 'g0', catalogo: CAT, minutosDefault: 3 });
  assert.deepStrictEqual([s.status, s.actualizado], [409, v.actualizado]);
  // Borrar 6334 de la base: miel lo sobrescribe → 409 huerfanos, sin escribir.
  const antes = m.crudo();
  const h = await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: v.actualizado, catalogo: [CAT[1]], minutosDefault: 3 });
  assert.deepStrictEqual([h.status, h.huerfanos], [409, [{ id: 'miel', nombre: 'Miel', claves: ['6334'] }]]);
  assert.strictEqual(m.crudo(), antes);
  // Errores de entrada (200), PLU inexistente en SIGA (200), SIGA caído (503): nada escrito.
  assert.match((await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: v.actualizado, catalogo: [{ plu: '6334', cantidad: -1 }] })).error, /cantidad/);
  assert.match((await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: v.actualizado, catalogo: [{ plu: '5555', cantidad: 1 }] })).error, /no existe en SIGA/);
  assert.match((await m.pedir('PUT', '/productos/p-granola/insumos/variedad', { recetaId: 'miel', actualizado: v.actualizado, delta: { extras: [{ plu: '6334', cantidad: 1 }] } })).error, /catálogo base/);
  m.estado.sigaCaido = true;
  assert.strictEqual((await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: v.actualizado, catalogo: CAT })).status, 503);
  assert.strictEqual((await m.pedir('PUT', '/productos/p-granola/insumos/variedad', { recetaId: 'miel', actualizado: v.actualizado, delta: { extras: [{ plu: '6336', cantidad: 1 }] } })).status, 503);
  assert.strictEqual(m.crudo(), antes);
  // GET con SIGA caído: responde igual, nombre null.
  assert.strictEqual((await m.pedir('GET', '/productos/p-granola/insumos?recetaId=miel')).efectivo.catalogo[0].nombre, null);
  m.estado.sigaCaido = false;
  // delta null = vuelve a heredar; editar la receta no borra el delta.
  const r = await m.pedir('PUT', '/productos/p-granola/recetas/miel', { nombre: 'Miel', varianteDe: 'base', extras: [] });
  assert.ok(r.receta.insumosDelta);
  const n = await m.pedir('PUT', '/productos/p-granola/insumos/variedad', { recetaId: 'miel', actualizado: r.actualizado, delta: null });
  assert.deepStrictEqual([n.delta, n.efectivo.minutosOrigen], [null, 'heredado']);
  assert.strictEqual(m.archivo().productos['p-granola'].recetas.miel.insumosDelta, undefined);
}));

test('PUT base: las quitas huérfanas se podan solas', conM(async (m) => {
  const b = await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: 'g0', catalogo: CAT, minutosDefault: null });
  const v = await m.pedir('PUT', '/productos/p-granola/insumos/variedad', { recetaId: 'clasica', actualizado: b.actualizado, delta: { quita: ['6335'] } });
  const p = await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: v.actualizado, catalogo: [CAT[0]], minutosDefault: null });
  assert.strictEqual(p.status, 200);
  assert.strictEqual(m.archivo().productos['p-granola'].recetas.clasica.insumosDelta, undefined);
}));

test('Envasado: base en la familia (sello propio, conserva costoKg), delta por producto; el costo de familia conserva el catálogo', conM(async (m) => {
  const g = await m.pedir('GET', '/productos/p-miel/insumos');
  assert.deepStrictEqual([g.tipo, g.base.origen, g.base.familia, g.base.actualizado, g.efectivo.catalogo], ['envasado', 'familia', 'Miel', '', []]);
  const b = await m.pedir('PUT', '/productos/p-miel2/insumos/base', { actualizado: '', catalogo: [CAT[0]], minutosDefault: 1.5 });
  assert.strictEqual(b.status, 200);
  const fam = m.archivo().familias.Miel;
  assert.deepStrictEqual([fam.costoKg, fam.catalogoInsumos, fam.minutosDefault, typeof fam.actualizado], [50, [{ plu: '6334', cantidad: 1, rol: 'envase' }], 1.5, 'string']);
  assert.strictEqual(m.archivo().productos['p-miel'].actualizado, 'm0'); // la base de familia no sella los productos
  assert.strictEqual((await m.pedir('PUT', '/productos/p-miel/insumos/base', { actualizado: '', catalogo: [] })).status, 409);
  const v = await m.pedir('PUT', '/productos/p-miel/insumos/variedad', { actualizado: 'm0', delta: { sobrescribe: { 6334: { cantidad: 2 } } } });
  assert.deepStrictEqual(v.efectivo.catalogo.map(i => [i.plu, i.cantidad, i.origen]), [['6334', 2, 'sobrescrito']]);
  assert.strictEqual((await m.pedir('PUT', '/familias/Miel/costo', { costoKg: 70 })).status, 200);
  assert.deepStrictEqual([m.archivo().familias.Miel.costoKg, m.archivo().familias.Miel.catalogoInsumos.length], [70, 1]);
  assert.strictEqual((await m.pedir('PUT', '/familias/Miel/costo', { costoKg: null })).status, 200);
  assert.strictEqual(m.archivo().familias.Miel.minutosDefault, 1.5);
}));

test('propuesta (solo lee): base común y delta por variedad', conM(async (m) => {
  const antes = m.crudo();
  const r = await m.pedir('GET', '/productos/p-granola/insumos/propuesta');
  assert.deepStrictEqual(r.base.catalogo, [{ plu: '6334', cantidad: 1, rol: 'envase' }]);
  assert.deepStrictEqual(r.variedades.map(v => [v.id, v.recetaId, v.delta && Object.keys(v.delta.sobrescribe)]), [['p-granola', 'clasica', null], ['p-granola', 'miel', ['6334']]]);
  const e = await m.pedir('GET', '/productos/p-miel/insumos/propuesta');
  assert.deepStrictEqual(e.variedades.map(v => v.id).sort(), ['p-miel', 'p-miel2']);
  assert.strictEqual(m.crudo(), antes);
}));

test('GET codigos suma catalogo y minutos; PUT codigos conserva minutos previos y copia a los nuevos', conM(async (m) => {
  const b = await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: 'g0', catalogo: CAT, minutosDefault: 3 });
  const g = await m.pedir('GET', '/productos/p-granola/codigos?recetaId=clasica');
  assert.deepStrictEqual([g.catalogo.length, g.catalogo[0].nombre, g.catalogo[0].origen, g.minutos], [2, 'ENVASE', 'heredado', 3]);
  assert.strictEqual(g.codigos[0].minutosPorUnidad, 2);
  const p = await m.pedir('PUT', '/productos/p-granola/codigos', { actualizado: b.actualizado, recetaId: 'clasica',
    codigos: [{ plu: '6319', kgPorUnidad: 0.5, insumos: [{ plu: '6334', cantidad: 1, rol: 'envase' }], minutosPorUnidad: 99 }, { plu: '6321', kgPorUnidad: 2 }] });
  assert.strictEqual(p.status, 200);
  assert.deepStrictEqual([p.minutos, p.catalogo.length], [3, 2]);
  const pres = m.archivo().productos['p-granola'].presentaciones;
  assert.deepStrictEqual([pres['6319'].minutosPorUnidad, pres['6321'].minutosPorUnidad], [2, 3]);
}));

test('el catálogo no mueve costos: códigos y costo por PLU idénticos tras base + variedad', conM(async (m) => {
  const costos = async () => Object.fromEntries((await m.lista('/productos')).find(f => f.id === 'p-granola').exportables.map(e => [e.plu, e.costoTotal]));
  const c0 = await costos();
  const pres0 = m.archivo().productos['p-granola'].presentaciones;
  const b = await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: 'g0', catalogo: CAT, minutosDefault: 10 });
  await m.pedir('PUT', '/productos/p-granola/insumos/variedad', { recetaId: 'miel', actualizado: b.actualizado, delta: { sobrescribe: { 6334: { cantidad: 7 } } } });
  assert.deepStrictEqual(m.archivo().productos['p-granola'].presentaciones, pres0);
  assert.ok(Object.values(c0).every(v => typeof v === 'number'));
  assert.deepStrictEqual(await costos(), c0);
}));

test('aplicar insumo Con receta: simulación no escribe; confirmar todo o nada; alcance producto omite las que sobrescriben', conM(async (m) => {
  const b = await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: 'g0', catalogo: [{ plu: '6334', cantidad: 1.5, rol: 'envase' }, CAT[1]], minutosDefault: 3 });
  const v = await m.pedir('PUT', '/productos/p-granola/insumos/variedad', { recetaId: 'miel', actualizado: b.actualizado, delta: { sobrescribe: { 6334: { cantidad: 2 } } } });
  const antes = m.crudo();
  const s = await m.pedir('POST', '/productos/p-granola/insumos/aplicar', { que: 'insumo', plu: '6334', alcance: 'producto', confirmar: false });
  assert.strictEqual(s.status, 200);
  assert.deepStrictEqual([s.simulacion, s.codigos], [true, 1]);
  assert.deepStrictEqual(s.cambios.map(c => [c.productoId, c.recetaId, c.plu, c.antes.cantidad, c.despues.cantidad]), [['p-granola', 'clasica', '6319', 1, 1.5]]);
  assert.ok(s.cambios[0].costoDespues > s.cambios[0].costoAntes);
  assert.deepStrictEqual(s.omitidos, [{ id: 'p-granola', recetaId: 'miel', motivo: 'sobrescribe este insumo' }]);
  assert.strictEqual(m.crudo(), antes);
  // Sello viejo → 409 con productoId, sin escribir.
  const x = await m.pedir('POST', '/productos/p-granola/insumos/aplicar', { que: 'insumo', plu: '6334', alcance: 'producto', confirmar: true, actualizados: { 'p-granola': 'g0' } });
  assert.deepStrictEqual([x.status, x.productoId, x.actualizado], [409, 'p-granola', v.actualizado]);
  assert.strictEqual(m.crudo(), antes);
  const ok = await m.pedir('POST', '/productos/p-granola/insumos/aplicar', { que: 'insumo', plu: '6334', alcance: 'producto', confirmar: true, actualizados: { 'p-granola': v.actualizado } });
  assert.deepStrictEqual([ok.simulacion, ok.codigos, ok.guardados.map(g => g.productoId)], [false, 1, ['p-granola']]);
  const pres = m.archivo().productos['p-granola'].presentaciones;
  assert.deepStrictEqual(pres['6319'].insumos, [{ plu: '6334', cantidad: 1.5, rol: 'envase' }]);
  assert.ok(pres['6319'].validado); // se conserva
  assert.deepStrictEqual(pres['6320'].insumos[0], { plu: '6334', cantidad: 2, rol: 'envase' }); // omitida: intacta
  // Alcance variedad sobre la que sobrescribe: copia su efectivo (sin cambios acá: ya tiene 2).
  const sv = await m.pedir('POST', '/productos/p-granola/insumos/aplicar', { que: 'insumo', plu: '6334', alcance: 'variedad', recetaId: 'miel' });
  assert.deepStrictEqual([sv.codigos, sv.omitidos], [0, []]);
  // Errores de entrada (200).
  assert.match((await m.pedir('POST', '/productos/p-granola/insumos/aplicar', { que: 'x', alcance: 'producto' })).error, /que/);
  assert.match((await m.pedir('POST', '/productos/p-granola/insumos/aplicar', { que: 'insumo', plu: '6334', alcance: 'variedad' })).error, /recetaId/);
  assert.match((await m.pedir('POST', '/productos/p-granola/insumos/aplicar', { que: 'insumo', plu: '6334', alcance: 'producto', campos: ['x'] })).error, /campos/);
}));

test('aplicar minutos y 503 en la simulación', conM(async (m) => {
  const b = await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: 'g0', catalogo: [], minutosDefault: 5 });
  const s = await m.pedir('POST', '/productos/p-granola/insumos/aplicar', { que: 'minutos', alcance: 'variedad', recetaId: 'clasica' });
  assert.deepStrictEqual(s.cambios.map(c => [c.plu, c.antes.minutos, c.despues.minutos]), [['6319', 2, 5]]);
  m.estado.sigaCaido = true;
  const antes = m.crudo();
  assert.strictEqual((await m.pedir('POST', '/productos/p-granola/insumos/aplicar', { que: 'minutos', alcance: 'producto' })).status, 503);
  m.estado.sigaCaido = false;
  const c = await m.pedir('POST', '/productos/p-granola/insumos/aplicar', { que: 'minutos', alcance: 'producto', confirmar: true, actualizados: { 'p-granola': b.actualizado } });
  assert.strictEqual(c.codigos, 2);
  assert.notStrictEqual(m.crudo(), antes);
  const pres = m.archivo().productos['p-granola'].presentaciones;
  assert.deepStrictEqual([pres['6319'].minutosPorUnidad, pres['6320'].minutosPorUnidad], [5, 5]);
}));

test('aplicar Envasado por familia: varios productos, todo o nada con un sello viejo', conM(async (m) => {
  await m.pedir('PUT', '/productos/p-miel/insumos/base', { actualizado: '', catalogo: [{ plu: '6334', cantidad: 2, rol: 'envase' }], minutosDefault: null });
  const s = await m.pedir('POST', '/productos/p-miel/insumos/aplicar', { que: 'insumo', plu: '6334', alcance: 'producto' });
  assert.deepStrictEqual(s.cambios.map(c => [c.productoId, c.plu, c.antes.cantidad, c.despues.cantidad, c.despues.rol]).sort(), [['p-miel', '901', 1, 2, 'envase'], ['p-miel2', '902', 3, 2, 'envase']]);
  const antes = m.crudo();
  const x = await m.pedir('POST', '/productos/p-miel/insumos/aplicar', { que: 'insumo', plu: '6334', alcance: 'producto', confirmar: true, actualizados: { 'p-miel': 'm0', 'p-miel2': 'viejo' } });
  assert.deepStrictEqual([x.status, x.productoId], [409, 'p-miel2']);
  assert.strictEqual(m.crudo(), antes);
  assert.match((await m.pedir('POST', '/productos/p-miel/insumos/aplicar', { que: 'insumo', plu: '6334', alcance: 'producto', confirmar: true, actualizados: { 'p-miel': 'm0' } })).error, /p-miel2/);
  const ok = await m.pedir('POST', '/productos/p-miel/insumos/aplicar', { que: 'insumo', plu: '6334', alcance: 'producto', confirmar: true, actualizados: { 'p-miel': 'm0', 'p-miel2': 'n0' } });
  assert.deepStrictEqual(ok.guardados.map(g => g.productoId).sort(), ['p-miel', 'p-miel2']);
  const d = m.archivo();
  assert.deepStrictEqual([d.productos['p-miel'].presentaciones['901'].componentes, d.productos['p-miel2'].presentaciones['902'].componentes], [[{ plu: '6334', cantidad: 2, rol: 'envase' }], [{ plu: '6334', cantidad: 2, rol: 'envase' }]]);
  // Alcance variedad en Envasado = sólo ese producto.
  const sv = await m.pedir('POST', '/productos/p-miel/insumos/aplicar', { que: 'insumo', plu: '6334', alcance: 'variedad' });
  assert.deepStrictEqual([sv.codigos, sv.omitidos], [0, []]);
}));

// ── QA 2026-11-24: bordes de entrada y mudanza del catálogo de familia ──
test('QA: plu inválido/inyectado en aplicar y catálogo de más de 100 ítems → error 200 sin escribir', conM(async (m) => {
  const antes = m.crudo();
  for (const plu of ["6334' OR 1=1--", '', null, '12a', '../x']) {
    const r = await m.pedir('POST', '/productos/p-granola/insumos/aplicar', { que: 'insumo', plu, alcance: 'producto' });
    assert.strictEqual(r.status, 200); assert.match(r.error, /plu/);
  }
  const grande = Array.from({ length: 101 }, (_, i) => ({ plu: String(1000 + i), cantidad: 1 }));
  const g = await m.pedir('PUT', '/productos/p-granola/insumos/base', { actualizado: 'g0', catalogo: grande });
  assert.strictEqual(g.status, 200); assert.ok(g.error);
  const sinSello = await m.pedir('PUT', '/productos/p-granola/insumos/base', { catalogo: CAT });
  assert.match(sinSello.error, /actualizado/);
  assert.strictEqual(m.crudo(), antes);
}));

test('QA: conFamiliaRenombrada muda el catálogo; conEntradaFamilia({}) lo borra (y variantes de mayúsculas)', () => {
  const produccion = require('../lib/precios_produccion');
  const fam = { Miel: { costoKg: 50, catalogoInsumos: [{ plu: '1', cantidad: 1 }], minutosDefault: 2, actualizado: 't' } };
  assert.deepStrictEqual(produccion.conFamiliaRenombrada(fam, 'Miel', 'Miel Pura'), { 'Miel Pura': fam.Miel });
  const sinCosto = { miel: { catalogoInsumos: [{ plu: '1', cantidad: 1 }] } };
  assert.deepStrictEqual(Object.keys(produccion.conFamiliaRenombrada(sinCosto, 'MIEL', 'Otra')), ['Otra']);
  assert.deepStrictEqual(produccion.conEntradaFamilia(fam, 'MIEL', {}), {});
  assert.deepStrictEqual(produccion.conCostoFamilia(fam, 'Miel', null).Miel.catalogoInsumos, fam.Miel.catalogoInsumos);
});
