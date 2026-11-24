'use strict';
// Código mayorista en Producción (spec 2026-11-24): marca, variante del motor, piso por variedad.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const E = require('../lib/precios_esquema');
const L = require('../lib/precios_listado_esquema');
const P = require('../lib/precios_produccion');
const { CFG } = require('./precios_esquema_fixture');

test('validarMayorista: pack/bulto se guardan, null/omitido no, otro valor → error', () => {
  assert.deepStrictEqual(P.validarMayorista('pack'), { mayorista: 'pack' });
  assert.deepStrictEqual(P.validarMayorista('bulto'), { mayorista: 'bulto' });
  assert.deepStrictEqual(P.validarMayorista(null), {});
  assert.deepStrictEqual(P.validarMayorista(undefined), {});
  for (const v of ['mayorista', true, 1, '']) assert.throws(() => P.validarMayorista(v), /mayorista: debe ser pack o bulto/);
});

test('normalizarEnvasado conserva la marca del código al migrar', () => {
  const p = P.normalizarEnvasado({ tipo: 'envasado', nombre: 'X', granelPlu: '900', presentaciones: { 901: { kgPorUnidad: 10, componentes: [], mayorista: 'bulto' } } });
  assert.strictEqual(p.presentaciones[901].mayorista, 'bulto');
});

// Motor de antes del cambio (commit fijo): minorista de los tres tipos y Fraccionado con variante, idénticos.
test('equivalencia preciosCanales: Reventa, Fraccionado y Producción minorista sin cambios', () => {
  // Salidas congeladas del motor en e669410 (sin depender de git). cfg: 'base' = CFG; 'desc' = CFG + descuentos 8/5.
  const cfgs = { base: CFG, desc: { ...CFG, margenes: { ...CFG.margenes, mayorista: { descPackPct: 8, descBultoPct: 5 } } } };
  const casos = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'precios_canales_e669410.json'), 'utf8'));
  assert.strictEqual(casos.length, 96);
  for (const { entrada, salida } of casos) {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(E.preciosCanales({ ...entrada, cfg: cfgs[entrada.cfg] }))), salida, JSON.stringify(entrada));
  }
});

test('Producción mayorista: precio sin IVA por unidad = minorista con extras × descuentos; Δ% contra vigenteNeto', () => {
  const cfg = { ...CFG, margenes: { ...CFG.margenes, mayorista: E.descuentosMayorista(null) } };
  const pack = E.preciosCanales({ tipo: 'produccion', costo: 1000, cfg, variante: 'pack', vigentes: { minorista: 1350 } });
  // 1000 + 10 % = 1100 → × 1,30 = 1430 → +5 % extras = 1501,5 → pack −10 % = 1351,35 (sin IVA, por unidad)
  assert.deepStrictEqual([pack.minorista.sinIva, pack.minorista.tipoMayorista, pack.minorista.exacto, pack.minorista.vigenteNeto], [true, 'pack', 1351.35, 1350]);
  const bulto = E.preciosCanales({ tipo: 'produccion', costo: 1000, cfg, variante: 'bulto' });
  assert.strictEqual(bulto.minorista.tipoMayorista, 'bulto');
  assert.strictEqual(bulto.minorista.exacto, E.r2(1501.5 * 0.9 * 0.9));
  const md = L.crearMayoristasDe({ vinculos: [{ plu: '50', nombre: 'B', basePlu: '7', cantidad: 6, tipo: 'bulto' }], vigentes: new Map() });
  const [f] = L.listadoProduccion({ presentaciones: [{ productoId: 'p', plu: '7', nombre: 'G 10kg', costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'pack' }],
    vigentes: new Map([['7', 1350]]), mayoristasDe: md, costeo: {}, cfg: CFG });
  const m = f.sugeridos.sistema.minorista;
  assert.deepStrictEqual([f.mayorista, f.mayoristaTipo, f.kgPorUnidad, f.mayoristas, f.sugeridos.sistema.mayoristas], [true, 'pack', 10, [], []]);
  assert.deepStrictEqual([m.sinIva, m.tipoMayorista, m.vigenteNeto], [true, 'pack', 1350]);
  assert.strictEqual(m.deltaPct, E.r2((m.precio / 1350 - 1) * 100));
});

const vinc = (plu, basePlu, tipo = 'bulto') => ({ plu, nombre: plu, basePlu, cantidad: 6, tipo });
const listar = (presentaciones, vinculos, mayoristaCfg = null) => L.listadoProduccion({ presentaciones, vigentes: new Map(),
  mayoristasDe: L.crearMayoristasDe({ vinculos, vigentes: new Map() }), costeo: {}, cfg: CFG, mayoristaCfg });
const pres = (plu, extra) => ({ productoId: 'p', recetaId: 'r1', plu, nombre: `N${plu}`, ...extra });
const vinculo = (filas, plu) => filas.find(f => f.plu === plu).sugeridos.sistema.mayoristas[0];

test('piso Producción: con Pack mayorista en la variedad, el vínculo del no mayorista no baja de pack $/kg × (1 + colchón)', () => {
  const filas = listar([pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'pack' }), pres('2', { costoUnidad: 90, kgPorUnidad: 1 }),
    pres('3', { costoUnidad: 500, kgPorUnidad: 1 })], [vinc('50', '2'), vinc('51', '3'), vinc('52', '1')]);
  const precioKg = filas.find(f => f.plu === '1').sugeridos.sistema.minorista.precio / 10;
  const pisoKg = E.r2(precioKg * 1.02);
  const v = vinculo(filas, '2');
  // sin piso: 90 + 10 % = 99 × 1,30 = 128,70 por 1 kg < piso
  assert.deepStrictEqual([v.pisoAplicado, v.pisoKg, v.netoSinPiso, v.neto >= pisoKg], [true, pisoKg, 128.7, true]);
  assert.strictEqual(vinculo(filas, '3').pisoAplicado, undefined); // 715/kg ya está arriba
  assert.strictEqual(filas.find(f => f.plu === '2').sugeridos.sistema.minorista.precio, listar([pres('2', { costoUnidad: 90, kgPorUnidad: 1 })], [])[0].sugeridos.sistema.minorista.precio);
  assert.deepStrictEqual(filas.find(f => f.plu === '1').mayoristas, []); // el vínculo 52 del mayorista se ignora
});

test('piso Producción: solo Bulto marcado → la más barata de Bulto; Pack gana si hay; otra variedad y Envasado por producto', () => {
  const soloBulto = listar([pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'bulto' }), pres('4', { costoUnidad: 2000, kgPorUnidad: 10, mayorista: 'bulto' }),
    pres('2', { costoUnidad: 80, kgPorUnidad: 1 })], [vinc('50', '2')]);
  const kgBulto = Math.min(...['1', '4'].map(k => soloBulto.find(f => f.plu === k).sugeridos.sistema.minorista.precio / 10));
  assert.strictEqual(vinculo(soloBulto, '2').pisoKg, E.r2(kgBulto * 1.02));
  const conPack = listar([pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'bulto' }), pres('4', { costoUnidad: 1100, kgPorUnidad: 10, mayorista: 'pack' }),
    pres('2', { costoUnidad: 90, kgPorUnidad: 1 })], [vinc('50', '2')]);
  assert.strictEqual(vinculo(conPack, '2').pisoKg, E.r2(conPack.find(f => f.plu === '4').sugeridos.sistema.minorista.precio / 10 * 1.02));
  const otra = listar([pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'pack' }), { ...pres('2', { costoUnidad: 90, kgPorUnidad: 1 }), recetaId: 'r2' }], [vinc('50', '2')]);
  assert.strictEqual(vinculo(otra, '2').pisoAplicado, undefined);
  const env = p => ({ ...p, recetaId: undefined, tipoProduccion: 'envasado' });
  const envasado = listar([env(pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'pack' })), env(pres('2', { costoUnidad: 90, kgPorUnidad: 1 }))], [vinc('50', '2')]);
  assert.strictEqual(vinculo(envasado, '2').pisoAplicado, true);
});

test('piso Producción: sin bolsa o sin kgPorUnidad → sin cambios; colchón de la config', () => {
  const base = [pres('2', { costoUnidad: 90, kgPorUnidad: 1 })];
  assert.strictEqual(vinculo(listar(base, [vinc('50', '2')]), '2').pisoAplicado, undefined);
  const sinKgBolsa = listar([pres('1', { costoUnidad: 1000, mayorista: 'pack' }), ...base], [vinc('50', '2')]);
  assert.strictEqual(vinculo(sinKgBolsa, '2').pisoAplicado, undefined);
  const sinKgCodigo = listar([pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'pack' }), pres('2', { costoUnidad: 90 })], [vinc('50', '2')]);
  assert.strictEqual(vinculo(sinKgCodigo, '2').pisoAplicado, undefined);
  const colchon = listar([pres('1', { costoUnidad: 1000, kgPorUnidad: 10, mayorista: 'pack' }), ...base], [vinc('50', '2')], { descPackPct: 10, descBultoPct: 10, pisoVinculadoPct: 0 });
  assert.strictEqual(vinculo(colchon, '2').pisoKg, E.r2(colchon.find(f => f.plu === '1').sugeridos.sistema.minorista.precio / 10));
});

// ── Rutas PUT/GET codigos ──
const express = require('express');
const rutas = require('../routes/rutas_precios_produccion');
const EN_SIGA = { 6319: 'G 500', 6320: 'G 10KG', 6334: 'ENVASE', 900: 'MIEL GRANEL', 901: 'MIEL 10KG' };
const DATOS = { productos: {
  'p-g': { nombre: 'G', recetas: { base: { nombre: 'Base', rendimientoKg: 10, materiasPrimas: [{ plu: '6334', cantidad: 1, unidad: 'kg' }] }, v: { nombre: 'V', varianteDe: 'base', extras: [] } },
    presentaciones: { 6319: { recetaId: 'v', kgPorUnidad: 0.5 } } },
  'p-m': { tipo: 'envasado', familia: 'Miel', nombre: 'P', presentaciones: { 901: { kgPorUnidad: 10, granelPlu: '900', componentes: [], mayorista: 'pack' } } },
} };
async function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mayprod-'));
  fs.writeFileSync(path.join(dir, 'recetas_produccion.json'), JSON.stringify(DATOS));
  const query = async sql => [...sql.matchAll(/'(\d+)'/g)].map(m => m[1]).filter(id => EN_SIGA[id])
    .map(id => ({ IdProducto: id, NombreProducto: EN_SIGA[id], CostoSistema: 100, IvaCompraPct: 21, Rubro: null }));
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
  const archivo = () => JSON.parse(fs.readFileSync(path.join(dir, 'recetas_produccion.json'), 'utf8'));
  return { pedir, archivo, cerrar: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('rutas codigos: mayorista viaja en GET/PUT (Con receta y Envasado); inválido → {error} 200 sin escribir; PUT presentación conserva', async () => {
  const m = await montar();
  try {
    assert.strictEqual((await m.pedir('GET', '/productos/p-g/codigos?recetaId=v')).codigos[0].mayorista, null);
    assert.strictEqual((await m.pedir('GET', '/productos/p-m/codigos')).codigos[0].mayorista, 'pack');
    const r = await m.pedir('PUT', '/productos/p-g/codigos', { recetaId: 'v', actualizado: '', codigos: [{ plu: '6319', kgPorUnidad: 0.5 }, { plu: '6320', kgPorUnidad: 10, mayorista: 'bulto' }] });
    assert.deepStrictEqual(r.codigos.map(c => [c.plu, c.mayorista]), [['6319', null], ['6320', 'bulto']]);
    assert.strictEqual(m.archivo().productos['p-g'].presentaciones[6320].mayorista, 'bulto');
    assert.strictEqual(Object.hasOwn(m.archivo().productos['p-g'].presentaciones[6319], 'mayorista'), false);
    const antes = m.archivo();
    const mal = await m.pedir('PUT', '/productos/p-g/codigos', { recetaId: 'v', actualizado: r.actualizado, codigos: [{ plu: '6320', kgPorUnidad: 10, mayorista: 'x' }] });
    assert.strictEqual(mal.status, 200);
    assert.match(mal.errores[0].error, /mayorista: debe ser pack o bulto/);
    assert.deepStrictEqual(m.archivo(), antes);
    const env = await m.pedir('PUT', '/productos/p-m/codigos', { actualizado: '', codigos: [{ plu: '901', kgPorUnidad: 10, granelPlu: '900', mayorista: 'bulto' }] });
    assert.strictEqual(env.codigos[0].mayorista, 'bulto');
    assert.strictEqual(m.archivo().productos['p-m'].presentaciones[901].mayorista, 'bulto');
    await m.pedir('PUT', '/productos/p-g/presentaciones/6320', { recetaId: 'v', kgPorUnidad: 9 });
    assert.strictEqual(m.archivo().productos['p-g'].presentaciones[6320].mayorista, 'bulto'); // sin la clave: se conserva
    await m.pedir('PUT', '/productos/p-g/presentaciones/6320', { recetaId: 'v', kgPorUnidad: 9, mayorista: null });
    assert.strictEqual(Object.hasOwn(m.archivo().productos['p-g'].presentaciones[6320], 'mayorista'), false);
  } finally { m.cerrar(); }
});
