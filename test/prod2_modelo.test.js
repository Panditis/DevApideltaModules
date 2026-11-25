'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { validarReceta, validarReglasReceta } = require('../lib/prod2_modelo');

const valida = () => ({
  nombre: ' Granola ',
  ingredientes: [{ plu: 100, cantidad: '2.5', unidad: 'kg' }],
  rindeKg: 2,
  mermaPct: 5,
  insumos: [{ plu: '300', cantidad: 1, rol: 'bolsa' }],
  costosIndirectos: { maquinaria: 1, manoObra: 2 },
});

test('validarReceta normaliza y devuelve objeto nuevo', () => {
  const entrada = valida();
  const r = validarReceta(entrada);
  assert.strictEqual(r.nombre, 'Granola');
  assert.deepStrictEqual(r.ingredientes, [{ plu: '100', cantidad: 2.5, unidad: 'kg' }]);
  const lista = [{ concepto: 'Maquinaria', importe: 1 }, { concepto: 'Mano de obra', importe: 2 }];
  assert.deepStrictEqual(r.costosIndirectos, { minorista: lista, mayorista: lista }); // forma vieja convertida
  assert.strictEqual(r.importacion, null);
  assert.strictEqual(entrada.nombre, ' Granola ');
});

test('validarReceta rechaza entradas inválidas con status 400', () => {
  const casos = [
    { nombre: '' },
    { ingredientes: [] },
    { ingredientes: [{ plu: '1', cantidad: 0, unidad: 'kg' }] },
    { ingredientes: [{ plu: '1', cantidad: 1, unidad: 'lt' }] },
    { ingredientes: [{ plu: '1', cantidad: 1, unidad: 'kg' }, { plu: '1', cantidad: 2, unidad: 'kg' }] },
    { rindeKg: 0 },
    { mermaPct: 100 },
    { mermaPct: -1 },
    { costosIndirectos: { otros: -1 } },
    { insumos: [{ plu: '3', cantidad: 1, rol: 'x' }] },
    { importacion: { pluOrigen: '', fecha: '2026-11-25', copia: [] } },
  ];
  for (const c of casos) {
    assert.throws(() => validarReceta({ ...valida(), ...c }), e => e.status === 400, JSON.stringify(c));
  }
});

test('validarReceta con plusValidos rechaza PLU inexistente', () => {
  assert.throws(() => validarReceta(valida(), { plusValidos: new Set(['100']) }), /300/);
  assert.ok(validarReceta(valida(), { plusValidos: plu => ['100', '300'].includes(plu) }));
});

test('validarReglasReceta: un PLU de v2 no puede ser ingrediente', () => {
  const r = validarReceta(valida());
  assert.throws(() => validarReglasReceta(r, new Set(['100'])), e => e.status === 400 && /100/.test(e.message));
  assert.doesNotThrow(() => validarReglasReceta(r, new Set(['999'])));
});

const { validarCodigo } = require('../lib/prod2_modelo');
const DATOS = () => ({
  recetas: [{ id: 'r1', ingredientes: [{ plu: '100' }], insumos: [{ plu: '300' }] }],
  familias: [],
  codigos: [
    { plu: '500', dueno: { tipo: 'receta', id: 'r1' }, kgMP: 1, tipo: 'minorista', insumos: [], margenPct: null },
    { plu: '700', dueno: { tipo: 'receta', id: 'r1' }, kgMP: 5, tipo: 'mayorista', insumos: [], margenPct: null },
  ],
});
const COD = () => ({ plu: 600, dueno: { tipo: 'receta', id: 'r1' }, kgMP: '0.5', tipo: 'minorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }] });

test('validarCodigo normaliza (margen null por defecto) sin mutar', () => {
  const e = COD();
  const c = validarCodigo(e, { datos: DATOS() });
  assert.deepStrictEqual(c, { plu: '600', dueno: { tipo: 'receta', id: 'r1' }, kgMP: 0.5, tipo: 'minorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }], margenPct: null });
  assert.strictEqual(e.plu, 600);
  assert.strictEqual(validarCodigo({ ...e, margenPct: -50 }, { datos: DATOS() }).margenPct, -50);
});

test('validarCodigo rechaza reglas de dueño único y formato', () => {
  const casos = [
    { plu: '500' }, // ya es código
    { plu: '100' }, // ingrediente de receta v2
    { plu: '300' }, // insumo de su propia receta
    { kgMP: 0 },
    { tipo: 'x' },
    { dueno: { tipo: 'receta', id: 'nope' } },
    { dueno: { tipo: 'familia', id: 'f1' } },
    { dueno: null },
    { insumos: [{ plu: '301', cantidad: 0, rol: 'envase' }] },
    { insumos: [{ plu: '500', cantidad: 1, rol: 'envase' }] }, // insumo que es código v2
    { insumos: [{ plu: '600', cantidad: 1, rol: 'envase' }] }, // insumo = su propio PLU
    { margenPct: -100 },
    { variante: { deMinorista: '500', tipo: 'bulto', unidades: 6 } }, // minorista con variante
  ];
  for (const c of casos) assert.throws(() => validarCodigo({ ...COD(), ...c }, { datos: DATOS() }), e => e.status === 400, JSON.stringify(c));
  assert.throws(() => validarCodigo(COD(), { datos: DATOS(), plusValidos: new Set(['600']) }), /301/);
});

test('validarCodigo variante: hereda dueño, sin kgMP; minorista válido requerido', () => {
  const v = validarCodigo({ plu: '800', tipo: 'mayorista', kgMP: 9, dueno: { tipo: 'receta', id: 'otra' }, variante: { deMinorista: 500, tipo: 'pack', unidades: '12' } }, { datos: DATOS() });
  assert.deepStrictEqual(v.dueno, { tipo: 'receta', id: 'r1' });
  assert.strictEqual(v.kgMP, null);
  assert.deepStrictEqual(v.variante, { deMinorista: '500', tipo: 'pack', unidades: 12 });
  const base = { plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto', unidades: 6 } };
  for (const variante of [{ deMinorista: '700', tipo: 'bulto', unidades: 6 }, { deMinorista: '999', tipo: 'bulto', unidades: 6 },
    { deMinorista: '500', tipo: 'caja', unidades: 6 }, ...[0, -1, -0.5, NaN, 'a', '', null, undefined, Infinity].map(unidades => ({ deMinorista: '500', tipo: 'bulto', unidades }))]) {
    assert.throws(() => validarCodigo({ ...base, variante }, { datos: DATOS() }), e => e.status === 400 && (variante.tipo !== 'bulto' || variante.deMinorista !== '500' || /número mayor a 0/.test(e.message)), String(variante.unidades));
  }
});

test('validarCodigo variante: unidades fraccionarias > 0 (pesables) se aceptan tal cual', () => {
  for (const [entrada, esperado] of [[0.5, 0.5], [0.25, 0.25], ['0.5', 0.5], [1.5, 1.5]]) {
    const v = validarCodigo({ plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto', unidades: entrada } }, { datos: DATOS() });
    assert.strictEqual(v.variante.unidades, esperado);
  }
});

test('validarCodigo edición: minorista con variantes no cambia dueño ni tipo', () => {
  const d = DATOS();
  d.codigos.push({ plu: '800', dueno: { tipo: 'receta', id: 'r1' }, tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto', unidades: 6 } });
  d.recetas.push({ id: 'r2', ingredientes: [], insumos: [] });
  const ed = { ...d.codigos[0], actualizado: 'x' };
  assert.ok(validarCodigo({ ...ed, kgMP: 2 }, { datos: d }));
  assert.throws(() => validarCodigo({ ...ed, dueno: { tipo: 'receta', id: 'r2' } }, { datos: d }), /variantes/);
  assert.throws(() => validarCodigo({ ...ed, tipo: 'mayorista' }, { datos: d }), /variantes/);
});
