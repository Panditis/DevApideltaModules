'use strict';
// Producción v2 · fraccionado del código (spec docs/specs/prod2_costo_fraccionado.md, tareas 6-7):
// validación en validarCodigo, cálculo puro (lib/prod2_fraccionado), suma al costo (lib/prod2_costear),
// usos de máquinas (lib/precios_config_fraccionado) y las rutas que lo cablean. Sin SIGA ni data/ reales.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { validarCodigo } = require('../lib/prod2_modelo');
const { costoFraccionadoPorKg, CONCEPTO } = require('../lib/prod2_fraccionado');
const { costearCodigos } = require('../lib/prod2_costear');
const { normalizarCosteoFraccionado } = require('../lib/precios_fraccionado_costo');
const CFG = require('../lib/precios_config_fraccionado');
const crearRutasProd2 = require('../routes/rutas_prod2');
const crearRutasFracc = require('../routes/rutas_precios_fraccionado');
const { crearStore } = require('../lib/prod2_store');

const MAQ = { id: 'env', nombre: 'Envasadora', costoHora: 1200, consumoKwhHora: 2 };
const CRUDO = {
  costoHora: 600, maquinas: [MAQ], valorEnergiaKwh: 100, costoBobinaKg: 5000,
  envasePorPeso: { 500: { bobinaG: 4 }, 250: { bolsaPlu: '900' }, 750: { sinEnvase: true } },
};
const cf = (cambios = {}) => normalizarCosteoFraccionado({ ...CRUDO, ...cambios });
const maquina = (minutos = 1.5, maquinaId = 'env') => ({ tipo: 'maquina', maquinaId, minutos });
const manual = (insumo, minutos = 3) => ({ tipo: 'manual', minutos, insumo });
const codigo = (fraccionado, extra = {}) => ({ plu: '500', kgMP: 0.5, tipo: 'minorista', insumos: [], fraccionado, ...extra });
const COSTOS = { 301: { costo: 10, nombre: 'Frasco' }, 900: { costo: 7, nombre: 'Bolsa 250' } };
const costoDe = p => COSTOS[p] || null;
const importes = r => r.lineas.map(l => [l.rol, l.importe]);

// ── validación ──────────────────────────────────────────────────────────────────────────────────
const DATOS = () => ({
  recetas: [{ id: 'r1', ingredientes: [{ plu: '100' }], insumos: [] }],
  familias: [],
  codigos: [{ plu: '500', dueno: { tipo: 'receta', id: 'r1' }, kgMP: 0.5, tipo: 'minorista', insumos: [], margenPct: null }],
});
const COD = fraccionado => ({ plu: 600, dueno: { tipo: 'receta', id: 'r1' }, kgMP: '0.5', tipo: 'minorista', insumos: [], fraccionado });
const valida = (fr, maquinas) => validarCodigo(COD(fr), { datos: DATOS(), maquinas });
const rechaza = (fr, re, maquinas) => assert.throws(() => valida(fr, maquinas), e => e.status === 400 && re.test(e.message), JSON.stringify(fr));

test('fraccionado ausente, null o "" → el código no lleva el campo', () => {
  for (const fr of [undefined, null, '']) assert.strictEqual('fraccionado' in valida(fr), false, String(fr));
});

test('fraccionado máquina: normaliza minutos y trim del id; descarta claves de más; sin mutar la entrada', () => {
  const entrada = COD({ tipo: 'maquina', maquinaId: ' env ', minutos: '1.5', insumo: 'bolsa', otro: 1 });
  const c = validarCodigo(entrada, { datos: DATOS(), maquinas: [MAQ] });
  assert.deepStrictEqual(c.fraccionado, { tipo: 'maquina', maquinaId: 'env', minutos: 1.5 });
  assert.strictEqual(entrada.fraccionado.maquinaId, ' env ');
  assert.deepStrictEqual(valida(maquina(0)).fraccionado, maquina(0)); // 0 minutos vale; sin lista de máquinas no se chequea
});

test('fraccionado manual: insumo propios o bolsa; sin maquinaId en el resultado', () => {
  assert.deepStrictEqual(valida({ ...manual('propios', '3'), maquinaId: 'env' }).fraccionado, manual('propios', 3));
  assert.deepStrictEqual(valida(manual('bolsa', 0)).fraccionado, manual('bolsa', 0));
  for (const insumo of [undefined, '', 'bobina', 'PROPIOS']) rechaza(manual(insumo), /insumo debe ser propios o bolsa/);
});

test('fraccionado: tipo inválido o no objeto → 400', () => {
  for (const fr of [{ tipo: 'otro', minutos: 1 }, { minutos: 1 }, 'maquina', 5, true]) rechaza(fr, /tipo debe ser maquina o manual/);
});

test('fraccionado: minutos vacíos, negativos, no numéricos o infinitos → 400', () => {
  for (const minutos of ['', null, undefined, -1, 'abc', Infinity, NaN]) {
    rechaza({ tipo: 'manual', insumo: 'propios', minutos }, /minutos debe ser un número >= 0/);
    rechaza({ tipo: 'maquina', maquinaId: 'env', minutos }, /minutos debe ser un número >= 0/);
  }
});

test('fraccionado máquina: máquina obligatoria y existente en el costeo de Fraccionado', () => {
  for (const maquinaId of [undefined, null, '', '   ', 7]) rechaza({ tipo: 'maquina', maquinaId, minutos: 1 }, /elegí la máquina/);
  rechaza(maquina(1, 'borrada'), /la máquina borrada no existe/, [MAQ]);
  rechaza(maquina(1, 'env'), /no existe/, []);
});

test('fraccionado en variante bulto/pack → 400; sin fraccionado la variante pasa', () => {
  const v = fraccionado => ({ plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto', unidades: 6 }, insumos: [], fraccionado });
  for (const fr of [maquina(), manual('propios')]) {
    assert.throws(() => validarCodigo(v(fr), { datos: DATOS(), maquinas: [MAQ] }), e => e.status === 400 && /variantes bulto\/pack no llevan fraccionado/.test(e.message));
  }
  assert.strictEqual('fraccionado' in validarCodigo(v(null), { datos: DATOS() }), false);
});

// ── cálculo puro ────────────────────────────────────────────────────────────────────────────────
test('máquina 500 g: 1,5 min × 1200 $/h + 2 kWh × 100 $/kWh + bobina 4 g × 5000 $/kg = 55 por unidad, 110 $/kg', () => {
  const r = costoFraccionadoPorKg(codigo(maquina()), cf(), 500, costoDe);
  assert.deepStrictEqual(importes(r), [['maquina', 30], ['energia', 5], ['insumo', 20]]);
  assert.deepStrictEqual([r.concepto, r.tipo, r.porUnidad, r.porKg, r.avisos], [CONCEPTO, 'maquina', 55, 110, []]);
  assert.strictEqual(CONCEPTO, 'Costo de fraccionado');
  assert.strictEqual(r.lineas.some(l => 'crudo' in l), false);
});

test('manual propios: 3 min × 600 $/h + insumos del código (propios) en el concepto', () => {
  const r = costoFraccionadoPorKg(codigo(manual('propios'), { insumos: [{ plu: '301', cantidad: 1 }] }), cf(), 500, costoDe);
  assert.deepStrictEqual(r.lineas.map(l => [l.rol, l.origen, l.importe]), [['mo', undefined, 30], ['insumo', 'propios', 10]]);
  assert.deepStrictEqual([r.porUnidad, r.porKg, r.avisos], [40, 80, []]);
});

test('manual bolsa: usa la bolsa (PLU) del peso o la bobina; no suma los insumos propios', () => {
  const conPropios = { insumos: [{ plu: '301', cantidad: 1 }] };
  const bolsa = costoFraccionadoPorKg(codigo(manual('bolsa'), { ...conPropios, kgMP: 0.25 }), cf(), 250, costoDe);
  assert.deepStrictEqual(bolsa.lineas.map(l => [l.plu, l.origen || l.rol, l.importe]), [['_manoObra', 'mo', 30], ['900', 'bolsa', 7]]);
  assert.deepStrictEqual([bolsa.porUnidad, bolsa.porKg, bolsa.avisos], [37, 148, []]);
  const bobina = costoFraccionadoPorKg(codigo(manual('bolsa'), conPropios), cf(), 500, costoDe);
  assert.deepStrictEqual([importes(bobina), bobina.porUnidad, bobina.porKg], [[['mo', 30], ['insumo', 20]], 50, 100]);
});

test('sin fraccionado o variante → null; peso 0 → porKg 0', () => {
  assert.strictEqual(costoFraccionadoPorKg(codigo(undefined), cf(), 500), null);
  assert.strictEqual(costoFraccionadoPorKg(codigo(maquina(), { variante: { tipo: 'bulto' } }), cf(), 500), null);
  assert.strictEqual(costoFraccionadoPorKg(codigo(manual('bolsa')), cf(), 0).porKg, 0);
});

test('avisos: cada faltante suma 0 en su línea y no tira', () => {
  const casos = [
    ['maquinaInexistente', codigo(maquina(1.5, 'borrada')), cf(), 500, 0],
    ['valorEnergia', codigo(maquina()), cf({ valorEnergiaKwh: null }), 500, 50], // sin línea de energía
    ['sinBobina', codigo(maquina()), cf(), 300, 35], // peso sin entrada
    ['sinCostoBobina', codigo(maquina()), cf({ costoBobinaKg: null }), 500, 35],
    ['sinBolsa', codigo(manual('bolsa')), cf(), 300, 30],
    ['costoHora', codigo(manual('bolsa')), cf({ costoHora: null }), 500, 20],
    ['sinCosto:900', codigo(manual('bolsa'), { kgMP: 0.25 }), cf(), 250, 30, () => null],
    ['sinCosto:302', codigo(manual('propios'), { insumos: [{ plu: '302', cantidad: 1 }] }), cf(), 500, 30],
  ];
  for (const [aviso, c, conf, pesoG, porUnidad, cd = costoDe] of casos) {
    const r = costoFraccionadoPorKg(c, conf, pesoG, cd);
    assert.deepStrictEqual([r.avisos, r.porUnidad], [[aviso], porUnidad], aviso);
  }
});

test('sin aviso: sinEnvase, costo hora sin minutos, máquina sin consumo; avisos sin repetir', () => {
  assert.deepStrictEqual(costoFraccionadoPorKg(codigo(maquina()), cf(), 750, costoDe).avisos, []);
  assert.deepStrictEqual(costoFraccionadoPorKg(codigo(manual('bolsa')), cf(), 750, costoDe).porUnidad, 30);
  assert.deepStrictEqual(costoFraccionadoPorKg(codigo(manual('bolsa', 0)), cf({ costoHora: null }), 500, costoDe).avisos, []);
  const sinConsumo = cf({ maquinas: [{ ...MAQ, consumoKwhHora: 0 }], valorEnergiaKwh: null });
  assert.deepStrictEqual(importes(costoFraccionadoPorKg(codigo(maquina()), sinConsumo, 500, costoDe)), [['maquina', 30], ['insumo', 20]]);
  const repetido = codigo(manual('propios'), { insumos: [{ plu: '302', cantidad: 1 }, { plu: '302', cantidad: 2 }] });
  assert.deepStrictEqual(costoFraccionadoPorKg(repetido, cf(), 500, costoDe).avisos, ['sinCosto:302']);
});

// ── costearCodigos: suma al costo del código ────────────────────────────────────────────────────
const REC = { id: 'r1', nombre: 'R', rindeKg: 10, mermaPct: 0, ingredientes: [{ plu: '100', cantidad: 10, unidad: 'kg' }], insumos: [], costosIndirectos: {} };
const MP = { 100: 100, 301: 10, 900: 7 }; // receta 100 $/kg
async function costear(codigos, conf, pedidos = []) {
  const costosMP = async plus => { pedidos.push(...plus); return new Map(plus.filter(p => MP[p] != null).map(p => [p, { costo: MP[p], fuente: 'mock' }])); };
  const datos = { recetas: [REC], familias: [], codigos: codigos.map(c => ({ dueno: { tipo: 'receta', id: 'r1' }, ...c })) };
  return (await costearCodigos(datos, { costosMP, nombresDe: async () => new Map(), cf: conf })).lista;
}

test('costearCodigos: un código sin fraccionado mantiene su costo (con y sin cf)', async () => {
  const c = codigo(undefined, { insumos: [{ plu: '301', cantidad: 1 }] }); // 0,5 × 100 + 10
  const [sinCf] = await costear([c]);
  const [conCf] = await costear([c], CRUDO);
  assert.deepStrictEqual([sinCf.costeo.costo, conCf.costeo.costo, conCf.fraccionadoCosto], [60, 60, null]);
  assert.deepStrictEqual(conCf.costeo, sinCf.costeo);
});

test('costearCodigos: máquina suma 55 por unidad; manual propios suma sólo la MO (no duplica insumos)', async () => {
  const ins = { insumos: [{ plu: '301', cantidad: 1 }] };
  const [maq, man, may] = await costear([
    codigo(maquina(), ins), { ...codigo(manual('propios'), ins), plu: '501' }, { ...codigo(maquina()), plu: '502', tipo: 'mayorista' },
  ], CRUDO);
  assert.deepStrictEqual([maq.costeo.costo, maq.fraccionadoCosto.porKg], [115, 110]); // 60 + 55
  assert.deepStrictEqual([man.costeo.costo, man.fraccionadoCosto.porUnidad, man.fraccionadoCosto.porKg], [90, 40, 80]); // 60 + 30, no 100
  assert.deepStrictEqual(man.costeo.lineas.map(l => l.importe), [10]); // líneas editables intactas
  assert.deepStrictEqual([may.fuente.canal, may.costeo.costo], ['mayorista', 105]); // base mayorista también suma
});

test('costearCodigos: con avisos el código costea igual (suma 0) y pide a costosMP las bolsas de envasePorPeso', async () => {
  const pedidos = [];
  const [c] = await costear([codigo(maquina(1.5, 'borrada'))], CRUDO, pedidos);
  assert.deepStrictEqual([c.costeo.costo, c.fraccionadoCosto.avisos], [50, ['maquinaInexistente']]);
  assert.ok(pedidos.includes('900'));
  const [sinCf] = await costear([codigo(maquina())]); // sin cf: máquina inexistente, costo base
  assert.deepStrictEqual([sinCf.costeo.costo, sinCf.fraccionadoCosto.avisos], [50, ['maquinaInexistente']]);
});

test('costearCodigos: costo faltante queda null aunque haya fraccionado', async () => {
  const [c] = await costear([codigo(maquina(), { insumos: [{ plu: '302', cantidad: 1 }] })], CRUDO);
  assert.deepStrictEqual([c.costeo.costo, c.costeo.faltantes, c.fraccionadoCosto.porUnidad], [null, ['302'], 55]);
});

// ── usos de máquinas ────────────────────────────────────────────────────────────────────────────
const COD_V2 = [
  { plu: '1', fraccionado: maquina(1, 'env') }, { plu: '2', fraccionado: maquina(1, 'env') }, { plu: '3', fraccionado: maquina(1, 'sel') },
  { plu: '4', fraccionado: manual('propios') }, { plu: '5' }, { plu: '6', fraccionado: { tipo: 'maquina' } }, null,
];

test('usosMaquinas cuenta graneles y códigos v2 con máquina; la clave codigos sólo si hay', () => {
  const prev = { porGranel: { 100: { maquinaId: 'env' } } };
  assert.deepStrictEqual(CFG.usosMaquinas(prev, COD_V2), { env: { graneles: 1, codigos: 2 }, sel: { graneles: 0, codigos: 1 } });
  assert.deepStrictEqual(CFG.usosMaquinas(prev), { env: { graneles: 1 } });
  assert.deepStrictEqual(CFG.usosMaquinas(prev, 'no-lista'), { env: { graneles: 1 } });
  assert.deepStrictEqual(CFG.usosMaquinas({}, [{ fraccionado: maquina(1, 'sel') }]), { sel: { graneles: 0, codigos: 1 } });
});

test('validarMaquinas no deja borrar una máquina usada por códigos v2 (con o sin graneles)', () => {
  const prev = { maquinas: [{ id: 'env', nombre: 'Envasadora', costoHora: 1 }, { id: 'sel', nombre: 'Selladora', costoHora: 1 }], porGranel: { 100: { maquinaId: 'env' } } };
  const quedaSel = { maquinas: [{ id: 'sel', nombre: 'Selladora', costoHora: 1 }] };
  const quedaEnv = { maquinas: [{ id: 'env', nombre: 'Envasadora', costoHora: 1 }] };
  assert.throws(() => CFG.validarMaquinas(quedaSel, prev, COD_V2), /Envasadora la usan 1 granel y 2 códigos de Producción v2/);
  assert.throws(() => CFG.validarMaquinas(quedaEnv, prev, COD_V2), /Selladora la usan 1 código de Producción v2:/);
  assert.deepStrictEqual(CFG.validarMaquinas(quedaEnv, prev, [{ fraccionado: maquina(1, 'env') }]).maquinas.map(m => m.id), ['env']);
  assert.throws(() => CFG.validarMaquinas(quedaEnv, { ...prev, porGranel: {} }, COD_V2), /Selladora la usan 1 código de Producción v2/);
});

// ── rutas ───────────────────────────────────────────────────────────────────────────────────────
async function escuchar(app) {
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const pedir = async (metodo, url, body) => {
    const r = await fetch(base + url, { method: metodo, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { pedir, cerrar: () => server.close() };
}

async function montarProd2() {
  const store = crearStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prod2fr-')), 'produccion_v2.json'));
  const app = express();
  app.use(express.json());
  app.use(crearRutasProd2({
    store, plusV2: () => new Set(), costeoFraccionado: () => cf(),
    plusEnSiga: async plus => new Set(plus), nombresSiga: async () => new Map(),
    costosMP: async plus => new Map(plus.filter(p => MP[p] != null).map(p => [p, { costo: MP[p], fuente: 'mock', porActualizar: false }])),
  }));
  const receta = await store.guardar('recetas', { nombre: 'Base', rindeKg: 10, mermaPct: 0, ingredientes: [{ plu: '100', cantidad: 10, unidad: 'kg' }], insumos: [], costosIndirectos: {} });
  return { ...(await escuchar(app)), receta };
}

test('rutas prod2: alta con máquina inexistente o en variante → 400; con máquina válida GET devuelve el concepto y el costo', async () => {
  const t = await montarProd2();
  try {
    const base = { plu: '500', dueno: { tipo: 'receta', id: t.receta.id }, kgMP: 0.5, tipo: 'minorista', insumos: [] };
    const malo = await t.pedir('POST', '/api/precios/prod2/codigos', { ...base, fraccionado: maquina(1.5, 'borrada') });
    assert.deepStrictEqual([malo.status, /no existe/.test(malo.body.error)], [400, true]);
    assert.equal((await t.pedir('POST', '/api/precios/prod2/codigos', { ...base, fraccionado: maquina() })).status, 200);
    const variante = { plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto', unidades: 6 }, insumos: [], fraccionado: manual('propios') };
    assert.equal((await t.pedir('POST', '/api/precios/prod2/codigos', variante)).status, 400);
    const c = (await t.pedir('GET', '/api/precios/prod2/codigos/500')).body;
    assert.deepStrictEqual([c.fraccionado, c.costeo.costo, c.fraccionadoCosto.porKg], [maquina(), 105, 110]); // 50 + 55
  } finally { t.cerrar(); }
});

test('rutas prod2: insumos-masivo conserva el fraccionado del código', async () => {
  const t = await montarProd2();
  try {
    const alta = (await t.pedir('POST', '/api/precios/prod2/codigos', { plu: '500', dueno: { tipo: 'receta', id: t.receta.id }, kgMP: 0.5, tipo: 'minorista', insumos: [], fraccionado: manual('bolsa') })).body;
    const r = await t.pedir('POST', '/api/precios/prod2/codigos/insumos-masivo',
      { plus: ['500'], insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }], modo: 'agregar', expectedActualizados: { 500: alta.actualizado } });
    assert.equal(r.status, 200);
    assert.deepStrictEqual((await t.pedir('GET', '/api/precios/prod2/codigos/500')).body.fraccionado, manual('bolsa'));
  } finally { t.cerrar(); }
});

test('rutas Fraccionado: usos de máquinas cuentan los códigos de produccion_v2.json y bloquean el borrado', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fracc-v2-'));
  fs.writeFileSync(path.join(dir, 'costeo.json'), JSON.stringify({ fraccionado: { costoHora: 600, maquinas: [MAQ] } }));
  fs.writeFileSync(path.join(dir, 'produccion_v2.json'), JSON.stringify({ codigos: [{ plu: '1', fraccionado: maquina() }] }));
  const leerJSON = (p, def) => { try { return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : def; } catch { return def; } };
  const apiRoute = fn => async (req, res) => { try { res.json(await fn(req)); } catch (err) { res.status(500).json({ error: err.message }); } };
  const app = express();
  app.use(express.json());
  app.use(crearRutasFracc({ apiRoute, query: async () => [], leerJSON, guardarJSON: (p, d) => fs.writeFileSync(p, JSON.stringify(d)), DATA_DIR: dir,
    LISTA_PRECIOS_VENTA: 0, FORMULA_ACTIVA_SQL: '1=1', SIN_FORMULA_GENERICO_SQL: '1=1' }));
  const t = await escuchar(app);
  try {
    const BASE = '/api/precios/config/esquema/fraccionado';
    assert.deepStrictEqual((await t.pedir('GET', BASE)).body.maquinas[0].usos, { graneles: 0, codigos: 1 });
    const r = await t.pedir('PUT', `${BASE}/maquinas`, { maquinas: [] });
    assert.match(r.body.error, /Envasadora la usan 1 código de Producción v2/);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'costeo.json'), 'utf8')).fraccionado.maquinas.length, 1);
  } finally { t.cerrar(); }
});
