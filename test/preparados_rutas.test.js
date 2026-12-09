'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Endpoints /api/distribucion/preparado/* y calcularFactLive. Igual que
// rutas_distribucion_redistribucion.test.js: se extrae el bloque del fuente y se evalúa con
// query/getPool/leerJSON y los motores simulados. Se agrega un `return` para poblar ultimaLista.
const FUENTE = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rutas_distribucion.js'), 'utf8');
const ini = FUENTE.indexOf('// ── Fact en vivo: productos facturados');
const fin = FUENTE.indexOf("router.get('/api/distribucion/recepcion'");
assert.ok(ini > 0 && fin > ini, 'no se encontró el bloque de Fact en vivo / preparados');
const BLOQUE = FUENTE.slice(ini, fin) + '\nreturn { ultimaLista, calcularFactLive, marcarPrep, estadoPreparadosOVacio, prepSinFact };';

const SUCS = { riv: { idSucursal: 5, idCliente: 105 }, ramallo: { idSucursal: 9, idCliente: 109 }, urq: { idSucursal: 2, idCliente: 102 } };
const PRODUCTOS = { 100: 'Arroz', 200: 'Queso', 300: 'Yerba' };
const BARRAS = { '7790000000100': [100], '17790000000100': [100], '7790000000999': [100, 200] };

function montar({ ventas = [], recRows = [], alm = [], pes = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-rutas-'));
  const sqls = [];
  const rutas = {};
  const reg = m => (r, fn) => { rutas[m + ' ' + r] = fn; };
  const getPool = async () => ({
    request() {
      const params = {};
      return {
        input(k, v) { params[k] = v; return this; },
        async query(sql) {
          if (/CodigoDeBarras/.test(sql)) {
            const ids = BARRAS[params.c] || [];
            return { recordset: ids.map(id => ({ IdProducto: id, NombreProducto: PRODUCTOS[id] })) };
          }
          const ids = Object.values(params).map(Number).filter(id => PRODUCTOS[id]);
          return { recordset: ids.map(id => ({ IdProducto: id, NombreProducto: PRODUCTOS[id] })) };
        },
      };
    },
  });
  const deps = {
    prep: require('../lib/preparados'), path, DATA_DIR: dir, getPool,
    query: async sql => { sqls.push(sql); return /REC-SUC/.test(sql) ? recRows : ventas; },
    leerJSON: (p, def) => (p === 'DIST' ? { sucursales: SUCS } : p === 'PRES' ? { 100: { unidadesPorBulto: 12 } } : def),
    DISTRIB_CONFIG_PATH: 'DIST', PRESENTACIONES_COMPRA_PATH: 'PRES',
    presentacionDistribucion: p => p,
    ALM_FACT_KEY: { riv: 'riv', urq: 'urq', sanPedro: 'sanpedro', sucursal9: 'ramallo' },
    err400: msg => Object.assign(new Error(msg), { status: 400 }),
    calcularDistribucionAlmacen: async () => { int.ultimaLista.almacen = { ts: Date.now(), filas: alm }; },
    calcularDistribucionPesables: async () => { int.ultimaLista.pesables = { ts: Date.now(), filas: pes }; },
    router: { get: reg('GET'), post: reg('POST') },
    console: { error() {} },
  };
  // Helpers de Siga extraídos a lib/reparto_siga.js (E2): se inyectan con las mismas dobles.
  Object.assign(deps, require('../lib/reparto_siga')({ query: deps.query, getPool, leerJSON: deps.leerJSON,
    DISTRIB_CONFIG_PATH: 'DIST', PRESENTACIONES_COMPRA_PATH: 'PRES' }));
  const int = new Function(...Object.keys(deps), BLOQUE)(...Object.values(deps));
  const llamar = async (ruta, { body = {}, query: q = {}, usuario = 'ana' } = {}) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await rutas[ruta]({ body, query: q, path: ruta, session: { user: { usuario } } }, res);
    return res;
  };
  const store = () => JSON.parse(fs.readFileSync(path.join(dir, 'preparados.json'), 'utf8'));
  const limpiar = () => fs.rmSync(dir, { recursive: true, force: true });
  return { llamar, store, limpiar, sqls, int, dir };
}

// Igual que el front: barras o PLU → pedirCantidad → /agregar con la cantidad (default: la sugerida).
async function escanear(m, opts) {
  const r = await m.llamar('POST /api/distribucion/preparado/escanear', opts);
  if (!r.body || !r.body.pedirCantidad) return r;
  const { suc, cant } = opts.body;
  return m.llamar('POST /api/distribucion/preparado/agregar', { ...opts, body: { suc, plu: r.body.plu, cant: cant ?? r.body.sugerida, extra: false } });
}

// riv pide 8 de Arroz (Almacén); ramallo (enviar-key sucursal9) pide 5; nadie pide Queso.
const ALM = [{ plu: 100, enviar: { riv: 8, sucursal9: 5, urq: 'Fact' } }, { plu: 200, enviar: { riv: 0 } }];

test('escanear pedido: registra con meta = enviar de la lista y estado parcial', async (t) => {
  const m = montar({ alm: ALM }); t.after(m.limpiar);
  const r = await escanear(m, { body: { suc: 'riv', codigo: '7790000000100' } });
  assert.strictEqual(r.code, 200);
  assert.deepStrictEqual(r.body.fila, { suc: 'riv', plu: 100, nombre: 'Arroz', cant: 1, meta: 8, extra: false, estado: 'parcial' });
  assert.strictEqual(m.store().eventos[0].usuario, 'ana');
});

test('escanear caja (14 dígitos) suma unidadesPorBulto', async (t) => {
  const m = montar({ alm: ALM }); t.after(m.limpiar);
  const r = await escanear(m, { body: { suc: 'riv', codigo: '17790000000100' } });
  assert.strictEqual(r.body.fila.cant, 12);
  assert.strictEqual(r.body.fila.estado, 'completo');
});

test('Almacén: clave config ramallo se traduce a enviar-key sucursal9 para la meta', async (t) => {
  const m = montar({ alm: ALM }); t.after(m.limpiar);
  const r = await escanear(m, { body: { suc: 'ramallo', codigo: '7790000000100' } });
  assert.strictEqual(r.body.fila.meta, 5);
});

test('escanear no pedido → {ok, noPedido} y NO registra; agregar extra sí registra', async (t) => {
  const m = montar({ alm: ALM }); t.after(m.limpiar);
  const r = await escanear(m, { body: { suc: 'urq', codigo: '7790000000100' } });
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.body.ok, true);
  assert.strictEqual(r.body.noPedido, true);
  assert.strictEqual(r.body.fila, undefined);
  assert.throws(() => m.store());   // no se creó el archivo
  const a = await m.llamar('POST /api/distribucion/preparado/agregar', { body: { suc: 'urq', plu: 100, cant: 2, extra: true } });
  assert.deepStrictEqual(a.body.fila, { suc: 'urq', plu: 100, nombre: 'Arroz', cant: 2, meta: null, extra: true, estado: 'completo' });
});

test('código desconocido → 404 {desconocido}; ambiguo → 400; inválido → 400', async (t) => {
  const m = montar({ alm: ALM }); t.after(m.limpiar);
  const d = await escanear(m, { body: { suc: 'riv', codigo: '1234' } });
  assert.strictEqual(d.code, 404);
  assert.strictEqual(d.body.desconocido, true);
  const a = await escanear(m, { body: { suc: 'riv', codigo: '7790000000999' } });
  assert.strictEqual(a.code, 400);
  assert.match(a.body.error, /ambiguo/);
  const i = await escanear(m, { body: { suc: 'riv', codigo: "1' OR 1=1" } });
  assert.strictEqual(i.code, 400);
  const s = await escanear(m, { body: { suc: 'toString', codigo: '7790000000100' } });
  assert.strictEqual(s.code, 400);
});

test('deshacer: solo el último evento del propio usuario', async (t) => {
  const m = montar({ alm: ALM }); t.after(m.limpiar);
  await escanear(m, { body: { suc: 'riv', codigo: '7790000000100' }, usuario: 'ana' });
  const otro = await m.llamar('POST /api/distribucion/preparado/deshacer', { body: { suc: 'riv' }, usuario: 'beto' });
  assert.strictEqual(otro.code, 400);
  assert.strictEqual(m.store().eventos[0].anulado, false);
  const ok = await m.llamar('POST /api/distribucion/preparado/deshacer', { body: { suc: 'riv' }, usuario: 'ana' });
  assert.strictEqual(ok.code, 200);
  assert.strictEqual(ok.body.fila.cant, 0);
  assert.strictEqual(m.store().eventos[0].anulado, true);
});

test('editar fija el total con un ajuste; a 0 deja sin preparado; sin vigente → 400; negativo → 400', async (t) => {
  const m = montar({ alm: ALM }); t.after(m.limpiar);
  await escanear(m, { body: { suc: 'riv', codigo: '17790000000100' } });   // 12
  const e5 = await m.llamar('POST /api/distribucion/preparado/editar', { body: { suc: 'riv', plu: 100, cant: 5 } });
  assert.deepStrictEqual([e5.body.fila.cant, e5.body.fila.meta, e5.body.fila.estado], [5, 8, 'parcial']);
  assert.strictEqual(m.store().eventos.at(-1).tipo, 'ajuste');
  assert.strictEqual(m.store().eventos.at(-1).cant, -7);
  const e0 = await m.llamar('POST /api/distribucion/preparado/editar', { body: { suc: 'riv', plu: 100, cant: 0 } });
  assert.deepStrictEqual([e0.body.fila.cant, e0.body.fila.estado], [0, null]);
  const sin = await m.llamar('POST /api/distribucion/preparado/editar', { body: { suc: 'riv', plu: 100, cant: 3 } });
  assert.strictEqual(sin.code, 400);
  const neg = await m.llamar('POST /api/distribucion/preparado/editar', { body: { suc: 'riv', plu: 100, cant: -1 } });
  assert.strictEqual(neg.code, 400);
});

test('GET preparado: totales por plu con nombre; suc inválida → 400', async (t) => {
  const m = montar({ alm: ALM }); t.after(m.limpiar);
  await escanear(m, { body: { suc: 'riv', codigo: '7790000000100' } });
  const r = await m.llamar('GET /api/distribucion/preparado', { query: { suc: 'riv' } });
  assert.deepStrictEqual(r.body.filas, [{ plu: 100, nombre: 'Arroz', cant: 1, meta: 8, extra: false, estado: 'parcial' }]);
  assert.deepStrictEqual(r.body.vencidos, []);
  assert.strictEqual((await m.llamar('GET /api/distribucion/preparado', { query: {} })).code, 400);
});

test('calcularFactLive: mismo shape que antes (recByKey + Set de plu por sucursal)', async (t) => {
  const m = montar({
    recRows: [{ IdSucursal: 5, Ult: '2026-12-08 07:00:00' }, { IdSucursal: 9, Ult: '2026-12-07 07:00:00' }],
    ventas: [{ IdCliente: 105, IdProducto: 100, Primera: '2026-12-08 09:00:00', Ultima: '2026-12-08 10:00:00', Cant: 3 },
      { IdCliente: 105, IdProducto: 200, Primera: '2026-12-08 09:00:00', Ultima: '2026-12-08 09:00:00', Cant: 1 },
      { IdCliente: 109, IdProducto: 300, Primera: '2026-12-08 09:00:00', Ultima: '2026-12-08 09:00:00', Cant: 2 },
      { IdCliente: 999, IdProducto: 300, Primera: '2026-12-08 09:00:00', Ultima: '2026-12-08 09:00:00', Cant: 2 }],
  });
  t.after(m.limpiar);
  const f = await m.int.calcularFactLive();
  assert.deepStrictEqual(f.recByKey, { riv: '2026-12-08 07:00:00', ramallo: '2026-12-07 07:00:00' });
  assert.deepStrictEqual(Object.fromEntries(Object.entries(f.factByKey).map(([k, s]) => [k, [...s]])), { riv: [100, 200], ramallo: [300] });
  const sqlVentas = m.sqls.find(s => /VentasProductos/.test(s));
  assert.match(sqlVentas, /v\.IdCliente = 105 AND v\.Fecha > '2026-12-08 07:00:00'/);
  assert.doesNotMatch(sqlVentas, /IdCliente = 102/);   // urq sin REC-SUC no consulta
});

test('marcarPrep: parcial deja enviar numérico = meta − cant; completo/cotizado → Prep; Fact no se toca', (t) => {
  const m = montar(); t.after(m.limpiar);
  const filas = [{ plu: 100, enviar: { riv: 8, sucursal9: 5, urq: 'Fact' }, factSucs: ['urq'] }];
  const tot = { riv: { 100: { cant: 5, meta: 8, estado: 'parcial' } }, urq: { 100: { cant: 3, meta: 3, estado: 'completo' } },
    ramallo: { 100: { cant: 9, meta: 5, estado: 'cotizado' } } };
  m.int.marcarPrep(filas, tot, suc => ({ riv: 'riv', urq: 'urq', ramallo: 'sucursal9' })[suc]);
  const [f] = filas;
  assert.deepStrictEqual(f.enviar, { riv: 3, sucursal9: 'Prep', urq: 'Fact' });
  assert.deepStrictEqual([...f.prepSucs].sort(), ['riv', 'sucursal9']);
  assert.deepStrictEqual(f.prep.riv, { cant: 5, meta: 8, estado: 'parcial' });
  assert.deepStrictEqual(f.factSucs, ['urq']);
  // parcial pasado de la meta no da negativo
  const g = [{ plu: 100, enviar: { riv: 8 } }];
  m.int.marcarPrep(g, { riv: { 100: { cant: 9, meta: 8, estado: 'parcial' } } }, s => s);
  assert.strictEqual(g[0].enviar.riv, 0);
});

test('preparados.json corrupto: las listas siguen sin preparados (no tira, no sobrescribe)', async (t) => {
  const m = montar(); t.after(m.limpiar);
  const ruta = path.join(m.dir, 'preparados.json');
  fs.writeFileSync(ruta, '{roto');
  assert.deepStrictEqual(await m.int.estadoPreparadosOVacio(), { eventos: [] });
  assert.strictEqual(fs.readFileSync(ruta, 'utf8'), '{roto');
});

test('prepSinFact: facturado a la sucursal → sus eventos dejan de contar (Fact reemplaza a Prep)', (t) => {
  const m = montar(); t.after(m.limpiar);
  const ev = [{ suc: 'riv', plu: 100, cant: 8 }, { suc: 'riv', plu: 200, cant: 1 }, { suc: 'urq', plu: 100, cant: 2 }];
  const r = m.int.prepSinFact(ev, { riv: new Set([100]) });
  assert.deepStrictEqual(r, [{ suc: 'riv', plu: 200, cant: 1 }, { suc: 'urq', plu: 100, cant: 2 }]);
});

test('escanear un producto cotizado sin preparar: nace cotizado y NO resta Central', async (t) => {
  const m = montar({
    alm: [{ plu: 100, enviar: { riv: 8 } }],
    recRows: [{ IdSucursal: 5, Ult: '2026-12-08 07:00:00' }],
    ventas: [{ IdCliente: 105, IdProducto: 100, Primera: '2026-12-08 09:00:00', Ultima: '2026-12-08 09:30:00', Cant: 8 }],
  });
  t.after(m.limpiar);
  const r = await escanear(m, { body: { suc: 'riv', codigo: '7790000000100' } });
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.body.fila.estado, 'parcial');   // 1 de 8: sigue mostrando lo que falta
  const ev = m.store().eventos;
  assert.strictEqual(ev[0].cotizadoAt, '2026-12-08T09:30:00');
  const prep = require('../lib/preparados');
  assert.deepStrictEqual(prep.restoPorPlu(ev, { riv: '2026-12-08 07:00:00' }), {});
  // y se puede deshacer aunque nació cotizado
  const d = await m.llamar('POST /api/distribucion/preparado/deshacer', { body: { suc: 'riv' } });
  assert.strictEqual(d.code, 200);
  assert.strictEqual(d.body.fila.estado, null);
});

test('ya facturado (enviar Fact): escanear da noPedido, no toma la cantidad cotizada como meta', async (t) => {
  const m = montar({
    alm: [{ plu: 100, enviar: { riv: 'Fact' } }],
    recRows: [{ IdSucursal: 5, Ult: '2026-12-08 07:00:00' }],
    ventas: [{ IdCliente: 105, IdProducto: 100, Primera: '2026-12-08 09:00:00', Ultima: '2026-12-08 09:00:00', Cant: 4 }],
  });
  t.after(m.limpiar);
  const r = await escanear(m, { body: { suc: 'riv', codigo: '7790000000100' } });
  assert.strictEqual(r.body.noPedido, true);
});

test('barras o PLU: escanear NO registra y pide cantidad (sugerida 1, caja = unidades); balanza registra directo con el peso', async (t) => {
  const m = montar({ alm: ALM }); t.after(m.limpiar);
  const llamar = codigo => m.llamar('POST /api/distribucion/preparado/escanear', { body: { suc: 'riv', codigo } });
  const b = await llamar('7790000000100');
  assert.deepStrictEqual([b.body.pedirCantidad, b.body.plu, b.body.sugerida], [true, 100, 1]);
  assert.strictEqual((await llamar('17790000000100')).body.sugerida, 12);
  const p = await llamar('100');
  assert.deepStrictEqual([p.body.pedirCantidad, p.body.plu, p.body.nombre], [true, 100, 'Arroz']);
  assert.throws(() => m.store());   // nada registrado todavía
  const bal = await llamar('2000100015001');
  assert.strictEqual(bal.body.pedirCantidad, undefined);
  assert.deepStrictEqual([bal.body.fila.plu, bal.body.fila.cant, bal.body.fila.meta], [100, 1.5, 8]);
});
