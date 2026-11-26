'use strict';
// Costos compartidos + MO y máquinas en recetas y familias de Producción v2 (spec docs/specs/prod2_mo_maquinas.md):
// costoTiempos y su suma al costo, validación, migración (copia en tmp), bloqueo de borrado de máquinas, ruta compartidos y
// permisos, P.ui.tiempos del front (vm) y paridad front/back. Sin SIGA ni data/ reales.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');
const { costoTiempos, costoReceta, costoFamilia, catalogoEquipos, KG_FAMILIA } = require('../lib/prod2_costeo');
const { validarReceta, validarFamilia } = require('../lib/prod2_modelo');
const CC = require('../lib/precios_costos_compartidos');
const CF = require('../lib/precios_config_fraccionado');
const FC = require('../lib/precios_fraccionado_costo');
const { costoFraccionadoPorKg } = require('../lib/prod2_fraccionado');
const { main: migrar } = require('../scripts/migrar_costos_compartidos');
const permisos = require('../lib/precios_permisos');
const crearRutasProd2 = require('../routes/rutas_prod2');
const { crearStore } = require('../lib/prod2_store');

// Caso de la spec: 1 kW, 200 $/kWh, máquina 4000 $/h, MO 9000 $/h.
const MAQS = [{ id: 'mez', nombre: 'Mezcladora', costoHora: 4000, consumoKwhHora: 1 }, { id: 'sel', nombre: 'Selladora', costoHora: 1000 }];
const CF_OK = CC.fraccionadoConCompartidos({ compartidos: { costoHora: 9000, valorEnergiaKwh: 200 }, fraccionado: { maquinas: MAQS } });
const RECETA = { nombre: 'Granola', rindeKg: 50, mermaPct: 0, ingredientes: [{ plu: '100', cantidad: 5, unidad: 'kg' }], insumos: [], costosIndirectos: [] };
const costoDe = () => 10; // 5 kg × 10 = 50 por lote → 1 $/kg

// ── costoTiempos y suma al costo ──
test('costoTiempos receta (caso de la spec): MO 2 h × 9000 ÷ 50 = 360 $/kg; máquina (200 + 4000) ÷ 50 = 84 $/kg; suman al costoKg', () => {
  const r = costoReceta({ ...RECETA, manoObraHoras: 2, tiemposMaquina: [{ maquinaId: 'mez', horas: 1 }] }, costoDe, CF_OK);
  assert.deepStrictEqual(r.manoObra, { horas: 2, costoHora: 9000, importe: 18000, importeKg: 360 });
  assert.deepStrictEqual(r.tiemposMaquina, [{ maquinaId: 'mez', nombre: 'Mezcladora', horas: 1, consumoKwhHora: 1, energia: 200, maquina: 4000, importe: 4200, importeKg: 84 }]);
  assert.deepStrictEqual([r.manoObraKg, r.maquinasKg, r.avisos, r.costoKg], [360, 84, [], 1 + 360 + 84]);
  assert.ok(!('crudoKg' in r));
  // con merma: kg netos 40 → todo ÷ 40
  const m = costoReceta({ ...RECETA, mermaPct: 20, manoObraHoras: 2, tiemposMaquina: [] }, costoDe, CF_OK);
  assert.deepStrictEqual([m.kgNetos, m.manoObraKg, m.costoKg], [40, 450, 1.25 + 450]);
});

test('costoTiempos familia: horas cada 100 kg → costo ÷ 100 y se suma a base + envasado', () => {
  assert.strictEqual(KG_FAMILIA, 100);
  const fam = { pluBase: '900', costoBaseManual: 1000, costosEnvasado: [{ concepto: 'Luz', importe: 10 }], manoObraHoras: 1, tiemposMaquina: [{ maquinaId: 'mez', horas: 0.5 }] };
  const f = costoFamilia(fam, () => null, CF_OK);
  assert.deepStrictEqual([f.manoObraKg, f.maquinasKg, f.costoKg], [90, 21, 1000 + 90 + 21 + 10]);
  assert.deepStrictEqual(f.tiemposMaquina[0], { maquinaId: 'mez', nombre: 'Mezcladora', horas: 0.5, consumoKwhHora: 1, energia: 100, maquina: 2000, importe: 2100, importeKg: 21 });
  assert.strictEqual(costoFamilia({ ...fam, costoBaseManual: null }, () => null, CF_OK).costoKg, null); // sin base sigue null
});

test('costoTiempos: horas 0, vacías o ausentes → sin línea y costoKg igual al de hoy (también sin cf)', () => {
  const base = costoReceta(RECETA, costoDe).costoKg;
  for (const t of [{}, { manoObraHoras: 0, tiemposMaquina: [{ maquinaId: 'mez', horas: 0 }] }, { manoObraHoras: '', tiemposMaquina: [{ maquinaId: 'mez', horas: '' }] }, { manoObraHoras: null, tiemposMaquina: null }, { manoObraHoras: -3 }]) {
    const r = costoReceta({ ...RECETA, ...t }, costoDe, CF_OK);
    assert.deepStrictEqual([r.manoObra, r.tiemposMaquina, r.manoObraKg, r.maquinasKg, r.avisos, r.costoKg], [null, [], 0, 0, [], base], JSON.stringify(t));
  }
  assert.deepStrictEqual(costoTiempos({ manoObraHoras: 2 }, 0, CF_OK).manoObraKg, 0); // kg 0: no divide por cero
  assert.strictEqual(costoReceta({ ...RECETA, rindeKg: 0, manoObraHoras: 2 }, costoDe, CF_OK).costoKg, null);
});

test('costoTiempos avisos: costoHora, valorEnergia, sinConsumo:<id>, maquinaInexistente:<id>; esa parte suma 0 y no bloquea', () => {
  const sinComp = CC.fraccionadoConCompartidos({ fraccionado: { maquinas: MAQS } });
  const t = costoTiempos({ manoObraHoras: 2, tiemposMaquina: [{ maquinaId: 'mez', horas: 1 }, { maquinaId: 'sel', horas: 1 }, { maquinaId: 'borrada', horas: 1 }] }, 50, sinComp);
  assert.deepStrictEqual(t.avisos, ['costoHora', 'valorEnergia', 'sinConsumo:sel', 'maquinaInexistente:borrada']);
  assert.deepStrictEqual(t.manoObra, { horas: 2, costoHora: null, importe: 0, importeKg: 0 });
  assert.deepStrictEqual(t.tiemposMaquina.map(m => [m.maquinaId, m.energia, m.maquina, m.importe]), [['mez', 0, 4000, 4000], ['sel', 0, 1000, 1000], ['borrada', 0, 0, 0]]);
  assert.strictEqual(t.tiemposMaquina[2].nombre, null);
  assert.strictEqual(t.maquinasKg, 100); // (4000 + 1000) ÷ 50
  // aviso único aunque se repita la causa; energía 0 es un valor (sin aviso)
  const cero = CC.fraccionadoConCompartidos({ compartidos: { costoHora: 0, valorEnergiaKwh: 0 }, fraccionado: { maquinas: [...MAQS, { id: 'mez2', nombre: 'M2', costoHora: 1, consumoKwhHora: 3 }] } });
  assert.deepStrictEqual(costoTiempos({ manoObraHoras: 1, tiemposMaquina: [{ maquinaId: 'mez', horas: 1 }, { maquinaId: 'mez2', horas: 1 }] }, 10, cero).avisos, []);
  assert.deepStrictEqual(costoTiempos({ tiemposMaquina: [{ maquinaId: 'mez', horas: 1 }, { maquinaId: 'mez', horas: 2 }] }, 10, sinComp).avisos, ['valorEnergia']); // repetida en datos viejos: un aviso
});

// ── validación ──
test('validarReceta/validarFamilia: manoObraHoras y maquinas normalizadas; 0 o vacío = sin concepto', () => {
  const r = validarReceta({ ...RECETA, manoObraHoras: '2.5', tiemposMaquina: [{ maquinaId: ' mez ', horas: '1' }, { maquinaId: 'sel', horas: 0 }, { maquinaId: 'x', horas: '' }] });
  assert.deepStrictEqual([r.manoObraHoras, r.tiemposMaquina], [2.5, [{ maquinaId: 'mez', horas: 1 }]]);
  for (const v of [0, '', null, undefined]) assert.strictEqual(validarReceta({ ...RECETA, manoObraHoras: v }).manoObraHoras, null, String(v));
  assert.deepStrictEqual(validarReceta(RECETA).tiemposMaquina, []);
  const f = validarFamilia({ nombre: 'Miel', pluBase: '900', manoObraHoras: 1, tiemposMaquina: [{ maquinaId: 'mez', horas: 2 }] }, { maquinas: MAQS });
  assert.deepStrictEqual([f.manoObraHoras, f.tiemposMaquina], [1, [{ maquinaId: 'mez', horas: 2 }]]);
});

test('validación de horas y máquinas: repetida (aun con 0 h), inexistente, negativa, sin id, no-lista y más de 30 → error', () => {
  const casos = [
    [{ tiemposMaquina: [{ maquinaId: 'mez', horas: 1 }, { maquinaId: 'mez', horas: 0 }] }, /mez repetida/],
    [{ tiemposMaquina: [{ maquinaId: 'nope', horas: 1 }] }, /nope no existe/],
    [{ tiemposMaquina: [{ maquinaId: 'mez', horas: -1 }] }, /Máquina 1: horas debe ser un número >= 0/],
    [{ tiemposMaquina: [{ maquinaId: 'mez', horas: 'abc' }] }, /horas debe ser/],
    [{ manoObraHoras: -2 }, /Mano de obra: horas debe ser/],
    [{ manoObraHoras: 'x' }, /Mano de obra: horas debe ser/],
    [{ tiemposMaquina: [{ horas: 1 }] }, /Máquina 1: elegí la máquina/],
    [{ tiemposMaquina: [null] }, /Máquina 1: elegí la máquina/],
    [{ tiemposMaquina: 'mez' }, /debe ser una lista/],
    [{ tiemposMaquina: Array.from({ length: 31 }, (_, i) => ({ maquinaId: `m${i}`, horas: 1 })) }, /máximo 30/],
  ];
  for (const [extra, re] of casos) {
    assert.throws(() => validarReceta({ ...RECETA, ...extra }, { maquinas: MAQS }), re, JSON.stringify(extra).slice(0, 60));
    assert.throws(() => validarFamilia({ nombre: 'Miel', pluBase: '900', ...extra }, { maquinas: MAQS }), re);
  }
  // 30 justas valen (sin catálogo no se chequea existencia)
  assert.strictEqual(validarReceta({ ...RECETA, tiemposMaquina: Array.from({ length: 30 }, (_, i) => ({ maquinaId: `m${i}`, horas: 1 })) }).tiemposMaquina.length, 30);
});

// ── migración ──
function copia(costeo) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrar-comp-'));
  const ruta = path.join(dir, 'costeo.json');
  fs.writeFileSync(ruta, JSON.stringify(costeo));
  return { ruta, leer: () => JSON.parse(fs.readFileSync(ruta, 'utf8')), bak: `${ruta}.bak-costos-compartidos` };
}

test('migración: toma MO y energía de Fraccionado, borra la raíz costoHora y las de fraccionado, deja backup y es idempotente', () => {
  const original = { costoHora: 8268, ivaVentaPct: 21, fraccionado: { costoHora: 9500, valorEnergiaKwh: 150, maquinas: MAQS } };
  const c = copia(original);
  assert.match(migrar(c.ruta), /^migrado: compartidos, -costoHora, -fraccionado.costoHora, -fraccionado.valorEnergiaKwh/);
  const d = c.leer();
  assert.deepStrictEqual(d.compartidos, { costoHora: 9500, valorEnergiaKwh: 150 }); // el de Fraccionado, no el 8268 de la raíz
  assert.deepStrictEqual(['costoHora' in d, 'costoHora' in d.fraccionado, 'valorEnergiaKwh' in d.fraccionado, d.ivaVentaPct, d.fraccionado.maquinas], [false, false, false, 21, MAQS]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(c.bak, 'utf8')), original);
  const despues = fs.readFileSync(c.ruta, 'utf8');
  assert.strictEqual(migrar(c.ruta), 'ya migrado: sin cambios');
  assert.strictEqual(fs.readFileSync(c.ruta, 'utf8'), despues);
  assert.ok(!fs.existsSync(`${c.ruta}.tmp`));
});

test('migración: fallback 9000/200; no pisa compartidos ni un backup existente; JSON roto o archivo ausente tiran sin escribir', () => {
  const sinValores = copia({ fraccionado: { costoHora: null, valorEnergiaKwh: -1 } });
  migrar(sinValores.ruta);
  assert.deepStrictEqual(sinValores.leer().compartidos, { costoHora: 9000, valorEnergiaKwh: 200 });
  const sinFracc = copia({ costoHora: 8268 });
  migrar(sinFracc.ruta);
  assert.deepStrictEqual([sinFracc.leer().compartidos, 'fraccionado' in sinFracc.leer()], [{ costoHora: 9000, valorEnergiaKwh: 200 }, false]);
  const ya = copia({ compartidos: { costoHora: 1, valorEnergiaKwh: 2 }, fraccionado: { costoHora: 3 } });
  fs.writeFileSync(ya.bak, 'ORIGINAL');
  migrar(ya.ruta);
  assert.deepStrictEqual([ya.leer().compartidos, 'costoHora' in ya.leer().fraccionado, fs.readFileSync(ya.bak, 'utf8')], [{ costoHora: 1, valorEnergiaKwh: 2 }, false, 'ORIGINAL']);
  const roto = copia({});
  fs.writeFileSync(roto.ruta, '{roto');
  assert.throws(() => migrar(roto.ruta), SyntaxError);
  assert.deepStrictEqual([fs.readFileSync(roto.ruta, 'utf8'), fs.existsSync(roto.bak)], ['{roto', false]);
  assert.throws(() => migrar(path.join(os.tmpdir(), 'no-existe-costeo-xyz.json')), /no existe/);
  assert.strictEqual(CC.migrarCostosCompartidos({ compartidos: {} }), null);
});

test('compartidosDe: sin compartidos (reinicio antes de migrar) usa MO y energía de fraccionado; con compartidos, solo esos', () => {
  assert.deepStrictEqual(CC.compartidosDe({ fraccionado: { costoHora: 9500, valorEnergiaKwh: 150 } }), { costoHora: 9500, valorEnergiaKwh: 150 });
  assert.deepStrictEqual(CC.compartidosDe({ compartidos: { costoHora: 1 }, fraccionado: { costoHora: 9500, valorEnergiaKwh: 150 } }), { costoHora: 1, valorEnergiaKwh: null });
  assert.deepStrictEqual(CC.compartidosDe({}), { costoHora: null, valorEnergiaKwh: null });
});

// ── bloqueo de borrado de máquinas ──
const DUENOS = { recetas: [{ id: 'r1', nombre: 'Granola', tiemposMaquina: [{ maquinaId: 'mez', horas: 1 }] }, { id: 'r2', nombre: 'Barra', tiemposMaquina: [{ maquinaId: 'mez', horas: 2 }] }],
  familias: [{ id: 'f1', nombre: 'Miel', tiemposMaquina: [{ maquinaId: 'sel', horas: 1 }] }] };

test('usosMaquinas suma recetas y familias por nombre; validarMaquinas no deja borrar la usada y dice quién', () => {
  assert.deepStrictEqual(CF.usosMaquinas({}, [], DUENOS), { mez: { graneles: 0, recetas: ['Granola', 'Barra'] }, sel: { graneles: 0, familias: ['Miel'] } });
  assert.deepStrictEqual(CF.usosMaquinas({}, [], { recetas: [{ id: 'r9', tiemposMaquina: [{ maquinaId: 'mez' }, { maquinaId: 'mez' }] }] }), { mez: { graneles: 0, recetas: ['r9'] } }); // sin nombre → id, sin duplicar
  const prev = { maquinas: MAQS };
  assert.throws(() => CF.validarMaquinas({ maquinas: [MAQS[1]] }, prev, [], DUENOS), /La máquina Mezcladora la usan las recetas Granola, Barra: asignales otra/);
  assert.throws(() => CF.validarMaquinas({ maquinas: [MAQS[0]] }, prev, [], DUENOS), /La máquina Selladora la usan la familia Miel/);
  assert.deepStrictEqual(CF.validarMaquinas({ maquinas: MAQS }, prev, [], DUENOS).maquinas.map(m => m.id), ['mez', 'sel']);
  assert.deepStrictEqual(CF.validarMaquinas({ maquinas: [MAQS[1]] }, prev, [], { recetas: [], familias: DUENOS.familias }).maquinas.map(m => m.id), ['sel']);
});

function appFracc(costeo, duenos) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maq-borrar-'));
  const archivo = path.join(dir, 'costeo.json');
  fs.writeFileSync(archivo, JSON.stringify(costeo));
  const leerJSON = (p, def) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : def);
  const guardarJSON = (p, d) => fs.writeFileSync(p, JSON.stringify(d));
  const apiRoute = fn => async (req, res) => { try { res.json(await fn(req)); } catch (err) { res.status(500).json({ error: err.message }); } };
  const app = express();
  app.use(express.json());
  app.use(require('../routes/rutas_precios_fraccionado')({ apiRoute, query: async () => [], leerJSON, guardarJSON, DATA_DIR: dir, LISTA_PRECIOS_VENTA: 0,
    FORMULA_ACTIVA_SQL: '1=1', SIN_FORMULA_GENERICO_SQL: '1=1', codigosProd2: () => [], duenosProd2: () => duenos, plusProd2: () => new Set() }));
  return { app, leer: () => JSON.parse(fs.readFileSync(archivo, 'utf8')) };
}
async function escuchar(app) {
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const pedir = async (metodo, url, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method: metodo, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { pedir, cerrar: () => server.close() };
}

test('HTTP: PUT maquinas sin la usada por receta/familia → error y no escribe; GET la muestra con sus usos', async () => {
  const { app, leer } = appFracc({ compartidos: { costoHora: 9000, valorEnergiaKwh: 200 }, fraccionado: { maquinas: MAQS } }, DUENOS);
  const t = await escuchar(app);
  try {
    const g = (await t.pedir('GET', '/api/precios/config/esquema/fraccionado')).body;
    assert.deepStrictEqual(g.maquinas.map(m => m.usos), [{ graneles: 0, recetas: ['Granola', 'Barra'] }, { graneles: 0, familias: ['Miel'] }]);
    assert.deepStrictEqual(g.compartidos, { costoHora: 9000, valorEnergiaKwh: 200 });
    const r = await t.pedir('PUT', '/api/precios/config/esquema/fraccionado/maquinas', { maquinas: [MAQS[1]] });
    assert.match(r.body.error, /Mezcladora la usan las recetas Granola, Barra/);
    assert.deepStrictEqual(leer().fraccionado.maquinas, MAQS);
  } finally { t.cerrar(); }
});

// ── ruta compartidos: permisos ──
test('permisos: PUT compartidos es ruta de configuración (403 sin precios-config); la vieja costo-hora ya no existe', async () => {
  for (const r of ['/api/precios/config/esquema/compartidos', '/API/Precios/config/esquema/compartidos?tipo=fraccionado']) assert.ok(permisos.esRutaConfig(r.split('?')[0]), r);
  const guard = permisos.crearGuardPrecios({ tienePermiso: (u, ref) => !!u && u.permisos.includes(ref) });
  const correr = user => { const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; let paso = false;
    guard({ path: '/api/precios/config/esquema/compartidos', session: { user } }, res, () => { paso = true; }); return [res.code, paso]; };
  assert.deepStrictEqual(correr(null), [403, false]);
  assert.deepStrictEqual(correr({ permisos: [] }), [403, false]);
  assert.deepStrictEqual(correr({ permisos: ['precios-config'] }), [200, true]);
  const src = fs.readFileSync(path.join(__dirname, '../routes/rutas_precios_esquema.js'), 'utf8');
  assert.doesNotMatch(src, /costo-hora/);
});

// Sin precios-config, guardPrecios saca la clave 'maquinas' (CLAVES_OCULTAS) de toda respuesta de /api/precios: por eso las
// horas viajan como tiemposMaquina (receta, familia y desglose) y el catálogo como catalogoEquipos (solo id y nombre).
test('sin precios-config la receta v2 conserva tiemposMaquina, su desglose y el catálogo sin costos', () => {
  const receta = { id: 'r1', nombre: 'Granola', manoObraHoras: 2, tiemposMaquina: [{ maquinaId: 'mez', horas: 1 }],
    costeo: { tiemposMaquina: [{ maquinaId: 'mez', importe: 4200 }], maquinasKg: 84 }, catalogoEquipos: [{ id: 'mez', nombre: 'Mezcladora' }] };
  assert.deepStrictEqual(permisos.sinClavesOcultas(receta), receta);
  assert.deepStrictEqual(catalogoEquipos(CF_OK), [{ id: 'mez', nombre: 'Mezcladora' }, { id: 'sel', nombre: 'Selladora' }]);
});

// ── rutas prod2: validación con el catálogo y costeo ──
async function montarProd2(cf = () => CF_OK) {
  const store = crearStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prod2mo-')), 'produccion_v2.json'));
  const app = express();
  app.use(express.json());
  app.use(crearRutasProd2({ store, plusV2: () => new Set(), costeoFraccionado: cf, plusEnSiga: async plus => new Set(plus), nombresSiga: async () => new Map(),
    costosMP: async plus => new Map(plus.map(p => [p, { costo: p === '900' ? 1000 : 10, fuente: 'mock', porActualizar: false }])), vinculosSiga: async () => ({ vinculos: [] }) }));
  return escuchar(app);
}

test('HTTP prod2: receta y familia con horas → costo con MO y máquinas; máquina inexistente o repetida → 400', async () => {
  const t = await montarProd2();
  try {
    const R = '/api/precios/prod2/recetas';
    const alta = await t.pedir('POST', R, { ...RECETA, manoObraHoras: 2, tiemposMaquina: [{ maquinaId: 'mez', horas: 1 }] });
    assert.strictEqual(alta.status, 200);
    const det = (await t.pedir('GET', `${R}/${alta.body.id}`)).body;
    assert.deepStrictEqual([det.manoObraHoras, det.costeo.manoObraKg, det.costeo.maquinasKg, det.costeo.costoKg], [2, 360, 84, 445]);
    const CAT = [{ id: 'mez', nombre: 'Mezcladora' }, { id: 'sel', nombre: 'Selladora' }];
    assert.deepStrictEqual([det.tiemposMaquina, det.costeo.tiemposMaquina.length, det.catalogoEquipos], [[{ maquinaId: 'mez', horas: 1 }], 1, CAT]);
    assert.deepStrictEqual((await t.pedir('GET', R)).body.map(r => r.catalogoEquipos), [CAT]);
    assert.strictEqual((await t.pedir('POST', R, { ...RECETA, tiemposMaquina: [{ maquinaId: 'nope', horas: 1 }] })).status, 400);
    assert.strictEqual((await t.pedir('POST', R, { ...RECETA, tiemposMaquina: [{ maquinaId: 'mez', horas: 1 }, { maquinaId: 'mez', horas: 2 }] })).status, 400);
    const F = '/api/precios/prod2/familias';
    const fam = await t.pedir('POST', F, { nombre: 'Miel', pluBase: '900', costosEnvasado: [], manoObraHoras: 1, tiemposMaquina: [{ maquinaId: 'mez', horas: 0.5 }] });
    assert.strictEqual(fam.status, 200);
    const fd = (await t.pedir('GET', `${F}/${fam.body.id}`)).body;
    assert.deepStrictEqual([fd.costeo.manoObraKg, fd.costeo.maquinasKg, fd.costeo.costoKg], [90, 21, 1111]);
    assert.deepStrictEqual([fd.catalogoEquipos, (await t.pedir('GET', F)).body.map(f => f.catalogoEquipos)], [CAT, [CAT]]);
    assert.strictEqual((await t.pedir('POST', F, { nombre: 'X', pluBase: '900', tiemposMaquina: [{ maquinaId: 'nope', horas: 1 }] })).status, 400);
  } finally { t.cerrar(); }
});

// Guard real (server.js monta guardPrecios antes de los routers de precios) y sesión según `quien.user`: con y sin precios-config
// el GET de receta y familia trae tiemposMaquina, costeo.tiemposMaquina y catalogoEquipos; el ida y vuelta GET → PUT de un
// usuario sin permiso no pisa las horas (regresión H1: con la clave `maquinas` el guard las borraba y el PUT las vaciaba).
test('HTTP prod2 con guardPrecios: con y sin precios-config llegan las horas y el catálogo; el PUT sin permiso no pisa tiemposMaquina', async () => {
  const quien = { user: { permisos: ['precios-config'] } };
  const store = crearStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prod2guard-')), 'produccion_v2.json'));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { user: quien.user }; next(); });
  app.use(permisos.crearGuardPrecios({ tienePermiso: (u, ref) => !!u && u.permisos.includes(ref) }));
  app.use(crearRutasProd2({ store, plusV2: () => new Set(), costeoFraccionado: () => CF_OK, plusEnSiga: async plus => new Set(plus), nombresSiga: async () => new Map(),
    costosMP: async plus => new Map(plus.map(p => [p, { costo: p === '900' ? 1000 : 10, fuente: 'mock', porActualizar: false }])), vinculosSiga: async () => ({ vinculos: [] }) }));
  const t = await escuchar(app);
  const CAT = [{ id: 'mez', nombre: 'Mezcladora' }, { id: 'sel', nombre: 'Selladora' }];
  const TM = [{ maquinaId: 'mez', horas: 1 }];
  try {
    const R = '/api/precios/prod2/recetas', F = '/api/precios/prod2/familias';
    const rid = (await t.pedir('POST', R, { ...RECETA, manoObraHoras: 2, tiemposMaquina: TM })).body.id;
    const fid = (await t.pedir('POST', F, { nombre: 'Miel', pluBase: '900', costosEnvasado: [], manoObraHoras: 1, tiemposMaquina: TM })).body.id;
    for (const user of [{ permisos: ['precios-config'] }, { permisos: [] }, null]) {
      quien.user = user;
      for (const url of [`${R}/${rid}`, `${F}/${fid}`]) {
        const d = await t.pedir('GET', url);
        const caso = `${url} ${JSON.stringify(user)}`;
        assert.strictEqual(d.status, 200, caso);
        assert.deepStrictEqual([d.body.tiemposMaquina, d.body.costeo.tiemposMaquina.map(m => m.maquinaId), d.body.catalogoEquipos], [TM, ['mez'], CAT], caso);
        assert.ok(d.body.costeo.maquinasKg > 0 && !('maquinas' in d.body), caso);
      }
      for (const url of [R, F]) assert.deepStrictEqual((await t.pedir('GET', url)).body.map(x => [x.tiemposMaquina, x.catalogoEquipos]), [[TM, CAT]], `${url} listado`);
    }
    quien.user = { permisos: [] };
    for (const [url, tipo] of [[`${R}/${rid}`, 'recetas'], [`${F}/${fid}`, 'familias']]) {
      const { costeo, catalogoEquipos: _c, ...cuerpo } = (await t.pedir('GET', url)).body;
      const put = await t.pedir('PUT', url, { ...cuerpo, nombre: `${cuerpo.nombre} 2` });
      assert.strictEqual(put.status, 200, url);
      const guardado = (await store.leer())[tipo].find(x => x.id === url.split('/').pop());
      assert.deepStrictEqual([guardado.nombre.endsWith(' 2'), guardado.tiemposMaquina, guardado.manoObraHoras > 0], [true, TM, true], url);
    }
  } finally { t.cerrar(); }
});

// ── (d) fraccionado por unidad: mismo resultado leyendo compartidos ──
test('fraccionado de Fraccionado y del código v2: mismo costo con MO/energía en fraccionado (antes) o en compartidos (después de migrar)', () => {
  const antes = { costoHora: 9000, valorEnergiaKwh: 200, subrubros: { 7: { minKg: 2 } }, costoBobinaKg: 5000, envasePorPeso: { 500: { bobinaG: 4 } },
    maquinas: [{ id: 'env', nombre: 'Envasadora', costoHora: 3000, consumoKwhHora: 2.5 }], porGranel: { 100: { maquinaId: 'env' } } };
  const migrado = CC.migrarCostosCompartidos({ fraccionado: antes }).costeo;
  const viejo = FC.normalizarCosteoFraccionado(antes);
  const nuevo = CC.fraccionadoConCompartidos(migrado);
  assert.deepStrictEqual(nuevo, viejo);
  const pres = cf => FC.costearPresentacion({ pesoG: 500, granel: { plu: '100', subrubroId: '7' }, cf });
  assert.deepStrictEqual(pres(nuevo), pres(viejo));
  for (const fr of [{ tipo: 'maquina', maquinaId: 'env', minutos: 1.5 }, { tipo: 'manual', minutos: 3, insumo: 'bolsa' }]) {
    const cod = { plu: '500', kgMP: 0.5, tipo: 'minorista', insumos: [], fraccionado: fr };
    assert.deepStrictEqual(costoFraccionadoPorKg(cod, nuevo, () => null), costoFraccionadoPorKg(cod, viejo, () => null), fr.tipo);
  }
});

// ── front: P.ui.tiempos ──
const MAQ_FRONT = MAQS.map(m => ({ ...m, usos: { graneles: 0 } }));
function cargarFront(respuesta = { ok: true, body: { maquinas: MAQ_FRONT, compartidos: { costoHora: 9000, valorEnergiaKwh: 200 } } }) {
  const pedidos = [];
  const fetch = async url => { pedidos.push(url); if (respuesta === 'tira') throw new Error('red'); return { ok: respuesta.ok, json: async () => respuesta.body }; };
  const ctx = { window: {}, esc: s => String(s ?? '').replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`), fmtMoney: n => String(n), fetch };
  vm.createContext(ctx);
  for (const n of ['prod2_ui', 'prod2_api', 'prod2_receta_costeo', 'prod2_receta_editor', 'prod2_familia_modelo', 'prod2_familia_editor']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, `../public/js/${n}.js`), 'utf8'), ctx, { filename: n });
  }
  return { P: ctx.window.Prod2, pedidos };
}
const plano = v => JSON.parse(JSON.stringify(v));

test('P.ui.tiempos.cargar: lee el GET liviano de Fraccionado; 403, cuerpo roto o red caída → ok false sin tirar', async () => {
  const { P, pedidos } = cargarFront();
  const cat = await P.ui.tiempos.cargar();
  assert.deepStrictEqual([pedidos, cat.ok, plano(cat.compartidos), cat.maquinas.map(m => m.id)], [['/api/precios/config/esquema/fraccionado'], true, { costoHora: 9000, valorEnergiaKwh: 200 }, ['mez', 'sel']]);
  for (const r of [{ ok: false, body: { error: 'Sin permiso' } }, { ok: true, body: null }, 'tira']) {
    const { P: P2 } = cargarFront(r);
    assert.strictEqual((await P2.ui.tiempos.cargar()).ok, false, JSON.stringify(r));
    const c = P2.ui.tiempos.calcular({ manoObraHoras: '2', tiemposMaquina: [] }, 50); // sin guardado previo ni costos: cambió → aviso
    assert.deepStrictEqual([c.sinCatalogo, plano(c.avisos), c.manoObraKg], [false, ['recalculaAlGuardar'], 0], JSON.stringify(r));
    assert.deepStrictEqual(plano(P2.ui.tiempos.calcular({ manoObraHoras: '', tiemposMaquina: [] }, 50).avisos), []);
  }
});

test('P.ui.tiempos sin catálogo con costos: selector con catalogoEquipos; costo guardado si no cambió, aviso si cambió', async () => {
  const { P } = cargarFront({ ok: false, body: { error: 'Sin permiso' } });
  const T = P.ui.tiempos;
  await T.cargar();
  const b = T.aBorrador({ manoObraHoras: 2, tiemposMaquina: [{ maquinaId: 'mez', horas: 1 }], catalogoEquipos: [{ id: 'mez', nombre: 'Mezcladora' }, { id: 'sel', nombre: 'Selladora' }],
    costeo: { manoObraKg: 360, maquinasKg: 84, avisos: [] } });
  const h = T.html(b, { id: 't', base: 'b', lote: 'por lote' });
  assert.match(h, /<option value="sel">Selladora<\/option>/);
  assert.doesNotMatch(h, /data-t-accion="agregar" disabled/);
  const igual = T.calcular(b, 50);
  assert.deepStrictEqual([igual.manoObraKg, igual.maquinasKg, igual.crudoKg, plano(igual.avisos)], [360, 84, 444, []]);
  const cambio = T.calcular({ ...b, manoObraHoras: '3' }, 50);
  assert.deepStrictEqual([cambio.manoObraKg, cambio.maquinasKg, plano(cambio.avisos)], [360, 84, ['recalculaAlGuardar']]);
  assert.match(T.htmlAvisos(cambio.avisos), /se recalcula al guardar/);
});

test('P.ui.tiempos: aBorrador/aPayload ida y vuelta; validar repetida, sin elegir, negativa y más de 30', async () => {
  const { P } = cargarFront();
  await P.ui.tiempos.cargar();
  const T = P.ui.tiempos;
  const b = T.aBorrador({ manoObraHoras: 2, tiemposMaquina: [{ maquinaId: 'mez', horas: 1.5 }] });
  assert.deepStrictEqual(plano(b), { manoObraHoras: '2', tiemposMaquina: [{ maquinaId: 'mez', horas: '1.5' }] });
  assert.deepStrictEqual(plano(T.aBorrador({})), { manoObraHoras: '', tiemposMaquina: [] });
  assert.deepStrictEqual(plano(T.aPayload(b)), { manoObraHoras: 2, tiemposMaquina: [{ maquinaId: 'mez', horas: 1.5 }] });
  assert.deepStrictEqual(plano(T.aPayload({ manoObraHoras: ' ', tiemposMaquina: [{ maquinaId: 'mez', horas: '' }] })), { manoObraHoras: null, tiemposMaquina: [{ maquinaId: 'mez', horas: 0 }] });
  assert.deepStrictEqual(plano(T.validar(b)), []);
  const errs = T.validar({ manoObraHoras: '-1', tiemposMaquina: [{ maquinaId: 'mez', horas: '1' }, { maquinaId: 'mez', horas: '-2' }, { maquinaId: '', horas: '1' }] });
  assert.deepStrictEqual(plano(errs), ['Mano de obra: las horas deben ser un número mayor o igual a 0.', 'Máquinas: Mezcladora está repetida.',
    'Máquina 2: las horas deben ser un número mayor o igual a 0.', 'Máquina 3: elegí la máquina.']);
  assert.ok(T.validar({ tiemposMaquina: Array.from({ length: 31 }, (_, i) => ({ maquinaId: `m${i}`, horas: '1' })) }).includes('Máquinas: máximo 30.'));
});

test('P.ui.tiempos: html ofrece sólo máquinas libres y marca la que ya no existe; desglose y avisos con texto', async () => {
  const { P } = cargarFront();
  await P.ui.tiempos.cargar();
  const T = P.ui.tiempos;
  const h = T.html({ manoObraHoras: '2', tiemposMaquina: [{ maquinaId: 'mez', horas: '1' }, { maquinaId: 'borrada', horas: '1' }] }, { id: 't', base: 'b', lote: 'por lote' });
  const opciones = [...h.matchAll(/<select[^>]*data-i="(\d)"[^>]*>(.*?)<\/select>/g)].map(m => [...m[2].matchAll(/value="([^"]*)"/g)].map(x => x[1]));
  assert.deepStrictEqual(opciones, [['', 'mez', 'sel'], ['', 'sel', 'borrada']]);
  assert.match(h, /borrada \(no existe\)/);
  assert.match(h, /id="b-mo"[^>]*value="2"/);
  assert.doesNotMatch(h, /data-t-accion="agregar" disabled/);
  assert.match(T.html({ tiemposMaquina: [{ maquinaId: 'mez', horas: '1' }, { maquinaId: 'sel', horas: '1' }] }, { id: 't', base: 'b', lote: 'por lote' }), /data-t-accion="agregar" disabled/); // todas usadas
  const c = T.calcular({ manoObraHoras: '2', tiemposMaquina: [{ maquinaId: 'mez', horas: '1' }] }, 50);
  const fila = (k, v) => `<tr><th>${k}</th><td>${v}</td></tr>`;
  const d = T.filasDesglose(c, fila);
  assert.match(d, /\+ Mano de obra \(2 h\)<\/th><td>\$ 360 \/kg/);
  assert.match(d, /\+ Máquinas<\/th><td>\$ 84 \/kg/);
  assert.match(d, /Mezcladora · 1 h · energía \$ 200 \+ máquina \$ 4000/);
  assert.match(T.filasDesglose(T.calcular({ tiemposMaquina: [] }, 50), fila), /\+ Mano de obra<\/th><td>\$ 0 \/kg/);
  assert.strictEqual(T.htmlAvisos([]), '');
  const av = T.htmlAvisos(['costoHora', 'valorEnergia', 'sinConsumo:sel', 'maquinaInexistente:x', 'recalculaAlGuardar', 'raro']);
  for (const re of [/costo por hora de mano de obra/, /valor del kWh/, /Selladora no tiene consumo/, /máquina x ya no existe/, /se recalcula al guardar/, /raro/]) assert.match(av, re);
});

// ── paridad front/back ──
const CASOS = [
  { rindeKg: 50, mermaPct: 0, manoObraHoras: 2, tiemposMaquina: [{ maquinaId: 'mez', horas: 1 }] },
  { rindeKg: 7, mermaPct: 3, manoObraHoras: 1.37, tiemposMaquina: [{ maquinaId: 'mez', horas: 0.33 }, { maquinaId: 'sel', horas: 2.15 }] },
  { rindeKg: 13.3, mermaPct: 11.5, manoObraHoras: 0.1, tiemposMaquina: [{ maquinaId: 'sel', horas: 0.07 }] },
  { rindeKg: 3, mermaPct: 0, manoObraHoras: 0, tiemposMaquina: [] },
  { rindeKg: 100, mermaPct: 0, manoObraHoras: 0.0005, tiemposMaquina: [{ maquinaId: 'mez', horas: 0.000335 }] },
];

test('paridad receta: costo/kg, MO/kg y máquinas/kg del editor = los del backend', async () => {
  const { P } = cargarFront();
  await P.ui.tiempos.cargar();
  for (const caso of CASOS) {
    const receta = { ...RECETA, ingredientes: [{ plu: '100', cantidad: 5.3, unidad: 'kg' }], ...caso };
    const back = costoReceta(receta, () => 10.7, CF_OK);
    const b = P.editor.aBorrador(receta);
    const front = P.costeo.calcular(b, new Map([['100', { costoUnit: 10.7, fuente: 'mock' }]]));
    assert.deepStrictEqual([front.costoKg, front.tiempos.manoObraKg, front.tiempos.maquinasKg, plano(front.tiempos.avisos)],
      [back.costoKg, back.manoObraKg, back.maquinasKg, back.avisos], JSON.stringify(caso));
  }
});

test('paridad familia: costo/kg del editor = el del backend (horas cada 100 kg)', async () => {
  const { P } = cargarFront();
  await P.ui.tiempos.cargar();
  for (const caso of CASOS) {
    const fam = { nombre: 'Miel', pluBase: '900', costoBaseManual: 1234.56, costosEnvasado: [{ concepto: 'Luz', importe: 3.3 }], manoObraHoras: caso.manoObraHoras, tiemposMaquina: caso.tiemposMaquina };
    const back = costoFamilia(fam, () => null, CF_OK);
    const front = P.famModelo.calcular(P.famModelo.aBorrador(fam), null);
    assert.deepStrictEqual([front.costoKg, front.tiempos.manoObraKg, front.tiempos.maquinasKg], [back.costoKg, back.manoObraKg, back.maquinasKg], JSON.stringify(caso));
  }
});

// El front redondea igual que el back (redondear2, sin EPSILON): en medios centavos exactos coinciden (1,005 → 1).
test('paridad de redondeo en medio centavo (MO 1,005 h × 1 $/h ÷ 1 kg)', async () => {
  const cf = CC.fraccionadoConCompartidos({ compartidos: { costoHora: 1, valorEnergiaKwh: 0 }, fraccionado: { maquinas: [] } });
  const back = costoTiempos({ manoObraHoras: 1.005 }, 1, cf);
  const { P } = cargarFront({ ok: true, body: { maquinas: [], compartidos: { costoHora: 1, valorEnergiaKwh: 0 } } });
  await P.ui.tiempos.cargar();
  assert.strictEqual(P.ui.tiempos.calcular({ manoObraHoras: '1.005', tiemposMaquina: [] }, 1).manoObraKg, back.manoObraKg);
});
