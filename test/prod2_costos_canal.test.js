'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { validarReceta, validarFamilia } = require('../lib/prod2_modelo');
const { costoReceta, costoFamilia } = require('../lib/prod2_costeo');
const { costearCodigos } = require('../lib/prod2_costear');
const { normalizarCostos } = require('../lib/prod2_costos_canal');

const REC = costosIndirectos => ({
  nombre: 'R', rindeKg: 10, mermaPct: 20, insumos: [{ plu: '300', cantidad: 2, rol: 'bolsa' }],
  ingredientes: [{ plu: '100', cantidad: 10, unidad: 'kg' }, { plu: '200', cantidad: 4, unidad: 'unid' }],
  costosIndirectos,
});
const COSTOS = { 100: 50, 200: 25, 300: 10 }; // lote 620
const ci = (min, may) => ({ minorista: min, mayorista: may });
const it = (concepto, importe) => ({ concepto, importe });

test('validarCostos: forma nueva, trim, listas vacías válidas', () => {
  const r = validarReceta(REC(ci([it(' Gas ', '3')], [])));
  assert.deepStrictEqual(r.costosIndirectos, { minorista: [it('Gas', 3)], mayorista: [] });
  assert.deepStrictEqual(validarReceta(REC(undefined)).costosIndirectos, { minorista: [], mayorista: [] });
});

test('validarCostos rechaza duplicado, vacío, negativo, largo y > 30 ítems', () => {
  const muchos = Array.from({ length: 31 }, (_, n) => it(`c${n}`, 1));
  const casos = [
    ci([it('Luz', 1), it('luz', 2)], []), ci([it('  ', 1)], []), ci([], [it('A', -1)]), ci([], [it('A', '')]),
    ci([it('x'.repeat(61), 1)], []), ci(muchos, []), ci('nope', []), { otros: -1 },
  ];
  for (const c of casos) {
    assert.throws(() => validarReceta(REC(c)), e => e.status === 400, JSON.stringify(c).slice(0, 80));
    assert.throws(() => validarFamilia({ nombre: 'F', pluBase: '900', costosEnvasado: c }), e => e.status === 400);
  }
  assert.doesNotThrow(() => validarReceta(REC(ci(muchos.slice(0, 30), []))));
});

test('compat forma vieja: mismos costos en ambos canales (validada y sin validar)', () => {
  const vieja = { maquinaria: 5, manoObra: 10, servicios: 2.5, otros: 0 };
  for (const rec of [REC(vieja), validarReceta(REC(vieja))]) {
    const r = costoReceta(rec, p => COSTOS[p]);
    assert.deepStrictEqual([r.indirectosKg, r.costoKg, r.indirectosKgMayorista, r.costoKgMayorista], [17.5, 95, 17.5, 95]);
  }
  assert.deepStrictEqual(normalizarCostos(vieja).mayorista, [it('Maquinaria', 5), it('Mano de obra', 10), it('Servicios', 2.5)]);
});

test('costoReceta con listas distintas por canal', () => {
  const r = costoReceta(REC(ci([it('Maquinaria', 5), it('MO', 12.5)], [it('MO', 5)])), p => COSTOS[p]);
  assert.deepStrictEqual([r.indirectosKg, r.costoKg, r.indirectosKgMayorista, r.costoKgMayorista], [17.5, 95, 5, 82.5]);
});

test('costoFamilia con listas distintas por canal', () => {
  const f = { pluBase: '900', costoBaseManual: 1000, costosEnvasado: ci([it('Luz', 100), it('Frasco', 50)], [it('Luz', 20)]) };
  assert.deepStrictEqual(costoFamilia(f, () => null), {
    costoBaseKg: 1000, fuenteBase: 'manual', envasadoKg: 150, costoKg: 1150, envasadoKgMayorista: 20, costoKgMayorista: 1020, faltantes: [],
  });
});

test('costearCodigos: minorista usa costoKg, mayorista y variante usan costoKgMayorista', async () => {
  const receta = { id: 'r1', ...REC(ci([it('A', 17.5)], [it('A', 5)])) };
  const familia = { id: 'f1', pluBase: '900', costoBaseManual: 1000, costosEnvasado: ci([it('Luz', 150)], [it('Luz', 20)]) };
  const codigos = [
    { plu: '1', dueno: { tipo: 'receta', id: 'r1' }, kgMP: 1, tipo: 'minorista', insumos: [] },
    { plu: '2', dueno: { tipo: 'receta', id: 'r1' }, kgMP: 1, tipo: 'mayorista', insumos: [] },
    { plu: '3', dueno: { tipo: 'receta', id: 'r1' }, kgMP: null, tipo: 'mayorista', insumos: [], variante: { deMinorista: '1', tipo: 'bulto', unidades: 2 } },
    { plu: '4', dueno: { tipo: 'familia', id: 'f1' }, kgMP: 1, tipo: 'minorista', insumos: [] },
    { plu: '5', dueno: { tipo: 'familia', id: 'f1' }, kgMP: 1, tipo: 'mayorista', insumos: [] },
  ];
  const costosMP = async plus => new Map(plus.filter(p => COSTOS[p]).map(p => [p, { costo: COSTOS[p], fuente: 'mock' }]));
  const { lista } = await costearCodigos({ recetas: [receta], familias: [familia], codigos }, { costosMP, nombresDe: async () => new Map() });
  const ver = lista.map(c => [c.fuente.canal, c.fuente.costoKg, c.costeo.costo]);
  assert.deepStrictEqual(ver, [['minorista', 95, 95], ['mayorista', 82.5, 82.5], ['mayorista', 82.5, 165], ['minorista', 1150, 1150], ['mayorista', 1020, 1020]]);
});
