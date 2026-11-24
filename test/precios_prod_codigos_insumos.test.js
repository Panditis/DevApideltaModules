'use strict';
// Lógica pura de las tildes de insumos y del autocompletado desde SIGA (Producción › Códigos).
const test = require('node:test');
const assert = require('node:assert');
const m = require('../public/js/precios_prod_codigos_insumos.js');

const CAT = [{ plu: '6334', cantidad: 2, rol: 'envase', nombre: 'ENVASE PET 500 CC GRANDE', origen: 'sobrescrito' }, { plu: '6335', cantidad: 1, rol: null, nombre: 'ETIQUETA' }];
const fila = (ins, sinSiga = false) => ({ ins, sinSiga });

test('columnas: catálogo, pendientes y solo-de-un-código, sin repetir ni contar Sin SIGA', () => {
  const cols = m.prciColumnas(CAT, [{ plu: '7000', cantidad: 1 }, { plu: '6334', cantidad: 9 }], [
    fila([{ plu: '8000', cantidad: 3, rol: 'tapa' }, { plu: '6335', cantidad: 5 }]), fila([{ plu: '9999', cantidad: 1 }], true)]);
  assert.deepStrictEqual(cols.map(c => [c.plu, c.origen, c.cantidad, c.rol]), [
    ['6334', 'catalogo', 2, 'envase'], ['6335', 'catalogo', 1, null], ['7000', 'nuevo', 1, null], ['8000', 'codigo', 3, 'tapa']]);
  assert.deepStrictEqual(m.prciColumnas(undefined, undefined, undefined), []);
});

test('tildar copia cantidad y rol del catálogo; destildar quita; no muta', () => {
  const ins = [{ plu: '1', cantidad: 1 }];
  const col = m.prciColumnas(CAT, [], [])[0];
  const con = m.prciTildar(ins, col, true);
  assert.deepStrictEqual(con, [{ plu: '1', cantidad: 1 }, { plu: '6334', cantidad: 2, rol: 'envase' }]);
  assert.deepStrictEqual(ins, [{ plu: '1', cantidad: 1 }]);
  assert.deepStrictEqual(m.prciTildar(con, col, false), ins);
  assert.deepStrictEqual(m.prciTildar([], m.prciColumnas(CAT, [], [])[1], true), [{ plu: '6335', cantidad: 1 }]); // sin rol: no manda rol
});

test('rótulos: nombre corto con elipsis y detalle de cantidad/rol/origen', () => {
  assert.strictEqual(m.prciCorto('ENVASE PET 500 CC GRANDE', '6334'), 'ENVASE PET 500 …');
  assert.strictEqual(m.prciCorto('TAPA', '1'), 'TAPA');
  assert.strictEqual(m.prciCorto('', '1'), '1');
  assert.strictEqual(m.prciDetalle({ cantidad: 1.5, rol: 'tapa', origen: 'catalogo' }), '×1,5 · tapa');
  assert.strictEqual(m.prciDetalle({ cantidad: 1, rol: null, origen: 'codigo' }), '×1 · solo este código');
  assert.strictEqual(m.prciMinutosTxt(null), 'sin definir');
  assert.strictEqual(m.prciMinutosTxt(2.5), '2,5 min/u');
});

test('propuesta SIGA: ignora kg, tilda catálogo, suma lo que falta y avisa diferencias sin pisar lo cargado', () => {
  const comp = [
    { plu: '5000', cantidad: 1, unidad: 'kg' }, { plu: 6334, cantidad: 2, unidad: 'u' }, { plu: '7000', nombre: 'TAPA', cantidad: 1, unidad: 'u' },
    { plu: '6335', cantidad: 3, unidad: 'u' }, { plu: '8000', nombre: 'PRECINTO', cantidad: 4, unidad: 'u' },
  ];
  const r = m.prciPropuesta(comp, m.prciColumnas(CAT, [], []), [{ plu: '8000', cantidad: 1 }]);
  assert.deepStrictEqual(r.tildar, [{ plu: '6334', cantidad: 2, rol: 'envase' }, { plu: '7000', cantidad: 1 }, { plu: '6335', cantidad: 1 }]);
  assert.deepStrictEqual(r.sumar, [{ plu: '7000', cantidad: 1, nombre: 'TAPA' }, { plu: '8000', cantidad: 4, nombre: 'PRECINTO' }]);
  assert.deepStrictEqual(r.avisos, [{ plu: '6335', nombre: null, tiene: 1, siga: 3 }, { plu: '8000', nombre: 'PRECINTO', tiene: 1, siga: 4 }]);
  assert.deepStrictEqual(m.prciPropuesta([], CAT, []), { tildar: [], sumar: [], avisos: [] });
  const t = m.prciTextoAvisos(r, '9001');
  assert.match(t[0], /9001: se agregan al catálogo .*TAPA \(7000\) ×1, PRECINTO \(8000\) ×4/);
  assert.strictEqual(t.length, 3);
});

test('delta: suma extras (rol null) al delta actual, repone los quitados y conserva sobrescribe/minutos', () => {
  const d = m.prciDelta({ extras: [{ plu: '1', cantidad: 1, rol: 'tapa' }], quita: ['6334'], sobrescribe: { 6335: { cantidad: 2 } }, minutosDefault: 4 },
    [{ plu: '7000', cantidad: 1, nombre: 'X' }, { plu: '6334', cantidad: 1 }]);
  assert.deepStrictEqual(d, { extras: [{ plu: '1', cantidad: 1, rol: 'tapa' }, { plu: '7000', cantidad: 1, rol: null }], quita: [], sobrescribe: { 6335: { cantidad: 2 } }, minutosDefault: 4 });
  assert.deepStrictEqual(m.prciDelta(null, [{ plu: '5', cantidad: 2 }]), { extras: [{ plu: '5', cantidad: 2, rol: null }], quita: [], sobrescribe: {} });
});

test('extras a guardar: solo los pendientes que quedaron tildados en algún código que se guarda', () => {
  const pend = [{ plu: '7000', cantidad: 1 }, { plu: '8000', cantidad: 1 }, { plu: '9000', cantidad: 1 }];
  const r = m.prciExtrasAGuardar([fila([{ plu: '7000', cantidad: 1 }]), fila([{ plu: '8000', cantidad: 1 }], true)], pend);
  assert.deepStrictEqual(r.map(p => p.plu), ['7000']);
});
