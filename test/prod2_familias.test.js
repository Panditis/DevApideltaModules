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

// Sin horas de MO ni máquinas (spec prod2_mo_maquinas): la familia no suma esos conceptos.
const SIN_TIEMPOS = { manoObra: null, tiemposMaquina: [], manoObraKg: 0, maquinasKg: 0, avisos: [] };
const FAM = () => ({ nombre: ' Miel ', pluBase: 900, costosEnvasado: { maquinaria: 50, luz: '100' } });

test('validarFamilia normaliza sin mutar; conceptos fijos viejos de costosEnvasado → []', () => {
  const e = FAM();
  assert.deepStrictEqual(validarFamilia(e), {
    nombre: 'Miel', pluBase: '900', costoBaseManual: null, costosEnvasado: [], manoObraHoras: null, tiemposMaquina: [],
  });
  assert.strictEqual(e.pluBase, 900);
  assert.strictEqual(validarFamilia({ ...e, costoBaseManual: '0' }).costoBaseManual, 0);
});

test('validarFamilia: costosEnvasado lista normalizada, null → [], canal → minorista, inválidos → 400', () => {
  const env = v => validarFamilia({ ...FAM(), costosEnvasado: v }).costosEnvasado;
  assert.deepStrictEqual(env([{ concepto: ' Luz ', importe: '100' }, { concepto: 'Gas', importe: 50 }]), [{ concepto: 'Luz', importe: 100 }, { concepto: 'Gas', importe: 50 }]);
  assert.deepStrictEqual(env(null), []);
  assert.deepStrictEqual(env(undefined), []);
  assert.deepStrictEqual(env({ minorista: [{ concepto: 'Luz', importe: 150 }], mayorista: [{ concepto: 'X', importe: 9 }] }), [{ concepto: 'Luz', importe: 150 }]);
  const malos = [
    [{ concepto: '', importe: 1 }], [{ concepto: 'A', importe: -1 }], [{ concepto: 'A', importe: '' }],
    [{ concepto: 'Gas', importe: 1 }, { concepto: 'gAS', importe: 1 }], [{ concepto: 'x'.repeat(61), importe: 1 }],
    Array.from({ length: 31 }, (_, i) => ({ concepto: `c${i}`, importe: 1 })), 'Luz', 7,
  ];
  for (const c of malos) assert.throws(() => env(c), e => e.status === 400 && /Costos de envasado/.test(e.message), JSON.stringify(c));
});

test('validarFamilia rechaza formato, SIGA inexistente y PLU de v2', () => {
  for (const c of [{ nombre: '' }, { pluBase: 'x' }, { costoBaseManual: -1 }]) {
    assert.throws(() => validarFamilia({ ...FAM(), ...c }), e => e.status === 400, JSON.stringify(c));
  }
  assert.throws(() => validarFamilia(FAM(), { plusValidos: new Set() }), /900/);
  assert.throws(() => validarFamilia(FAM(), { plusV2: new Set(['900']) }), /900/);
});

test('costoFamilia: costoKg = base (fuente o manual) + costosEnvasado $/kg', () => {
  const ENV = [{ concepto: 'Luz', importe: 100 }, { concepto: 'Gas', importe: 50 }];
  const fam = { ...validarFamilia(FAM()), costosEnvasado: ENV };
  const de = { 900: { costo: 1000, fuente: 'fraccionado' } };
  assert.deepStrictEqual(costoFamilia(fam, p => de[p]), { costoBaseKg: 1000, fuenteBase: 'fraccionado', envasadoKg: 150, ...SIN_TIEMPOS, costoKg: 1150, faltantes: [] });
  assert.deepStrictEqual(costoFamilia({ ...fam, costoBaseManual: 800 }, () => null), { costoBaseKg: 800, fuenteBase: 'manual', envasadoKg: 150, ...SIN_TIEMPOS, costoKg: 950, faltantes: [] });
  assert.deepStrictEqual(costoFamilia(fam, () => null), { costoBaseKg: null, fuenteBase: null, envasadoKg: 150, ...SIN_TIEMPOS, costoKg: null, faltantes: ['900'] });
  assert.strictEqual(costoFamilia({ ...fam, costoBaseManual: 0 }, () => null).costoKg, 150);
  const c = costoCodigo({ kgMP: 0.5, insumos: [{ plu: '301', cantidad: 1 }] }, { costoKgReceta: 1150, costoDe: () => 120 });
  assert.equal(c.costo, 695);
});

test('costoFamilia: forma vieja por canal usa minorista; conceptos fijos y null no suman', () => {
  const base = { ...validarFamilia(FAM()) };
  const de = () => ({ costo: 1000, fuente: 'fraccionado' });
  const canal = costoFamilia({ ...base, costosEnvasado: { minorista: [{ concepto: 'Luz', importe: 150 }], mayorista: [{ concepto: 'X', importe: 999 }] } }, de);
  assert.deepStrictEqual([canal.envasadoKg, canal.costoKg], [150, 1150]);
  for (const v of [{ maquinaria: 50, luz: 100 }, null, undefined]) {
    const r = costoFamilia({ ...base, costosEnvasado: v }, de);
    assert.deepStrictEqual([r.envasadoKg, r.costoKg], [0, 1000], JSON.stringify(v));
  }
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
  const escribir = d => fs.writeFileSync(ruta, JSON.stringify(d));
  return { pedir, leer, escribir, cerrar: () => server.close() };
}

const BODY = { nombre: 'Miel', pluBase: '900', costosEnvasado: [{ concepto: 'Luz', importe: 100 }, { concepto: 'Gas', importe: 50 }] };

test('familias: CRUD, costeo, 409, borrar con códigos 409, código de familia costeado', async () => {
  const t = await montar();
  try {
    const alta = await t.pedir('POST', '/familias', BODY);
    assert.equal(alta.status, 200);
    const f = alta.body;
    assert.ok(f.id && f.actualizado);
    const lista = (await t.pedir('GET', '/familias')).body;
    assert.equal(lista[0].costeo.costoKg, 1150); // 1000 base + 150 envasado
    assert.equal(lista[0].costeo.envasadoKg, 150);
    assert.ok(!('costoKgMayorista' in lista[0].costeo));
    assert.deepStrictEqual(lista[0].costosEnvasado, BODY.costosEnvasado);
    assert.deepStrictEqual(t.leer().familias[0].costosEnvasado, BODY.costosEnvasado);
    const uno = (await t.pedir('GET', `/familias/${f.id}`)).body;
    assert.deepStrictEqual(uno.fuentes['900'], { costo: 1000, fuente: 'fraccionado', porActualizar: false, nombre: 'N900' });
    assert.equal(uno.nombres['900'], 'N900');
    assert.equal((await t.pedir('GET', '/familias/nope')).status, 404);
    assert.equal((await t.pedir('PUT', `/familias/${f.id}`, BODY)).status, 400); // sin actualizado
    const LEGADO = { minorista: [{ concepto: 'Luz', importe: 150 }], mayorista: [{ concepto: 'X', importe: 999 }] };
    const d = t.leer();
    t.escribir({ ...d, familias: d.familias.map(x => ({ ...x, costosEnvasado: LEGADO })) }); // dato viejo guardado
    const viejo = (await t.pedir('GET', `/familias/${f.id}`)).body;
    assert.deepStrictEqual(viejo.costosEnvasado, LEGADO.minorista); // forma por canal → lista minorista
    assert.equal(viejo.costeo.costoKg, 1150);
    const ENV = [{ concepto: 'Envase', importe: 20 }];
    const ed = await t.pedir('PUT', `/familias/${f.id}`, { ...BODY, costosEnvasado: ENV, actualizado: f.actualizado, costoBaseManual: 800 });
    assert.equal(ed.status, 200);
    assert.deepStrictEqual(t.leer().familias[0].costosEnvasado, ENV); // el PUT pisa el campo
    assert.equal((await t.pedir('GET', `/familias/${f.id}`)).body.costeo.costoKg, 820); // 800 + 20
    assert.equal((await t.pedir('PUT', `/familias/${f.id}`, { ...BODY, costosEnvasado: [{ concepto: '', importe: 1 }], actualizado: ed.body.actualizado })).status, 400);
    assert.equal((await t.pedir('PUT', `/familias/${f.id}`, { ...BODY, actualizado: f.actualizado })).status, 409);
    const cod = { plu: '600', dueno: { tipo: 'familia', id: f.id }, kgMP: 0.5, tipo: 'minorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }] };
    assert.equal((await t.pedir('POST', '/codigos', cod)).status, 200);
    const codigos = (await t.pedir('GET', `/codigos?dueno=familia:${f.id}`)).body;
    assert.equal(codigos.length, 1);
    assert.equal(codigos[0].costeo.costo, 530); // 0.5 × (800 + 20) + 120: el código hereda el costo con envasado
    assert.deepStrictEqual(codigos[0].fuente, { tipo: 'familia', id: f.id, costoKg: 820 });
    const vari = { plu: '800', tipo: 'mayorista', insumos: [{ plu: '301', cantidad: 1, rol: 'otro' }], variante: { deMinorista: '600', tipo: 'bulto' } };
    assert.equal((await t.pedir('POST', '/codigos', vari)).status, 200);
    const vb = (await t.pedir('GET', '/codigos/800')).body;
    assert.equal(vb.costeo.costo, 530); // mismo costo que el minorista; el insumo que mandó la variante se descarta
    assert.deepStrictEqual(vb.insumos, []);
    assert.deepStrictEqual(vb.fuente, { tipo: 'familia', id: f.id, costoKg: 820 });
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
