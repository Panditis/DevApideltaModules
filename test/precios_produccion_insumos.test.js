'use strict';
const test = require('node:test');
const assert = require('node:assert');
const h = require('../lib/precios_produccion_herencia');
const produccion = require('../lib/precios_produccion');

const BASE = { catalogo: [{ plu: '10', cantidad: 1, rol: 'envase' }, { plu: '11', cantidad: 2 }, { plu: '12', cantidad: 1, rol: 'etiqueta' }], minutosDefault: 3 };

test('catalogoEfectivo: sin delta = base; quita, sobrescribe, extras y minutos', () => {
  const sin = h.catalogoEfectivo(BASE, null);
  assert.deepStrictEqual(sin.catalogo.map(i => [i.plu, i.cantidad, i.rol, i.origen]), [['10', 1, 'envase', 'heredado'], ['11', 2, null, 'heredado'], ['12', 1, 'etiqueta', 'heredado']]);
  assert.deepStrictEqual([sin.minutos, sin.minutosOrigen], [3, 'heredado']);
  const ef = h.catalogoEfectivo(BASE, { extras: [{ plu: '20', cantidad: 4, rol: 'tapa' }], quita: ['12'], sobrescribe: { 11: { cantidad: 5, rol: 'tapa' } }, minutosDefault: 0 });
  assert.deepStrictEqual(ef.catalogo, [
    { plu: '10', cantidad: 1, rol: 'envase', origen: 'heredado' },
    { plu: '11', cantidad: 5, rol: 'tapa', origen: 'sobrescrito', baseCantidad: 2 },
    { plu: '20', cantidad: 4, rol: 'tapa', origen: 'propio' },
  ]);
  assert.deepStrictEqual([ef.minutos, ef.minutosOrigen], [0, 'propio']); // 0 es un valor propio válido
  assert.strictEqual(h.catalogoEfectivo({ catalogo: [] }, null).minutos, null);
  assert.deepStrictEqual(BASE.catalogo[1], { plu: '11', cantidad: 2 }); // no muta
});

test('huerfanosCatalogo y podarDelta', () => {
  const vars = [{ id: 'a', nombre: 'A', delta: { sobrescribe: { 11: { cantidad: 3 } }, quita: ['12'] } }, { id: 'b', nombre: 'B', delta: null }];
  assert.deepStrictEqual(h.huerfanosCatalogo(vars, [{ plu: '10' }]), [{ id: 'a', nombre: 'A', claves: ['11'] }]);
  assert.deepStrictEqual(h.huerfanosCatalogo(vars, BASE.catalogo), []);
  assert.deepStrictEqual(h.podarDelta({ extras: [], quita: ['12', '10'], sobrescribe: {} }, [{ plu: '10' }]), { extras: [], quita: ['10'], sobrescribe: {} });
  assert.strictEqual(h.podarDelta({ extras: [], quita: ['12'], sobrescribe: {} }, [{ plu: '10' }]), null);
});

test('catalogoDesdeCodigos: base = común con moda, delta = diferencias; sin códigos hereda', () => {
  const r = h.catalogoDesdeCodigos([
    { id: 'a', nombre: 'A', codigos: [{ insumos: [{ plu: '10', cantidad: 1, rol: 'envase' }, { plu: '11', cantidad: 2, rol: null }], minutosPorUnidad: 3 },
      { insumos: [{ plu: '10', cantidad: 1, rol: 'envase' }], minutosPorUnidad: 3 }] },
    { id: 'b', nombre: 'B', codigos: [{ insumos: [{ plu: '10', cantidad: 2, rol: 'envase' }, { plu: '30', cantidad: 1, rol: 'tapa' }], minutosPorUnidad: 5 }] },
    { id: 'c', nombre: 'C', codigos: [{ insumos: [{ plu: '10', cantidad: 1, rol: 'envase' }], minutosPorUnidad: 3 }] },
    { id: 'd', nombre: 'D', codigos: [] },
  ]);
  assert.deepStrictEqual(r.base, { catalogo: [{ plu: '10', cantidad: 1, rol: 'envase' }], minutosDefault: 3 });
  assert.deepStrictEqual(r.variedades.map(v => [v.id, v.delta]), [
    ['a', { extras: [{ plu: '11', cantidad: 2 }], quita: [], sobrescribe: {} }],
    ['b', { extras: [{ plu: '30', cantidad: 1, rol: 'tapa' }], quita: [], sobrescribe: { 10: { cantidad: 2 } }, minutosDefault: 5 }],
    ['c', null], ['d', null],
  ]);
});

test('validarCatalogo / validarMinutosDefault / validarInsumosDelta', () => {
  assert.deepStrictEqual(produccion.validarCatalogo([{ plu: '10', cantidad: 1, rol: 'envase' }, { plu: 11, cantidad: 2 }]), [{ plu: '10', cantidad: 1, rol: 'envase' }, { plu: '11', cantidad: 2 }]);
  assert.throws(() => produccion.validarCatalogo([{ plu: '10', cantidad: 1 }, { plu: '10', cantidad: 2 }]), /repetido/);
  assert.throws(() => produccion.validarCatalogo([{ plu: '10', cantidad: 0 }]), /cantidad/);
  assert.throws(() => produccion.validarCatalogo([{ plu: '10', cantidad: 1, rol: 'caja' }]), /rol/);
  assert.throws(() => produccion.validarCatalogo(Array.from({ length: 101 }, (_, i) => ({ plu: String(i + 1), cantidad: 1 }))), /100/);
  assert.strictEqual(produccion.validarMinutosDefault(null), null);
  assert.throws(() => produccion.validarMinutosDefault(-1), /minutosDefault/);
  const cat = BASE.catalogo;
  assert.strictEqual(produccion.validarInsumosDelta(null, cat), null);
  assert.strictEqual(produccion.validarInsumosDelta({ extras: [], quita: [], sobrescribe: {} }, cat), null);
  assert.deepStrictEqual(produccion.validarInsumosDelta({ extras: [{ plu: '20', cantidad: 1 }], quita: ['12'], sobrescribe: { 11: { rol: 'tapa' } }, minutosDefault: 2 }, cat),
    { extras: [{ plu: '20', cantidad: 1 }], quita: ['12'], sobrescribe: { 11: { rol: 'tapa' } }, minutosDefault: 2 });
  assert.throws(() => produccion.validarInsumosDelta({ extras: [{ plu: '10', cantidad: 1 }] }, cat), /ya está en el catálogo base/);
  assert.throws(() => produccion.validarInsumosDelta({ quita: ['99'] }, cat), /no está en el catálogo base/);
  assert.throws(() => produccion.validarInsumosDelta({ sobrescribe: { 99: { cantidad: 1 } } }, cat), /no está en el catálogo base/);
  assert.throws(() => produccion.validarInsumosDelta({ sobrescribe: { 11: {} } }, cat), /cantidad o rol/);
  assert.throws(() => produccion.validarInsumosDelta({ quita: ['11'], sobrescribe: { 11: { cantidad: 1 } } }, cat), /a la vez/);
  assert.throws(() => produccion.validarInsumosDelta([], cat), /objeto/);
});

test('familias: el costo conserva el catálogo y el catálogo conserva el costo; renombrar muda la entrada entera', () => {
  const f0 = { Miel: { costoKg: 100 } };
  const f1 = produccion.conEntradaFamilia(f0, 'Miel', { ...produccion.entradaFamilia(f0, 'miel'), catalogoInsumos: [{ plu: '1', cantidad: 1 }], actualizado: 't' });
  assert.deepStrictEqual(f1, { Miel: { costoKg: 100, catalogoInsumos: [{ plu: '1', cantidad: 1 }], actualizado: 't' } });
  assert.deepStrictEqual(produccion.conCostoFamilia(f1, 'Miel', null), { Miel: { catalogoInsumos: [{ plu: '1', cantidad: 1 }], actualizado: 't' } });
  assert.strictEqual(produccion.conCostoFamilia(f1, 'MIEL', 200).MIEL.catalogoInsumos.length, 1);
  assert.deepStrictEqual(produccion.conFamiliaRenombrada(f1, 'Miel', 'Mieles'), { Mieles: f1.Miel });
  assert.deepStrictEqual(f0, { Miel: { costoKg: 100 } }); // no muta
});
