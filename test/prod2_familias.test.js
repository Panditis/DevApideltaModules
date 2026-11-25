'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { validarFamilia, validarCodigo } = require('../lib/prod2_modelo');
const { costoFamilia, costoCodigo } = require('../lib/prod2_costeo');
const crearRutasProd2 = require('../routes/rutas_prod2');
const { crearStore } = require('../lib/prod2_store');

const ENV_VIEJO = [{ concepto: 'Maquinaria', importe: 50 }, { concepto: 'Luz', importe: 100 }];
const FAM = () => ({ nombre: ' Miel ', pluBase: 900, costosEnvasado: { maquinaria: 50, luz: '100' } });

test('validarFamilia normaliza sin mutar; conceptos faltantes = 0', () => {
  const e = FAM();
  assert.deepStrictEqual(validarFamilia(e), {
    nombre: 'Miel', pluBase: '900', costoBaseManual: null,
    costosEnvasado: { minorista: ENV_VIEJO, mayorista: ENV_VIEJO },
  });
  assert.strictEqual(e.pluBase, 900);
  assert.strictEqual(validarFamilia({ ...e, costoBaseManual: '0' }).costoBaseManual, 0);
});

test('validarFamilia rechaza formato, SIGA inexistente y PLU de v2', () => {
  for (const c of [{ nombre: '' }, { pluBase: 'x' }, { costoBaseManual: -1 }, { costosEnvasado: { luz: -1 } }]) {
    assert.throws(() => validarFamilia({ ...FAM(), ...c }), e => e.status === 400, JSON.stringify(c));
  }
  assert.throws(() => validarFamilia(FAM(), { plusValidos: new Set() }), /900/);
  assert.throws(() => validarFamilia(FAM(), { plusV2: new Set(['900']) }), /900/);
});

test('costoFamilia: base de fuentes o manual + envasado', () => {
  const fam = validarFamilia(FAM());
  const de = { 900: { costo: 1000, fuente: 'fraccionado' } };
  assert.deepStrictEqual(costoFamilia(fam, p => de[p]), { costoBaseKg: 1000, fuenteBase: 'fraccionado', envasadoKg: 150, costoKg: 1150, envasadoKgMayorista: 150, costoKgMayorista: 1150, faltantes: [] });
  assert.deepStrictEqual(costoFamilia({ ...fam, costoBaseManual: 800 }, () => null), { costoBaseKg: 800, fuenteBase: 'manual', envasadoKg: 150, costoKg: 950, envasadoKgMayorista: 150, costoKgMayorista: 950, faltantes: [] });
  assert.deepStrictEqual(costoFamilia(fam, () => null), { costoBaseKg: null, fuenteBase: null, envasadoKg: 150, costoKg: null, envasadoKgMayorista: 150, costoKgMayorista: null, faltantes: ['900'] });
  const c = costoCodigo({ kgMP: 0.5, insumos: [{ plu: '301', cantidad: 1 }] }, { costoKgReceta: 1150, costoDe: () => 120 });
  assert.equal(c.costo, 695);
});

test('validarCodigo: dueño familia real; PLU base de familia no puede ser código', () => {
  const datos = { recetas: [], familias: [{ id: 'f1', pluBase: '900' }], codigos: [] };
  const cod = { plu: '600', dueno: { tipo: 'familia', id: 'f1' }, kgMP: 0.5, tipo: 'minorista', insumos: [] };
  assert.deepStrictEqual(validarCodigo(cod, { datos }).dueno, { tipo: 'familia', id: 'f1' });
  assert.throws(() => validarCodigo({ ...cod, dueno: { tipo: 'familia', id: 'nope' } }, { datos }), /Familia inexistente/);
  assert.throws(() => validarCodigo({ ...cod, plu: '900' }, { datos }), /materia prima/);
});

const SIGA = new Set(['900', '901', '301', '600', '800']);
async function montar({ caido = false } = {}) {
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prod2f-')), 'produccion_v2.json');
  const store = crearStore(ruta);
  const app = express();
  app.use(express.json());
  app.use(crearRutasProd2({
    store,
    plusV2: () => new Set(['901']),
    plusEnSiga: async plus => { if (caido) throw new Error('down'); return new Set(plus.filter(p => SIGA.has(p))); },
    nombresSiga: async plus => new Map(plus.map(p => [p, `N${p}`])),
    costosMP: async plus => new Map(plus.map(p => [p, p === '900' ? { costo: 1000, fuente: 'fraccionado', porActualizar: false } : { costo: 120, fuente: 'siga', porActualizar: false }])),
    vinculosSiga: async () => ({ vinculos: [] }),
  }));
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/precios/prod2`;
  const pedir = async (metodo, url, body) => {
    const r = await fetch(base + url, { method: metodo, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const leer = () => (fs.existsSync(ruta) ? JSON.parse(fs.readFileSync(ruta, 'utf8')) : null);
  return { pedir, leer, cerrar: () => server.close() };
}

const BODY = { nombre: 'Miel', pluBase: '900', costosEnvasado: { maquinaria: 50, luz: 100 } };

test('familias: CRUD, costeo, 409, borrar con códigos 409, código de familia costeado', async () => {
  const t = await montar();
  try {
    const alta = await t.pedir('POST', '/familias', BODY);
    assert.equal(alta.status, 200);
    const f = alta.body;
    assert.ok(f.id && f.actualizado);
    const lista = (await t.pedir('GET', '/familias')).body;
    assert.equal(lista[0].costeo.costoKg, 1150);
    assert.equal(lista[0].costeo.costoKgMayorista, 1150);
    assert.deepStrictEqual(lista[0].costosEnvasado.minorista, ENV_VIEJO); // GET en forma nueva
    const uno = (await t.pedir('GET', `/familias/${f.id}`)).body;
    assert.deepStrictEqual(uno.fuentes['900'], { costo: 1000, fuente: 'fraccionado', porActualizar: false, nombre: 'N900' });
    assert.equal(uno.nombres['900'], 'N900');
    assert.equal((await t.pedir('GET', '/familias/nope')).status, 404);
    assert.equal((await t.pedir('PUT', `/familias/${f.id}`, BODY)).status, 400); // sin actualizado
    const ed = await t.pedir('PUT', `/familias/${f.id}`, { ...BODY, actualizado: f.actualizado, costoBaseManual: 800 });
    assert.equal(ed.status, 200);
    assert.equal((await t.pedir('PUT', `/familias/${f.id}`, { ...BODY, actualizado: f.actualizado })).status, 409);
    const cod = { plu: '600', dueno: { tipo: 'familia', id: f.id }, kgMP: 0.5, tipo: 'minorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }] };
    assert.equal((await t.pedir('POST', '/codigos', cod)).status, 200);
    const codigos = (await t.pedir('GET', `/codigos?dueno=familia:${f.id}`)).body;
    assert.equal(codigos.length, 1);
    assert.equal(codigos[0].costeo.costo, 595); // 0.5 × (800 + 150) + 120
    assert.deepStrictEqual(codigos[0].fuente, { tipo: 'familia', id: f.id, costoKg: 950, canal: 'minorista' });
    const vari = { plu: '800', tipo: 'mayorista', insumos: [{ plu: '301', cantidad: 1, rol: 'otro' }], variante: { deMinorista: '600', tipo: 'bulto', unidades: 2 } };
    assert.equal((await t.pedir('POST', '/codigos', vari)).status, 200);
    const vb = (await t.pedir('GET', '/codigos/800')).body;
    assert.equal(vb.costeo.costo, 2020); // 2 kg × 950 + 120 propio; el minorista no entra
    assert.deepStrictEqual(vb.fuente, { tipo: 'familia', id: f.id, costoKg: 950, canal: 'mayorista' });
    await t.pedir('DELETE', `/codigos/800?actualizado=${vb.actualizado}`);
    assert.equal((await t.pedir('DELETE', `/familias/${f.id}?actualizado=${ed.body.actualizado}`)).status, 409);
    await t.pedir('DELETE', `/codigos/600?actualizado=${t.leer().codigos[0].actualizado}`);
    assert.equal((await t.pedir('DELETE', `/familias/${f.id}?actualizado=x`)).status, 409);
    assert.equal((await t.pedir('DELETE', `/familias/${f.id}?actualizado=${ed.body.actualizado}`)).status, 200);
    assert.equal(t.leer().familias.length, 0);
  } finally { t.cerrar(); }
});

test('familias: PLU inexistente 400, PLU de v2 400, SIGA caído 503; nada se escribe', async () => {
  const t = await montar();
  try {
    assert.equal((await t.pedir('POST', '/familias', { ...BODY, pluBase: '777' })).status, 400);
    assert.equal((await t.pedir('POST', '/familias', { ...BODY, pluBase: '901' })).status, 400);
    assert.equal(t.leer(), null);
  } finally { t.cerrar(); }
  const c = await montar({ caido: true });
  try {
    assert.equal((await c.pedir('POST', '/familias', BODY)).status, 503);
    assert.equal(c.leer(), null);
  } finally { c.cerrar(); }
});
