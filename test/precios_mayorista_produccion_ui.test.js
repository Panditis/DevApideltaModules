'use strict';
// Código mayorista en Producción (spec 2026-11-24-codigo-mayorista-produccion): puras de tarjeta, modal y listado.
const test = require('node:test');
const assert = require('node:assert');
globalThis.prrTxt = n => (n == null ? '' : String(n).replace('.', ','));
globalThis.prrNum = v => { const t = String(v ?? '').trim().replace(',', '.'); return t === '' ? null : Number(t); };
const g = require('../public/js/precios_prod_codigos_grilla.js');
const env = require('../public/js/precios_prod_codigos_env.js');
const m = require('../public/js/precios_prod_codigos_modal.js');
const l = require('../public/js/precios_listados.js');

test('prcMayoristaTipo / alternar: solo pack|bulto; activar = bulto por defecto; desactivar = ""', () => {
  assert.strictEqual(g.prcMayoristaTipo('pack'), 'pack');
  assert.strictEqual(g.prcMayoristaTipo('x'), '');
  assert.strictEqual(g.prcMayoristaTipo(null), '');
  assert.strictEqual(g.prcMayoristaAlternar('', true), 'bulto');
  assert.strictEqual(g.prcMayoristaAlternar('pack', true), 'pack');
  assert.strictEqual(g.prcMayoristaAlternar('pack', false), '');
  assert.strictEqual(g.prcTxtInsigniaMayorista('bulto'), 'Mayorista · Bulto');
  assert.strictEqual(g.prcTxtInsigniaMayorista('pack'), 'Mayorista · Pack');
  assert.strictEqual(g.prcTxtInsigniaMayorista(''), '');
});

test('Con receta: el lote manda mayorista solo si está marcado; la API lo trae a la fila', () => {
  const f = g.prcNuevaFila({ plu: '100', kg: '10' }), f2 = g.prcNuevaFila({ plu: '101', kg: '1', mayorista: 'bulto' });
  const { codigos } = g.prcArmarLote([f, f2]);
  assert.ok(!('mayorista' in codigos[0]));
  assert.strictEqual(codigos[1].mayorista, 'bulto');
  assert.strictEqual(g.prcFilaDeCodigo({ plu: '5', kgPorUnidad: 10, mayorista: 'pack' }).mayorista, 'pack');
  assert.strictEqual(g.prcFilaDeCodigo({ plu: '5', kgPorUnidad: 10, mayorista: null }).mayorista, '');
});

test('Envasado: el lote y la fila llevan mayorista; duplicar no copia la marca', () => {
  const f = g.prcNuevaFila({ plu: '200', kg: '10', granel: { plu: '7', nombre: null }, mayorista: 'pack' });
  assert.strictEqual(env.prcEnvArmarLote([f]).codigos[0].mayorista, 'pack');
  assert.ok(!('mayorista' in env.prcEnvArmarLote([{ ...f, mayorista: '' }]).codigos[0]));
  assert.strictEqual(env.prcEnvFilaDeCodigo({ plu: '2', kgPorUnidad: 1, granelPlu: '7', mayorista: 'bulto' }).mayorista, 'bulto');
  assert.ok(!('mayorista' in env.prcEnvCopia(f)));
});

test('modal: sugiere mayorista desde 5 kg solo si no está marcado; pcmArmar propaga la marca', () => {
  assert.strictEqual(m.pcmSugiereMayorista('10', ''), true);
  assert.strictEqual(m.pcmSugiereMayorista('5', ''), true);
  assert.strictEqual(m.pcmSugiereMayorista('4,9', ''), false);
  assert.strictEqual(m.pcmSugiereMayorista('', ''), false);
  assert.strictEqual(m.pcmSugiereMayorista('10', 'bulto'), false);
  const comps = [{ plu: '1', nombre: 'MIEL', cantidad: 10, unidad: 'kg' }];
  assert.strictEqual(m.pcmArmar('envasado', { plu: '9' }, comps, ['mp'], '10', [], [], 'bulto').campos.mayorista, 'bulto');
  assert.strictEqual(m.pcmArmar('receta', { plu: '9' }, comps, ['no'], '10', [], [], 'pack').campos.mayorista, 'pack');
  assert.ok(!('mayorista' in m.pcmArmar('envasado', { plu: '9' }, comps, ['mp'], '10').campos));
});

test('listado Producción: mayorista sin IVA (rótulo, tipo, vigente neto); no mayorista o con error → null', () => {
  const s = { minorista: { precio: 100, deltaPct: 5, sinIva: true, tipoMayorista: 'bulto', vigenteNeto: 95 } };
  const d = l.detalleSinIvaProdLst({ mayorista: true, mayoristaTipo: 'bulto' }, s);
  assert.strictEqual(d.etiqueta, 'Bulto s/IVA');
  assert.strictEqual(d.vigenteNeto, 95);
  assert.strictEqual(l.detalleSinIvaProdLst({ mayorista: false }, s), null);
  assert.strictEqual(l.detalleSinIvaProdLst({ mayorista: true }, { error: 'costo' }), null);
  assert.strictEqual(l.detalleSinIvaProdLst({ mayorista: true }, { minorista: { precio: 1 } }), null);
});

test('listado Producción: nota de piso solo en no mayoristas con vinculado pisoAplicado', () => {
  const f = { sugeridos: { sistema: { mayoristas: [{ plu: '55', tipo: 'pack', pisoAplicado: true, pisoKg: 1234 }, { plu: '56' }] } } };
  assert.match(l.notaPisoProdLst(f), /^piso aplicado: \$ 1\.234\/kg \(Pack 55\)$/);
  assert.strictEqual(l.notaPisoProdLst({ ...f, mayorista: true }), '');
  assert.strictEqual(l.notaPisoProdLst({ sugeridos: { sistema: { mayoristas: [{ plu: '56' }] } } }), '');
  assert.strictEqual(l.notaPisoProdLst({ sugeridos: {} }), '');
});
