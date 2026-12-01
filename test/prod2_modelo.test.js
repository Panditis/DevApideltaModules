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
  assert.deepStrictEqual(r.costosIndirectos, []); // conceptos fijos viejos { maquinaria, manoObra } → []
  assert.strictEqual(r.importacion, null);
  assert.strictEqual(entrada.nombre, ' Granola ');
});

// costosIndirectos: lista única [{ concepto, importe $/kg }]
const conIndirectos = v => validarReceta({ ...valida(), costosIndirectos: v }).costosIndirectos;

test('costosIndirectos: normaliza la lista sin mutar; null/ausente → []; canal → minorista', () => {
  const entrada = [{ concepto: ' Mano de obra ', importe: '12.5', extra: 1 }, { concepto: 'Luz', importe: 0 }];
  assert.deepStrictEqual(conIndirectos(entrada), [{ concepto: 'Mano de obra', importe: 12.5 }, { concepto: 'Luz', importe: 0 }]);
  assert.strictEqual(entrada[0].concepto, ' Mano de obra ');
  assert.deepStrictEqual(conIndirectos(null), []);
  assert.deepStrictEqual(conIndirectos(undefined), []);
  assert.deepStrictEqual(conIndirectos([]), []);
  assert.deepStrictEqual(conIndirectos({ minorista: [{ concepto: 'A', importe: 3 }], mayorista: [{ concepto: 'B', importe: 9 }] }), [{ concepto: 'A', importe: 3 }]);
  assert.deepStrictEqual(conIndirectos({ maquinaria: 5, manoObra: 10 }), []);
  // límites exactos aceptados
  assert.strictEqual(conIndirectos([{ concepto: 'x'.repeat(60), importe: 1 }])[0].concepto.length, 60);
  assert.strictEqual(conIndirectos(Array.from({ length: 30 }, (_, i) => ({ concepto: `c${i}`, importe: 1 }))).length, 30);
});

test('costosIndirectos: rechaza vacío, negativo, importe "", repetido, >60 caracteres, >30 conceptos y tipo inválido', () => {
  const casos = [
    [{ concepto: '', importe: 1 }],
    [{ concepto: '   ', importe: 1 }],
    [{ importe: 1 }],
    [null],
    [{ concepto: 'A', importe: -0.01 }],
    [{ concepto: 'A', importe: '' }],
    [{ concepto: 'A' }],
    [{ concepto: 'A', importe: null }],
    [{ concepto: 'A', importe: 'x' }],
    [{ concepto: 'A', importe: Infinity }],
    [{ concepto: 'Luz', importe: 1 }, { concepto: ' LUZ ', importe: 2 }],
    [{ concepto: 'x'.repeat(61), importe: 1 }],
    Array.from({ length: 31 }, (_, i) => ({ concepto: `c${i}`, importe: 1 })),
    'Luz',
    5,
    true,
    { minorista: [{ concepto: '', importe: 1 }] }, // la forma vieja también se valida
  ];
  for (const c of casos) {
    assert.throws(() => conIndirectos(c), e => e.status === 400 && /Costos indirectos/.test(e.message), JSON.stringify(c));
  }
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
  assert.deepStrictEqual(c, { plu: '600', dueno: { tipo: 'receta', id: 'r1' }, kgMP: 0.5, tipo: 'minorista', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }], margenPct: null, margenProduccion: null, venta: 'presentacion' });
  assert.strictEqual(e.plu, 600);
  assert.strictEqual(validarCodigo({ ...e, margenPct: -50 }, { datos: DATOS() }).margenPct, -50);
  assert.strictEqual(validarCodigo({ ...e, margenProduccion: 30 }, { datos: DATOS() }).margenProduccion, 30);
  assert.throws(() => validarCodigo({ ...e, margenProduccion: -100 }, { datos: DATOS() }), err => err.status === 400 && /Margen de producción/.test(err.message));
});

test('validarCodigo descuentoPct: solo mayoristas, 0 ≤ d < 100 o null; en minorista se ignora', () => {
  const vari = d => validarCodigo({ plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' }, descuentoPct: d }, { datos: DATOS() });
  assert.strictEqual(vari(undefined).descuentoPct, null);
  assert.strictEqual(vari(null).descuentoPct, null);
  assert.strictEqual(vari(0).descuentoPct, 0);
  assert.strictEqual(vari(12.5).descuentoPct, 12.5);
  assert.strictEqual(validarCodigo({ ...COD(), tipo: 'mayorista', descuentoPct: 30 }, { datos: DATOS() }).descuentoPct, 30); // exclusivo
  for (const d of [-1, 100, 'x']) assert.throws(() => vari(d), e => e.status === 400 && /Descuento %/.test(e.message));
  assert.ok(!('descuentoPct' in validarCodigo({ ...COD(), descuentoPct: 30 }, { datos: DATOS() })));
  assert.ok(!('descuentoPct' in validarCodigo({ ...COD(), descuentoPct: 'x' }, { datos: DATOS() })));
});

test('validarCodigo venta: null/ausente → presentacion, kg se guarda (variante con selector propio), otro → 400', () => {
  assert.strictEqual(validarCodigo({ ...COD(), venta: null }, { datos: DATOS() }).venta, 'presentacion');
  assert.strictEqual(validarCodigo({ ...COD(), venta: 'kg' }, { datos: DATOS() }).venta, 'kg');
  const d = DATOS();
  d.codigos[0].venta = 'kg';
  assert.strictEqual(validarCodigo({ plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' } }, { datos: d }).venta, 'presentacion'); // no hereda
  assert.strictEqual(validarCodigo({ plu: '800', tipo: 'mayorista', venta: 'kg', variante: { deMinorista: '500', tipo: 'bulto' } }, { datos: DATOS() }).venta, 'kg');
  for (const venta of ['KG', 'unidad', 1]) assert.throws(() => validarCodigo({ ...COD(), venta }, { datos: DATOS() }), e => e.status === 400 && /venta: debe ser kg o presentacion/.test(e.message));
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
    { variante: { deMinorista: '500', tipo: 'bulto' } }, // minorista con variante
  ];
  for (const c of casos) assert.throws(() => validarCodigo({ ...COD(), ...c }, { datos: DATOS() }), e => e.status === 400, JSON.stringify(c));
  assert.throws(() => validarCodigo(COD(), { datos: DATOS(), plusValidos: new Set(['600']) }), /301/);
});

test('validarCodigo variante: hereda dueño, sin kgMP; minorista válido requerido; unidades se ignora', () => {
  const v = validarCodigo({ plu: '800', tipo: 'mayorista', kgMP: 9, dueno: { tipo: 'receta', id: 'otra' }, variante: { deMinorista: 500, tipo: 'pack', unidades: 'x' } }, { datos: DATOS() });
  assert.deepStrictEqual(v.dueno, { tipo: 'receta', id: 'r1' });
  assert.strictEqual(v.kgMP, null);
  assert.deepStrictEqual(v.variante, { deMinorista: '500', tipo: 'pack' });
  const base = { plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' } };
  for (const variante of [{ deMinorista: '700', tipo: 'bulto' }, { deMinorista: '999', tipo: 'bulto' }, { deMinorista: '500', tipo: 'caja' }]) {
    assert.throws(() => validarCodigo({ ...base, variante }, { datos: DATOS() }), e => e.status === 400, JSON.stringify(variante));
  }
});

test('validarCodigo edición: minorista con variantes no cambia dueño ni tipo', () => {
  const d = DATOS();
  d.codigos.push({ plu: '800', dueno: { tipo: 'receta', id: 'r1' }, tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' } });
  d.recetas.push({ id: 'r2', ingredientes: [], insumos: [] });
  const ed = { ...d.codigos[0], actualizado: 'x' };
  assert.ok(validarCodigo({ ...ed, kgMP: 2 }, { datos: d }));
  assert.throws(() => validarCodigo({ ...ed, dueno: { tipo: 'receta', id: 'r2' } }, { datos: d }), /variantes/);
  assert.throws(() => validarCodigo({ ...ed, tipo: 'mayorista' }, { datos: d }), /variantes/);
});
