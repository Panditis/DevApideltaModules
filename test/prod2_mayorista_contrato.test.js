'use strict';
// Contrato front ↔ back de mayoristas (variantes pack/bulto con descuento; exclusivo solo con margen, sin locales): el precio en vivo del front (prod2_general_modelo.js)
// tiene que dar el mismo precioProduccion que GET /general, y el aviso "supera SIGA" del front tiene que coincidir
// con el 400 del back (para que el confirmar-forzar aparezca justo cuando el back rechazaría sin forzar).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');
const crearRutasProd2 = require('../routes/rutas_prod2');
const { crearStore } = require('../lib/prod2_store');

const leer = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

function cargarFront(fetch) {
  const ctx = { window: {}, esc: s => String(s ?? ''), fmtMoney: n => String(n), fetch, console };
  vm.createContext(ctx);
  for (const n of ['prod2_ui', 'prod2_api', 'prod2_general_modelo']) vm.runInContext(leer(`public/js/${n}.js`), ctx, { filename: n });
  return ctx.window.Prod2;
}

// Costos con decimales para que no salgan números redondos. Minorista 500 por presentación, variantes 800/801, exclusivo 900 (presentación) y 901 (kg).
async function montar() {
  const store = crearStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prod2c-')), 'produccion_v2.json'));
  const precios = new Map();
  const app = express();
  app.use(express.json());
  app.use(crearRutasProd2({
    store,
    plusV2: () => new Set(),
    plusEnSiga: async plus => new Set(plus),
    nombresSiga: async () => new Map(),
    costosMP: async plus => new Map(plus.map(p => [p, { costo: { 100: 13.37, 301: 7.91 }[p] ?? null, fuente: 'reventa', porActualizar: false }])),
    preciosSiga: async plus => new Map(plus.filter(p => precios.has(p)).map(p => [p, precios.get(p)])),
    ivaVentaPct: () => 21,
  }));
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/precios/prod2`;
  const pedir = async (metodo, url, body) => {
    const r = await fetch(base + url, { method: metodo, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const receta = await store.guardar('recetas', { nombre: 'Base', rindeKg: 9.3, mermaPct: 0, ingredientes: [{ plu: '100', cantidad: 4.7, unidad: 'kg' }], insumos: [] });
  const dueno = { tipo: 'receta', id: receta.id };
  for (const c of [
    { plu: '500', dueno, kgMP: 0.45, tipo: 'minorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }], margenPct: null },
    { plu: '800', dueno, kgMP: null, tipo: 'mayorista', insumos: [], margenPct: null, variante: { deMinorista: '500', tipo: 'bulto' } },
    { plu: '801', dueno, kgMP: null, tipo: 'mayorista', insumos: [], margenPct: null, variante: { deMinorista: '500', tipo: 'pack' } },
    { plu: '900', dueno, kgMP: 0.6, tipo: 'mayorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }], margenPct: null },
    { plu: '901', dueno, kgMP: 0.6, tipo: 'mayorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }], margenPct: null, venta: 'kg' },
  ]) await store.guardar('codigos', c);
  const general = async () => (await pedir('GET', '/general')).body;
  const fila = async plu => (await general()).codigos.find(c => c.plu === plu);
  const put = async (plu, campo, valor, extra = {}) => pedir('PUT', `/codigos/${plu}/${campo === 'descuentoPct' ? 'descuento' : 'margen-produccion'}`, { [campo]: valor, actualizado: (await fila(plu)).actualizado, ...extra });
  return { pedir, precios, general, fila, put, cerrar: () => server.close() };
}

const txt = v => (v == null ? '' : String(v));

test('contrato: precio en vivo del front == precioProduccion del back (minorista, pack, bulto, exclusivo, exclusivo pesable)', async () => {
  const t = await montar();
  try {
    const { genModelo: M } = cargarFront();
    t.precios.set('500', 31.47); // base de las variantes: SIGA del minorista tal cual (precio final)
    assert.strictEqual((await t.put('500', 'margenProduccion', 137.3, { forzar: true })).status, 200);
    for (const [plu, d] of [['800', 17.5], ['801', 8.25]]) assert.strictEqual((await t.put(plu, 'descuentoPct', d)).status, 200, plu);
    for (const plu of ['900', '901']) {
      assert.strictEqual((await t.put(plu, 'margenProduccion', 88.8)).status, 200, plu);
      assert.strictEqual((await t.put(plu, 'descuentoPct', 12.4)).status, 400, `${plu}: el exclusivo no lleva descuento`);
    }
    const g = await t.general();
    assert.strictEqual(typeof g.ivaPct, 'number');
    assert.strictEqual(typeof g.margenLocales, 'number');
    for (const plu of ['500', '800', '801', '900', '901']) {
      const c = g.codigos.find(x => x.plu === plu);
      assert.strictEqual(typeof c.conIva, 'boolean', `${plu} conIva`);
      assert.notStrictEqual(c.precioProduccion, null, plu);
      // lo que pinta la tab Márgenes al cargar: input de margen con lo guardado y descuento guardado
      const vivo = M.precioProduccionVivo(c, txt(c.margenProduccion), c.margenLocales, g.ivaPct, txt(c.descuentoPct));
      assert.strictEqual(vivo, c.precioProduccion, `${plu}: front ${vivo} vs back ${c.precioProduccion}`);
      assert.strictEqual(M.precioProduccionVivo(c, txt(c.margenProduccion), c.margenLocales, g.ivaPct), c.precioProduccion, `${plu} con descuento guardado`);
    }
    // conIva: flag del margenPct legado (variantes false); el pesable va por kg
    assert.deepStrictEqual(['800', '801', '900', '901'].map(p => g.codigos.find(x => x.plu === p).conIva), [false, false, true, true]);
    assert.strictEqual(g.codigos.find(x => x.plu === '901').venta, 'kg');
    assert.deepStrictEqual(['500', '800', '801', '900', '901'].map(p => g.codigos.find(x => x.plu === p).baseDescuento), [null, 'siga-minorista', 'siga-minorista', null, null]);
    // exclusivo: precio = cv × (1 + mp/100), sin IVA, descuento ni locales (conIva true es solo de Vista general)
    for (const plu of ['900', '901']) {
      const c = g.codigos.find(x => x.plu === plu);
      assert.deepStrictEqual([c.descuentoPct, c.precioSinDescuento, c.descuentoMin], [null, null, null], plu);
      assert.strictEqual(c.precioProduccion, Math.round(c.costoVenta * (1 + 88.8 / 100) * 100) / 100, plu);
    }
    assert.deepStrictEqual(['500', '800', '900'].map(p => g.codigos.find(x => x.plu === p).margenLocales), [g.margenLocales, 0, 0]);
    assert.strictEqual(g.codigos.find(x => x.plu === '800').precioSinDescuento, 31.47); // SIGA del minorista, sin dividir por IVA
  } finally { t.cerrar(); }
});

test('contrato: variante con minorista validado (precio-minorista): back == front, y sigue el margen del minorista', async () => {
  const t = await montar();
  try {
    const { genModelo: M } = cargarFront();
    t.precios.set('500', 31.47);
    assert.strictEqual((await t.put('500', 'margenProduccion', 137.3, { forzar: true })).status, 200);
    assert.strictEqual((await t.pedir('POST', '/codigos/500/validar-produccion', { actualizado: (await t.fila('500')).actualizado })).status, 200);
    for (const [plu, d] of [['800', 17.5], ['801', 8.25]]) assert.strictEqual((await t.put(plu, 'descuentoPct', d)).status, 200, plu);
    for (const mp of [137.3, 61.7]) {
      if (mp !== 137.3) await t.put('500', 'margenProduccion', mp, { forzar: true });
      const g = await t.general();
      const min = g.codigos.find(x => x.plu === '500');
      for (const plu of ['800', '801']) {
        const c = g.codigos.find(x => x.plu === plu);
        assert.deepStrictEqual([c.baseDescuento, c.minoristaValidado], ['precio-minorista', true], plu);
        assert.strictEqual(c.precioSinDescuento, Math.round(min.costoVenta * (1 + mp / 100 + g.margenLocales / 100) * (1 + g.ivaPct / 100) * 100) / 100, `${plu} mp ${mp}`);
        assert.strictEqual(M.precioProduccionVivo(c, txt(c.margenProduccion), c.margenLocales, g.ivaPct, txt(c.descuentoPct)), c.precioProduccion, `${plu} mp ${mp}`);
      }
    }
  } finally { t.cerrar(); }
});

test('contrato: el aviso "supera SIGA" del front coincide con el 400 del back (variante: descuento mínimo; exclusivo: margen máximo)', async () => {
  const t = await montar();
  try {
    const { genModelo: M } = cargarFront();
    t.precios.set('500', 31.47);
    await t.put('500', 'margenProduccion', 137.3, { forzar: true });
    t.precios.set('800', 15.37);
    t.precios.set('900', 21.11);
    for (const plu of ['800']) {
      const g = await t.general();
      const c = g.codigos.find(x => x.plu === plu);
      assert.ok(c.descuentoMin > 0, `${plu} descuentoMin ${c.descuentoMin}`);
      // el mínimo informado no supera SIGA en ninguno de los dos lados
      assert.strictEqual(M.chequearSigaProduccion(c, txt(c.margenProduccion), c.margenLocales, g.ivaPct, String(c.descuentoMin)).supera, false);
      let vistoSupera = false;
      for (let k = -60; k <= 5; k++) { // barrido de centésimos alrededor del mínimo (incluye la tolerancia de 0,005)
        const d = Math.round((c.descuentoMin + k / 100) * 100) / 100;
        const front = M.chequearSigaProduccion(c, txt(c.margenProduccion), c.margenLocales, g.ivaPct, String(d)).supera;
        const r = await t.put(plu, 'descuentoPct', d);
        assert.strictEqual(r.status === 400, front, `${plu} d=${d}: front supera=${front}, back ${r.status} ${r.body.error || ''}`);
        if (front) {
          vistoSupera = true;
          assert.match(r.body.error, /^Con ese descuento el precio supera el de SIGA \(\$ [\d.]+\)\. Descuento mínimo: [\d.]+ %$/);
        }
      }
      assert.ok(vistoSupera, `${plu}: el barrido tiene que cruzar el límite`);
      const fz = await t.put(plu, 'descuentoPct', 0, { forzar: true });
      assert.strictEqual(fz.status, 200, `${plu} forzar`);
      assert.strictEqual(fz.body.descuentoPct, 0);
    }
    // exclusivo: barrido de centésimos del margen alrededor del máximo
    const g = await t.general();
    const c = g.codigos.find(x => x.plu === '900');
    assert.strictEqual(typeof c.margenProduccionMax, 'number');
    assert.strictEqual(c.descuentoMin, null);
    let vistoSupera = false;
    for (let k = -5; k <= 5; k++) {
      const m = Math.round((c.margenProduccionMax + k / 100) * 100) / 100;
      const front = M.chequearSigaProduccion(c, String(m), c.margenLocales, g.ivaPct).supera;
      const r = await t.put('900', 'margenProduccion', m);
      // ponytail: el front avisa con m > máximo (piso a centésimos) y el back rechaza con precio > SIGA + 0,005;
      // en ese hueco el front es más estricto (igual que en el minorista). Contrato: todo 400 del back lo avisa el front.
      if (r.status === 400) assert.ok(front, `900 m=${m}: back 400 sin aviso del front`);
      if (r.status === 400) {
        vistoSupera = true;
        assert.match(r.body.error, /^Con ese margen el precio supera el de SIGA \(\$ [\d.]+\)\. Máximo: [\d.]+ %$/);
      }
    }
    assert.ok(vistoSupera, '900: el barrido tiene que cruzar el límite');
  } finally { t.cerrar(); }
});

test('contrato: api.general.descuento manda descuentoPct Number (no string) parseado del input; null al vaciar', async () => {
  const pedidos = [];
  const { api, genModelo: M } = cargarFront(async (u, o) => { pedidos.push({ u, m: o.method, b: JSON.parse(o.body) }); return { ok: true, status: 200, json: async () => ({}) }; });
  await api.general.descuento('800', M.parsearDescuento('12,5').valor, 'v1', true);
  await api.general.descuento('800', M.parsearDescuento('').valor, 'v1');
  assert.match(pedidos[0].u, /\/codigos\/800\/descuento$/);
  assert.strictEqual(pedidos[0].m, 'PUT');
  assert.deepStrictEqual(pedidos[0].b, { descuentoPct: 12.5, actualizado: 'v1', forzar: true });
  assert.deepStrictEqual(pedidos[1].b, { descuentoPct: null, actualizado: 'v1' });
});

test('contrato: igualar-produccion da descuento en la variante y margen en el exclusivo; el front lo muestra igual a SIGA', async () => {
  const t = await montar();
  try {
    const { genModelo: M } = cargarFront();
    t.precios.set('500', 31.47);
    await t.put('500', 'margenProduccion', 137.3, { forzar: true });
    t.precios.set('801', 14.03);
    t.precios.set('901', 33.71);
    for (const plu of ['801', '901']) {
      const r = await t.pedir('POST', `/codigos/${plu}/igualar-produccion`, { actualizado: (await t.fila(plu)).actualizado });
      assert.strictEqual(r.status, 200, plu);
      const g = await t.general();
      const c = g.codigos.find(x => x.plu === plu);
      if (plu === '801') {
        assert.strictEqual(typeof r.body.descuentoPct, 'number');
        assert.strictEqual(c.descuentoPct, r.body.descuentoPct);
      } else { // exclusivo sin margen previo: igualar lo calcula, sin descuento
        assert.strictEqual(typeof r.body.margenProduccion, 'number');
        assert.strictEqual(r.body.descuentoPct ?? null, null);
        assert.deepStrictEqual([c.margenProduccion, c.descuentoPct], [r.body.margenProduccion, null]);
        assert.ok(Math.abs(r.body.margenProduccion - (33.71 / c.costoVenta - 1) * 100) < 1e-6, `igualar sin IVA: ${r.body.margenProduccion}`);
        assert.strictEqual(c.margenProduccionMax, Math.floor((33.71 / c.costoVenta - 1) * 100 * 100) / 100);
        assert.strictEqual(c.precioProduccion, c.precioSiga);
      }
      const vivo = M.precioProduccionVivo(c, txt(c.margenProduccion), c.margenLocales, g.ivaPct);
      assert.strictEqual(vivo, c.precioSiga, `${plu}: front ${vivo} vs SIGA ${c.precioSiga}`);
      assert.strictEqual(M.estadoVista(c), 'sin-validar');
    }
  } finally { t.cerrar(); }
});

test('contrato pesable: minorista por kg, pack por unidad; factorUnidad y precio en vivo back == front (SIGA y precio-minorista)', async () => {
  const t = await montar();
  try {
    const { genModelo: M } = cargarFront();
    const r = await t.pedir('POST', '/codigos', { plu: '600', dueno: (await t.fila('500')).dueno, kgMP: 0.45, tipo: 'minorista', venta: 'kg', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const rv = await t.pedir('POST', '/codigos', { plu: '810', tipo: 'mayorista', variante: { deMinorista: '600', tipo: 'pack' }, insumos: [] });
    assert.strictEqual(rv.status, 200, JSON.stringify(rv.body));
    t.precios.set('600', 77.13);
    assert.strictEqual((await t.put('810', 'descuentoPct', 3.7)).status, 200);
    const revisar = async base => {
      const g = await t.general();
      const min = g.codigos.find(x => x.plu === '600');
      const c = g.codigos.find(x => x.plu === '810');
      assert.strictEqual(c.baseDescuento, base);
      assert.strictEqual(c.factorUnidad, 0.45);
      assert.strictEqual(M.factorUnidad(c, min), c.factorUnidad);
      assert.strictEqual(M.precioProduccionVivo(c, txt(c.margenProduccion), c.margenLocales, g.ivaPct, txt(c.descuentoPct)), c.precioProduccion);
      return { g, min, c };
    };
    const s = await revisar('siga-minorista');
    assert.strictEqual(s.c.baseMinorista, 77.13);
    assert.strictEqual(s.c.precioSinDescuento, Math.round(77.13 * 0.45 * 100) / 100);
    const m = await t.put('600', 'margenProduccion', 41.3, { forzar: true });
    assert.strictEqual((await t.pedir('POST', '/codigos/600/validar-produccion', { actualizado: m.body.actualizado })).status, 200);
    const { g, min, c } = await revisar('precio-minorista');
    assert.strictEqual(M.baseVarianteViva(c, min, txt(min.margenProduccion), g.margenLocales, g.ivaPct), c.precioSinDescuento);
  } finally { t.cerrar(); }
});
