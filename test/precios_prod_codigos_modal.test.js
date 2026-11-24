'use strict';
// Puras del modal "Agregar código" (precios_prod_codigos_modal.js): clasificación sugerida, validación, armado de la fila e insumos nuevos.
const test = require('node:test');
const assert = require('node:assert');
const m = require('../public/js/precios_prod_codigos_modal.js');

const c = (plu, nombre, cantidad, unidad) => ({ plu, nombre, cantidad, unidad });
const MIEL = c('7067', 'MIEL GRANEL', 0.5, 'kg'), FRASCO = c('6334', 'FRASCO VIDRIO 500', 1, 'u'), TAPA = c('6340', 'TAPA DORADA', 1, 'u'), ETIQ = c('6350', 'ETIQUETA MIEL', 1, 'u');
const ENV = [MIEL, FRASCO, TAPA, ETIQ];

test('sugerencia Envasado: kg mayor = materia prima, tapa, envase y el resto extra', () => {
  assert.deepStrictEqual(m.pcmSugerir('envasado', ENV), ['mp', 'envase', 'tapa', 'extra']);
});
test('sugerencia Envasado: varias kg → la de mayor cantidad es materia prima y las otras "no usar"', () => {
  const comps = [c('1', 'AZUCAR', 0.1, 'kg'), c('2', 'CACAO', 0.4, 'kg'), c('3', 'SAL', 0.05, 'kg')];
  assert.deepStrictEqual(m.pcmSugerir('envasado', comps), ['no', 'mp', 'no']);
});
test('sugerencia Envasado: sin tapa, y segundo envase o tapa pasan a extra', () => {
  assert.deepStrictEqual(m.pcmSugerir('envasado', [MIEL, FRASCO, c('9', 'BOLSA CHICA', 1, 'u'), c('8', 'TAPA A', 1, 'u'), c('7', 'TAPA B', 1, 'u')]), ['mp', 'envase', 'extra', 'tapa', 'extra']);
  assert.ok(!m.pcmSugerir('envasado', [MIEL, FRASCO]).includes('tapa'));
});
test('sugerencia Con receta: u = insumo, kg = no usar', () => {
  assert.deepStrictEqual(m.pcmSugerir('receta', ENV), ['no', 'insumo', 'insumo', 'insumo']);
});
test('fórmula vacía o respuestas de error', () => {
  assert.strictEqual(m.pcmInterpretarFormula({ status: 200, ok: true, datos: { componentes: [] } }).t, 'vacia');
  assert.strictEqual(m.pcmInterpretarFormula({ status: 503, ok: false, datos: {} }).t, 'error');
  assert.strictEqual(m.pcmInterpretarFormula({ status: 0, ok: false, datos: {} }).t, 'error');
  assert.strictEqual(m.pcmInterpretarFormula({ status: 200, ok: true, datos: { error: 'El código no tiene fórmula' } }).msg, 'El código no tiene fórmula');
  const ok = m.pcmInterpretarFormula({ status: 200, ok: true, datos: { componentes: [{ plu: 1, nombre: 'X', cantidad: '2', unidad: 'u' }] } });
  assert.deepStrictEqual(ok.componentes, [{ plu: '1', nombre: 'X', cantidad: 2, unidad: 'u' }]);
});
test('chequeo: no existe, de otro dueño, ya en la grilla, SIGA caído y ok', () => {
  const ev = (datos, status = 200, filas = []) => m.pcmEvaluarChequeo({ status, ok: status < 400, datos }, '5', filas);
  assert.strictEqual(ev({ existe: false }).t, 'error');
  assert.match(ev({ existe: true, nombre: 'N', duenio: { producto: 'Miel' } }).msg, /Miel/);
  assert.strictEqual(ev({ existe: true, nombre: 'N' }, 200, [{ plu: '5' }]).t, 'enGrilla');
  assert.strictEqual(ev({ existe: true }, 200, [{ plu: '5', sinSiga: true }]).t, 'ok');
  assert.strictEqual(ev({}, 503).t, 'reintentar');
  assert.deepStrictEqual(ev({ existe: true, nombre: 'N' }), { t: 'ok', nombre: 'N' });
});
test('peso sugerido: cantidad de la materia prima (Envasado) o suma de kg (Con receta)', () => {
  assert.strictEqual(m.pcmKgSugerido('envasado', ENV, ['mp', 'envase', 'tapa', 'extra']), '0,5');
  assert.strictEqual(m.pcmKgSugerido('envasado', ENV, ['no', 'envase', 'tapa', 'extra']), '');
  assert.strictEqual(m.pcmKgSugerido('receta', [c('1', 'A', 0.1, 'kg'), c('2', 'B', 0.2, 'kg'), FRASCO], ['no', 'no', 'insumo']), '0,3');
  assert.strictEqual(m.pcmKgSugerido('receta', [FRASCO], ['insumo']), '');
});
test('atajos: marcar u solo toca "no usar" y Ninguno limpia', () => {
  assert.deepStrictEqual(m.pcmMarcarU('envasado', ENV, ['mp', 'envase', 'no', 'no']), ['mp', 'envase', 'extra', 'extra']);
  assert.deepStrictEqual(m.pcmMarcarU('receta', ENV, ['no', 'no', 'no', 'no']), ['no', 'insumo', 'insumo', 'insumo']);
  assert.deepStrictEqual(m.pcmNinguno(['mp', 'extra']), ['no', 'no']);
});
test('validación Envasado: una materia prima, a lo sumo envase y tapa, sin repetidos, peso > 0', () => {
  const v = (cl, kg = '0,5', comps = ENV) => m.pcmValidar('envasado', comps, cl, kg, '9001');
  assert.ok(v(['mp', 'envase', 'tapa', 'extra']).ok);
  assert.ok(v(['mp', 'envase', 'no', 'no']).ok); // sin tapa
  assert.ok(!v(['no', 'envase', 'tapa', 'extra']).ok); // sin materia prima
  assert.ok(!v(['mp', 'mp', 'tapa', 'extra']).ok); // dos materias primas
  assert.ok(!v(['mp', 'envase', 'envase', 'extra']).ok);
  assert.ok(!v(['mp', 'tapa', 'tapa', 'extra']).ok);
  assert.ok(!v(['mp', 'envase', 'tapa', 'extra'], '').ok);
  assert.ok(!v(['mp', 'envase', 'tapa', 'extra'], '0').ok);
  const rep = v(['mp', 'envase', 'extra', 'no'], '1', [MIEL, FRASCO, FRASCO, ETIQ]); // mismo PLU dos veces en uso
  assert.ok(!rep.ok && rep.errores.some(e => /repetido/.test(e)));
  assert.ok(!m.pcmValidar('envasado', ENV, ['mp', 'no', 'no', 'no'], '1', '7067').ok); // materia prima = código de venta
});
test('validación Con receta: solo exige el peso', () => {
  assert.ok(m.pcmValidar('receta', ENV, ['no', 'insumo', 'no', 'no'], '0,5', '9001').ok);
  assert.ok(m.pcmValidar('receta', ENV, ['no', 'no', 'no', 'no'], '0,5', '9001').ok);
  assert.ok(!m.pcmValidar('receta', ENV, ['no', 'insumo', 'no', 'no'], '', '9001').ok);
});
test('armado Envasado: materia prima, envase, tapa, extras con cantidad y todo "propuesto"', () => {
  const r = m.pcmArmar('envasado', { plu: '9001' }, ENV, ['mp', 'envase', 'no', 'extra'], '0,5');
  assert.deepStrictEqual(r.campos, { kg: '0,5', granel: { plu: '7067', nombre: 'MIEL GRANEL' }, envase: { plu: '6334', nombre: 'FRASCO VIDRIO 500', cantidad: '1' }, tapa: null,
    extras: [{ plu: '6350', nombre: 'ETIQUETA MIEL', cantidad: '1' }], prop: { kg: true, granel: true, envase: true, extras: ['6350'] } });
  assert.deepStrictEqual(r.sumar, []);
});
test('armado Con receta: insumo del catálogo queda tildado con su cantidad y el que falta se suma al catálogo', () => {
  const cat = [{ plu: '6334', cantidad: 2, rol: 'envase', nombre: 'FRASCO' }];
  const r = m.pcmArmar('receta', { plu: '9001' }, ENV, ['no', 'insumo', 'no', 'insumo'], '0,5', cat, []);
  assert.deepStrictEqual(r.campos.ins, [{ plu: '6334', cantidad: 2, rol: 'envase' }, { plu: '6350', cantidad: 1 }]);
  assert.deepStrictEqual(r.sumar.map(s => s.plu), ['6350']); // solo el faltante
  assert.ok(r.notas.some(n => /se agregarán al catálogo/.test(n) && /6350/.test(n)));
  assert.ok(r.notas.some(n => /×2/.test(n) && /SIGA dice ×1/.test(n))); // cantidad distinta a SIGA
  assert.deepStrictEqual(r.campos.prop, { kg: true });
});
test('armado Con receta: un insumo ya pendiente cuenta como conocido (no se suma de nuevo) y sin insumos no hay nada que sumar', () => {
  const r = m.pcmArmar('receta', { plu: '9001' }, ENV, ['no', 'no', 'no', 'insumo'], '1', [], [{ plu: '6350', cantidad: 1 }]);
  assert.deepStrictEqual(r.sumar, []);
  assert.deepStrictEqual(m.pcmArmar('receta', { plu: '9001' }, ENV, ['no', 'no', 'no', 'no'], '1').campos.ins, []);
});
test('color de la parte: Insumo usa el rol del catálogo o extra', () => {
  const cat = [{ plu: '6334', rol: 'envase' }, { plu: '6350', rol: 'etiqueta' }, { plu: '1', rol: null }];
  assert.deepStrictEqual(['6334', '6350', '1', '77'].map(p => m.pcmParte('insumo', p, cat)), ['envase', 'extra', 'extra', 'extra']);
  assert.deepStrictEqual(['mp', 'envase', 'tapa', 'extra', 'no'].map(k => m.pcmParte(k, '1', [])), ['mp', 'envase', 'tapa', 'extra', '']);
});
test('sin fórmula: tarjeta con solo el PLU', () => {
  const r = m.pcmArmarSinFormula({ plu: '9001' });
  assert.deepStrictEqual([r.campos, r.sumar], [{}, []]);
});
