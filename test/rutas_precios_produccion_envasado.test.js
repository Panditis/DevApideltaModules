'use strict';
// Envasado en el editor de Producción: rediseño F2 (spec 2026-11-20) + envasado simple (spec 2026-11-24). Árbol familia ›
// variedad, alta/renombrado/baja por nodo, Códigos con granel/envase/tapa/extras por presentación, precarga con propuesta,
// rutas retiradas (granel por variedad, costo por familia, insumos de envasado) y migración perezosa sin perder datos.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const rutas = require('../routes/rutas_precios_produccion');
const produccion = require('../lib/precios_produccion');

const EN_SIGA = { 900: 'MIEL GRANEL', 901: 'MIEL 500', 902: 'MIEL 1KG', 903: 'MIEL 250', 910: 'MIEL ALFALFA GRANEL', 6334: 'ENVASE', 6335: 'TAPA', 6400: 'ETIQUETA', 6401: 'PRECINTO' };
// Forma VIEJA (pre 2026-11-24): granel por variedad, roles de insumo, catálogo y costo por familia. Se migra al leer.
const DATOS = { productos: {
  'p-miel-pradera': { tipo: 'envasado', familia: 'Miel', nombre: 'Pradera', granelPlu: '900', creado: '2026-01-01', insumosDelta: { extras: [] },
    presentaciones: { 901: { kgPorUnidad: 0.5, minutosPorUnidad: 2, componentes: [{ plu: '6334', cantidad: 1, rol: 'envase' }, { plu: '6335', cantidad: 1, rol: 'tapa' }, { plu: '6400', cantidad: 1, rol: 'etiqueta' }],
      validado: { fecha: 'x', costos: {} } } } },
  'p-miel-alfalfa': { tipo: 'envasado', familia: 'Miel', nombre: 'Alfalfa', granelPlu: '910', presentaciones: {} },
}, familias: { Miel: { costoKg: 50, catalogoInsumos: [{ plu: '6334', cantidad: 1 }], minutosDefault: 3 } } };

async function montar({ formula = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envasado-'));
  fs.writeFileSync(path.join(dir, 'recetas_produccion.json'), JSON.stringify(DATOS));
  const estado = { sigaCaido: false };
  const query = async (sql) => {
    if (estado.sigaCaido) throw new Error('timeout SQL');
    if (/FROM ProductosComponentes/.test(sql)) return formula.componentes || [];
    if (/SELECT TOP 1 NombreProducto/.test(sql)) return formula.nombre ? [{ nombre: formula.nombre }] : [];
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
  const crudo = (metodo, url, body) => fetch(base + url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const pedir = async (metodo, url, body) => { const r = await crudo(metodo, url, body); return { status: r.status, ...(await r.json()) }; };
  const archivo = () => JSON.parse(fs.readFileSync(path.join(dir, 'recetas_produccion.json'), 'utf8'));
  const escribir = d => fs.writeFileSync(path.join(dir, 'recetas_produccion.json'), JSON.stringify(d));
  return { pedir, crudo, archivo, escribir, estado, cerrar: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('GET arbol: familias A→Z y variedades A→Z con cantidad de PLUs y actualizado (sin costoKg ni granelPlu)', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('GET', '/envasado/arbol');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.familias, [{ familia: 'Miel', variedades: [
      { id: 'p-miel-alfalfa', nombre: 'Alfalfa', plus: 0, actualizado: '' },
      { id: 'p-miel-pradera', nombre: 'Pradera', plus: 1, actualizado: '' },
    ] }]);
  } finally { m.cerrar(); }
});

test('POST variedades: alta sin granel (familia nueva o existente); nombre repetido en la familia; "~" no es familia', async () => {
  const m = await montar();
  try {
    const ok = await m.pedir('POST', '/envasado/variedades', { familia: 'Miel', nombre: 'Monte', granelPlu: '902' });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.id, 'p-miel-monte');
    const p = m.archivo().productos['p-miel-monte'];
    assert.deepStrictEqual([p.tipo, p.familia, p.nombre, p.presentaciones, 'granelPlu' in p], ['envasado', 'Miel', 'Monte', {}, false]);
    assert.ok(ok.producto.actualizado && ok.producto.creado);
    assert.match((await m.pedir('POST', '/envasado/variedades', { familia: 'miel', nombre: 'pradera' })).error, /ya existe/);
    assert.match((await m.pedir('POST', '/envasado/variedades', { familia: '~', nombre: 'Y' })).error, /familia/);
    assert.match((await m.pedir('POST', '/envasado/variedades', { familia: 'Miel' })).error, /nombre/);
    m.estado.sigaCaido = true; // ya no consulta SIGA
    assert.strictEqual((await m.pedir('POST', '/envasado/variedades', { familia: 'Nueva', nombre: 'Y' })).status, 200);
  } finally { m.cerrar(); }
});

test('PUT envasado/variedades/:id: renombra con actualizado (409 si quedó viejo); conserva PLUs, validados y creado', async () => {
  const m = await montar();
  try {
    const ok = await m.pedir('PUT', '/envasado/variedades/p-miel-pradera', { nombre: 'Pradera Sur', actualizado: '' });
    assert.strictEqual(ok.status, 200);
    assert.deepStrictEqual([ok.id, ok.producto.nombre, typeof ok.actualizado], ['p-miel-pradera', 'Pradera Sur', 'string']);
    const p = m.archivo().productos['p-miel-pradera'];
    assert.deepStrictEqual([p.nombre, p.creado, p.presentaciones[901].granelPlu], ['Pradera Sur', '2026-01-01', '900']);
    assert.ok(p.presentaciones[901].validado);
    const viejo = await m.pedir('PUT', '/envasado/variedades/p-miel-pradera', { nombre: 'Otra', actualizado: '' });
    assert.deepStrictEqual([viejo.status, viejo.actualizado], [409, ok.actualizado]);
    assert.match((await m.pedir('PUT', '/envasado/variedades/p-miel-pradera', { nombre: 'alfalfa', actualizado: ok.actualizado })).error, /ya existe/);
    assert.match((await m.pedir('PUT', '/envasado/variedades/p-miel-pradera', { nombre: 'X' })).error, /actualizado/);
    assert.match((await m.pedir('PUT', '/envasado/variedades/p-nada', { nombre: 'X', actualizado: '' })).error, /no encontrado/);
  } finally { m.cerrar(); }
});

test('PUT/DELETE familias: renombra y borra variedades; datos.familias desaparece del archivo', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('PUT', '/envasado/familias/Miel', { nombre: 'Mieles' });
    assert.strictEqual(r.status, 200);
    const d = m.archivo();
    assert.deepStrictEqual(Object.values(d.productos).map(p => p.familia), ['Mieles', 'Mieles']);
    assert.ok(!('familias' in d));
    assert.match((await m.pedir('PUT', '/envasado/familias/Nada', { nombre: 'X' })).error, /no encontrada/);
    const b = await m.pedir('DELETE', '/envasado/familias/Mieles');
    assert.deepStrictEqual(b.borrados.sort(), ['p-miel-alfalfa', 'p-miel-pradera']);
    assert.deepStrictEqual(m.archivo(), { productos: {} });
  } finally { m.cerrar(); }
});

test('familia vacía viaja como "~": renombrar y borrar variedades sin familia', async () => {
  const m = await montar();
  try {
    assert.strictEqual((await m.pedir('POST', '/envasado/variedades', { familia: '', nombre: 'Suelta' })).status, 200);
    assert.strictEqual((await m.pedir('PUT', '/envasado/familias/~', { nombre: 'Sueltas' })).status, 200);
    assert.strictEqual(m.archivo().productos['p-suelta'].familia, 'Sueltas');
    await m.pedir('POST', '/envasado/variedades', { familia: '', nombre: 'Otra' });
    assert.deepStrictEqual((await m.pedir('DELETE', '/envasado/familias/~')).borrados, ['p-otra']);
  } finally { m.cerrar(); }
});

test('rutas retiradas: granel por variedad y costo por familia ya no existen (404); insumos de un envasado → { error }', async () => {
  const m = await montar();
  try {
    assert.strictEqual((await m.crudo('GET', '/productos/p-miel-pradera/granel')).status, 404);
    assert.strictEqual((await m.crudo('PUT', '/productos/p-miel-pradera/granel', { nombre: 'x', granelPlu: '900', actualizado: '' })).status, 404);
    assert.strictEqual((await m.crudo('PUT', '/familias/Miel/costo', { costoKg: 1 })).status, 404);
    const antes = m.archivo();
    for (const [metodo, url, body] of [['GET', '/productos/p-miel-pradera/insumos'], ['GET', '/productos/p-miel-pradera/insumos/propuesta'],
      ['PUT', '/productos/p-miel-pradera/insumos/base', { actualizado: '', catalogo: [] }], ['PUT', '/productos/p-miel-pradera/insumos/variedad', { actualizado: '', delta: null }],
      ['POST', '/productos/p-miel-pradera/insumos/aplicar', { que: 'minutos', alcance: 'producto' }]]) {
      const r = await m.pedir(metodo, url, body);
      assert.deepStrictEqual([r.status, r.error], [200, 'Envasado no usa catálogo de insumos'], `${metodo} ${url}`);
    }
    assert.deepStrictEqual(m.archivo(), antes);
  } finally { m.cerrar(); }
});

test('GET codigos (envasado): forma amistosa con granel/envase/tapa/extras y nombres de SIGA; migra la forma vieja al leer', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('GET', '/productos/p-miel-pradera/codigos');
    assert.deepStrictEqual(r, { status: 200, id: 'p-miel-pradera', tipo: 'envasado', recetaId: null, actualizado: '', codigos: [{
      plu: '901', sinSiga: false, nombre: 'MIEL 500', kgPorUnidad: 0.5, granelPlu: '900', granelNombre: 'MIEL GRANEL',
      envase: { plu: '6334', nombre: 'ENVASE', cantidad: 1 }, tapa: { plu: '6335', nombre: 'TAPA', cantidad: 1 },
      extras: [{ plu: '6400', nombre: 'ETIQUETA', cantidad: 1 }], minutosPorUnidad: 2, mayorista: null }] });
    m.estado.sigaCaido = true; // lectura: sin SIGA, nombres null (no bloquea)
    const sin = await m.pedir('GET', '/productos/p-miel-pradera/codigos');
    assert.deepStrictEqual([sin.status, sin.codigos[0].granelNombre, sin.codigos[0].granelPlu], [200, null, '900']);
  } finally { m.cerrar(); }
});

test('PUT codigos (envasado): guarda la forma nueva; validado se conserva; minutos omitidos = sin MO; quitados', async () => {
  const m = await montar();
  try {
    const r = await m.pedir('PUT', '/productos/p-miel-pradera/codigos', { actualizado: '', codigos: [
      { plu: '902', kgPorUnidad: 1, granelPlu: '910', envase: { plu: '6334' }, extras: [{ plu: '6400', cantidad: 2 }, { plu: '6401', cantidad: 1 }], minutosPorUnidad: 1.5 },
      { plu: '903', kgPorUnidad: 0.25, granelPlu: '900' },
    ] });
    assert.strictEqual(r.status, 200, r.error);
    assert.deepStrictEqual(r.quitados, ['901']);
    assert.deepStrictEqual(r.codigos.map(c => [c.plu, c.granelPlu, c.envase && c.envase.cantidad, c.tapa, c.extras.length, c.minutosPorUnidad]),
      [['902', '910', 1, null, 2, 1.5], ['903', '900', null, null, 0, null]]);
    const p = m.archivo().productos['p-miel-pradera'];
    assert.deepStrictEqual(p.presentaciones, {
      902: { kgPorUnidad: 1, granelPlu: '910', minutosPorUnidad: 1.5, componentes: [{ plu: '6334', cantidad: 1, rol: 'envase' }, { plu: '6400', cantidad: 2, rol: 'extra' }, { plu: '6401', cantidad: 1, rol: 'extra' }] },
      903: { kgPorUnidad: 0.25, granelPlu: '900', componentes: [] },
    });
    assert.ok(!('granelPlu' in p) && !('insumosDelta' in p) && !('familias' in m.archivo()));
    // Re-guardar 902 sin minutos → sin MO; conserva validado.
    const d = m.archivo();
    const pr = d.productos['p-miel-pradera'];
    m.escribir({ ...d, productos: { ...d.productos, 'p-miel-pradera': { ...pr, presentaciones: { ...pr.presentaciones, 902: { ...pr.presentaciones['902'], validado: { fecha: 'v', costos: {} } } } } } });
    const r2 = await m.pedir('PUT', '/productos/p-miel-pradera/codigos', { actualizado: r.actualizado, codigos: [{ plu: '902', kgPorUnidad: 1, granelPlu: '910' }] });
    assert.strictEqual(r2.status, 200, r2.error);
    const p2 = m.archivo().productos['p-miel-pradera'].presentaciones;
    assert.deepStrictEqual(p2, { 902: { kgPorUnidad: 1, granelPlu: '910', componentes: [], validado: { fecha: 'v', costos: {} } } });
  } finally { m.cerrar(); }
});

test('PUT codigos (envasado): errores por fila con el prefijo de la celda, nada se guarda; 409 sello viejo; 503 sin escribir', async () => {
  const m = await montar();
  try {
    const antes = m.archivo();
    const r = await m.pedir('PUT', '/productos/p-miel-pradera/codigos', { actualizado: '', codigos: [
      { plu: '901', kgPorUnidad: 0.5, granelPlu: '900', envase: { plu: '6334' } }, // válida
      { plu: '902', kgPorUnidad: 1, granelPlu: '903' }, // granel = PLU de venta de otra fila del lote
      { plu: '903', kgPorUnidad: 1, granelPlu: '5555' }, // granel inexistente en SIGA
      { plu: '904', kgPorUnidad: 1, granelPlu: '900' }, // código inexistente en SIGA
      { plu: '901', kgPorUnidad: 1, granelPlu: '900' }, // repetido
      { plu: '902', kgPorUnidad: 1, granelPlu: '900', tapa: { plu: '6335' }, extras: [{ plu: '6335', cantidad: 1 }] },
      { plu: '903', kgPorUnidad: 0, granelPlu: '900' },
      { plu: '903', kgPorUnidad: 1, granelPlu: '900', extras: [{ plu: '7777', cantidad: 1 }] },
    ] });
    assert.strictEqual(r.status, 200);
    assert.match(r.error, /no se guardó nada/);
    assert.deepStrictEqual(r.errores.map(e => [e.fila, e.plu, e.error.split(':')[0]]), [
      [1, '902', 'granelPlu'], [2, '903', 'granelPlu'], [3, '904', 'plu'], [4, '901', 'plu'], [5, '902', 'plu'], [6, '903', 'plu'], [7, '903', 'plu']]);
    assert.match(r.errores[1].error, /5555 no existe en SIGA/);
    const sinRep = await m.pedir('PUT', '/productos/p-miel-pradera/codigos', { actualizado: '', codigos: [
      { plu: '902', kgPorUnidad: 1, granelPlu: '900', tapa: { plu: '6335' }, extras: [{ plu: '6335', cantidad: 1 }] },
      { plu: '903', kgPorUnidad: 0, granelPlu: '900' },
      { plu: '901', kgPorUnidad: 1, granelPlu: '900', extras: [{ plu: '7777', cantidad: 1 }] },
      { plu: '910', kgPorUnidad: 1, granelPlu: '901' }, // granel = PLU de venta propio de la variedad
    ] });
    assert.deepStrictEqual(sinRep.errores.map(e => e.error.split(':')[0]), ['extras[0].plu', 'kgPorUnidad', 'extras[0].plu', 'granelPlu']);
    assert.match(sinRep.errores[2].error, /7777 no existe en SIGA/);
    assert.deepStrictEqual(m.archivo(), antes);
    const viejo = await m.pedir('PUT', '/productos/p-miel-pradera/codigos', { actualizado: 'viejo', codigos: [{ plu: '901', kgPorUnidad: 0.5, granelPlu: '900' }] });
    assert.strictEqual(viejo.status, 409);
    m.estado.sigaCaido = true;
    const caido = await m.pedir('PUT', '/productos/p-miel-pradera/codigos', { actualizado: '', codigos: [{ plu: '901', kgPorUnidad: 0.5, granelPlu: '900' }] });
    assert.strictEqual(caido.status, 503);
    assert.deepStrictEqual(m.archivo(), antes);
  } finally { m.cerrar(); }
});

test('precarga: fórmula de SIGA → propuesta (materia prima, envase, tapa, extras) sin escribir; SIGA caído → 503', async () => {
  const formula = { nombre: 'MIEL 500', componentes: [
    { plu: '900', nombre: 'MIEL GRANEL', cantPorUnidad: 0.5, rubro: '' }, { plu: '6334', nombre: 'FRASCO 500', cantPorUnidad: 1, rubro: '' },
    { plu: '6335', nombre: 'TAPA DORADA', cantPorUnidad: 1, rubro: '' }, { plu: '6400', nombre: 'ETIQUETA', cantPorUnidad: 1, rubro: '' },
    { plu: '6401', nombre: 'BOLSA', cantPorUnidad: 1, rubro: '' }] };
  const m = await montar({ formula });
  try {
    const antes = m.archivo();
    const r = await m.pedir('GET', '/envasado/precarga/901');
    assert.strictEqual(r.status, 200, r.error);
    assert.deepStrictEqual(r.propuesta, { granelPlu: '900', granelNombre: 'MIEL GRANEL', kgPorUnidad: 0.5,
      envase: { plu: '6334', nombre: 'FRASCO 500', cantidad: 1 }, tapa: { plu: '6335', nombre: 'TAPA DORADA', cantidad: 1 },
      extras: [{ plu: '6400', nombre: 'ETIQUETA', cantidad: 1 }, { plu: '6401', nombre: 'BOLSA', cantidad: 1 }] });
    assert.deepStrictEqual([r.granelPlu, r.kgPorUnidad, r.componentes.length, 'avisoGranel' in r], ['900', 0.5, 4, false]);
    assert.deepStrictEqual(m.archivo(), antes);
    m.estado.sigaCaido = true;
    assert.strictEqual((await m.pedir('GET', '/envasado/precarga/901')).status, 503);
  } finally { m.cerrar(); }
});

test('envasadoDesdeFormula: sin fórmula → propuesta vacía; sólo empaque → sin materia prima', () => {
  const vacia = rutas.envasadoDesdeFormula({ plu: '1', nombre: 'X', componentes: [], mensaje: 'sin fórmula' });
  assert.deepStrictEqual(vacia.propuesta, { granelPlu: null, granelNombre: null, kgPorUnidad: null, envase: null, tapa: null, extras: [] });
  const soloEmpaque = rutas.envasadoDesdeFormula({ plu: '1', nombre: 'X', componentes: [{ plu: '5', nombre: 'TAPA', cantPorUnidad: 1, tipo: 'tapa' }] });
  assert.deepStrictEqual([soloEmpaque.propuesta.granelPlu, soloEmpaque.propuesta.tapa.plu], [null, '5']);
  assert.match(soloEmpaque.mensaje, /granel/);
});

// Migración con los datos de dev (data/ no se versiona): migrar es idempotente, no pierde PLUs de venta, kg ni validados, y
// guardar cada código por el lote nuevo (forma amistosa) deja el costo idéntico al migrado.
const DATOS_REALES = path.join(__dirname, '..', 'data', 'recetas_produccion.json');
test('migración Envasado (datos dev): idempotente, sin perder datos; costo idéntico tras pasar por el lote', { skip: !fs.existsSync(DATOS_REALES) && 'sin data/recetas_produccion.json' }, () => {
  const real = JSON.parse(fs.readFileSync(DATOS_REALES, 'utf8'));
  const datos = rutas.normalizarDatos(real);
  assert.ok(!('familias' in datos));
  assert.deepStrictEqual(rutas.normalizarDatos(datos), datos);
  const costoDe = plu => ({ costo: (Number(plu) % 97) + 1, fuente: 'sistema' }); // costos falsos, deterministas
  const costear = p => Object.fromEntries(Object.entries(produccion.costearProducto({ producto: p, costoDe, toleranciaPct: 0, costoHora: 3000 }).presentaciones).map(([plu, c]) => [plu, c.costoUnidad]));
  for (const [id, viejo] of Object.entries(real.productos || {})) {
    const p = datos.productos[id];
    if (!p || p.tipo !== 'envasado') continue;
    const v = produccion.normalizarEnvasado(viejo);
    assert.deepStrictEqual(Object.keys(p.presentaciones).sort(), Object.keys(v.presentaciones).sort(), id);
    for (const [plu, pr] of Object.entries(v.presentaciones)) {
      assert.deepStrictEqual([pr.kgPorUnidad, pr.validado], [(viejo.presentaciones || { [plu]: viejo })[plu].kgPorUnidad, (viejo.presentaciones || { [plu]: viejo })[plu].validado], `${id} ${plu}`);
    }
    const otros = { ...datos.productos, [id]: { ...p, presentaciones: {} } };
    const lote = Object.fromEntries(Object.entries(p.presentaciones).filter(([, pr]) => pr.granelPlu).map(([plu, pr]) => {
      const cs = pr.componentes;
      const amistosa = { ...pr, envase: cs.find(c => c.rol === 'envase'), tapa: cs.find(c => c.rol === 'tapa'), extras: cs.filter(c => c.rol === 'extra') };
      return [plu, { ...produccion.validarPresentacionEnvasada(amistosa, otros, { plu, productoId: id }), ...(pr.validado ? { validado: pr.validado } : {}) }];
    }));
    const conGranel = { ...p, presentaciones: Object.fromEntries(Object.entries(p.presentaciones).filter(([, pr]) => pr.granelPlu)) };
    assert.deepStrictEqual(costear({ ...p, presentaciones: lote }), costear(conGranel), id);
  }
});
