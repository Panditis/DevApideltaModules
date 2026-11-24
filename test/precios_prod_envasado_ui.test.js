'use strict';
// Helpers puros del editor de Envasado (rediseño Producción F2). Scripts de browser: sin `document` sólo exportan.
const test = require('node:test');
const assert = require('node:assert');
globalThis.API_PROD = '/api/precios/produccion';
globalThis.prrTxt = n => (n == null ? '' : String(n).replace('.', ','));
globalThis.prrNum = v => { const t = String(v ?? '').trim().replace(',', '.'); return t === '' ? null : Number(t); };
const env = require('../public/js/precios_prod_envasado.js');
const arbol = require('../public/js/precios_prod_env_arbol.js');
const granel = require('../public/js/precios_prod_granel.js');
const grilla = require('../public/js/precios_prod_codigos_grilla.js');
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const FAMILIAS = [
  { familia: 'Dulces', costoKg: null, variedades: [{ id: 'p-dl', nombre: 'Leche', granelPlu: '900', plus: 2 }] },
  { familia: 'Miel', costoKg: 3000, variedades: [{ id: 'p-pr', nombre: 'Pradera', granelPlu: '7067', plus: 3 }, { id: 'p-mo', nombre: 'Monte', granelPlu: '7068', plus: 0 }] },
  { familia: '', costoKg: null, variedades: [{ id: 'p-x', nombre: 'Suelta', granelPlu: '5', plus: 1 }] },
];

test('árbol: advertencia por variedad sin códigos y por familia con alguna', () => {
  assert.strictEqual(env.preMotivoVariedad(FAMILIAS[1].variedades[0]), '');
  assert.match(env.preMotivoVariedad(FAMILIAS[1].variedades[1]), /Sin códigos/);
  assert.strictEqual(env.preMotivoFamilia(FAMILIAS[0]), '');
  assert.strictEqual(env.preMotivoFamilia(FAMILIAS[1]), '1 variedad sin códigos');
});

test('árbol: buscador por familia (muestra todas), variedad o PLU granel, sin tildes ni mayúsculas', () => {
  assert.strictEqual(env.preFiltrarArbol(FAMILIAS, '', norm), FAMILIAS);
  assert.deepStrictEqual(env.preFiltrarArbol(FAMILIAS, 'MIEL', norm).map(f => [f.familia, f.variedades.length]), [['Miel', 2]]);
  assert.deepStrictEqual(env.preFiltrarArbol(FAMILIAS, 'mont', norm).map(f => f.variedades.map(v => v.id)), [['p-mo']]);
  assert.deepStrictEqual(env.preFiltrarArbol(FAMILIAS, '7067', norm).map(f => f.variedades.map(v => v.id)), [['p-pr']]);
  assert.deepStrictEqual(env.preFiltrarArbol(FAMILIAS, 'sin familia', norm).map(f => f.familia), ['']);
  assert.deepStrictEqual(env.preFiltrarArbol(FAMILIAS, 'nada', norm), []);
});

test('árbol: totales y búsqueda de familia/variedad', () => {
  assert.deepStrictEqual(env.preTotales(FAMILIAS[1]), { variedades: 2, plus: 3 });
  assert.strictEqual(env.preFamiliaDe(FAMILIAS, ' MIEL ').familia, 'Miel');
  assert.strictEqual(env.preVariedadDe(FAMILIAS, 'p-mo').familia.familia, 'Miel');
  assert.strictEqual(env.preVariedadDe(FAMILIAS, 'nope'), null);
});

test('baja: el texto dice cuántas variedades y PLUs se pierden', () => {
  const t = env.preTextoBorrado('familia', 'Miel', { variedades: 2, plus: 3 });
  assert.match(t, /2 variedades/);
  assert.match(t, /3 códigos/);
  assert.match(env.preTextoBorrado('familia', 'X', { variedades: 1, plus: 1 }), /1 variedad y 1 código/);
  assert.match(env.preTextoBorrado('variedad', 'Pradera', { plus: 0 }), /0 códigos/);
});

test('costo/kg de la familia: vacío borra, coma decimal, inválido da error', () => {
  assert.deepStrictEqual(env.preParseCostoFamilia(''), { costoKg: null });
  assert.deepStrictEqual(env.preParseCostoFamilia(' 3000,5 '), { costoKg: 3000.5 });
  assert.deepStrictEqual(env.preParseCostoFamilia('0'), { costoKg: 0 });
  assert.ok(env.preParseCostoFamilia('-1').error);
  assert.ok(env.preParseCostoFamilia('abc').error);
});

test('URL de familia: la vacía viaja como "~"; el resto, codificada', () => {
  assert.strictEqual(arbol.preUrlFamilia(''), '/api/precios/produccion/envasado/familias/~');
  assert.strictEqual(arbol.preUrlFamilia('Dulces de leche'), '/api/precios/produccion/envasado/familias/Dulces%20de%20leche');
});

test('menú del nodo: familia con costo salvo "Sin familia"; variedad sólo eliminar', () => {
  assert.deepStrictEqual(arbol.preItemsMenu('fam', 'Miel').map(i => i[0]), ['nueva', 'renombrar', 'costo', 'borrar']);
  assert.deepStrictEqual(arbol.preItemsMenu('fam', '').map(i => i[0]), ['nueva', 'renombrar', 'borrar']);
  assert.deepStrictEqual(arbol.preItemsMenu('var').map(i => i[0]), ['borrarVar']);
});

test('Granel: sucio si cambia nombre o PLU; validación y body', () => {
  const ed = granel.preEdGranelDe({ id: 'p-pr', nombre: 'Pradera', granelPlu: 7067, granelNombre: 'MIEL', costoKgGranel: 2500, costoKgFamilia: null, actualizado: 'T1' });
  assert.strictEqual(granel.preGranelSucio(ed), false);
  assert.strictEqual(granel.preGranelSucio({ ...ed, nombre: ' Pradera ' }), false);
  assert.strictEqual(granel.preGranelSucio({ ...ed, nombre: 'Pradera 2' }), true);
  assert.strictEqual(granel.preGranelSucio({ ...ed, granelPlu: '7068' }), true);
  assert.strictEqual(granel.preErrorGranel(ed), '');
  assert.match(granel.preErrorGranel({ ...ed, nombre: ' ' }), /nombre/);
  assert.match(granel.preErrorGranel({ ...ed, granelPlu: '' }), /granel/);
  assert.deepStrictEqual(granel.preBodyGranel({ ...ed, nombre: ' Pradera 2 ' }), { nombre: 'Pradera 2', granelPlu: '7067', actualizado: 'T1' });
});

test('precarga de SIGA: peso del granel y resto de la fórmula en "Otros" (sin granel ni el propio código)', () => {
  const r = grilla.prcDesdePrecarga({ kgPorUnidad: 0.5, componentes: [{ plu: '7067', cantidad: 0.5 }, { plu: '6334', cantidad: 1 }, { plu: '6335', cantidad: 2 }, { plu: '9001', cantidad: 1 }], avisoGranel: null }, '7067', '9001');
  assert.deepStrictEqual(r, { kg: '0,5', otros: '6334, 6335×2', aviso: '' });
  assert.deepStrictEqual(grilla.prcDesdePrecarga({ kgPorUnidad: null, componentes: [], mensaje: 'Sin fórmula' }, '7067', '9001'), { kg: '', otros: '', aviso: 'Sin fórmula' });
});

test('grilla de Envasado: lote con insumos tildados (rol del catálogo) y sin minutos', () => {
  const filas = [grilla.prcNuevaFila({ plu: '9001', kg: '0,5', ins: [{ plu: '6334', cantidad: 1, rol: 'envase' }, { plu: '6335', cantidad: 2, rol: 'tapa' }, { plu: '1', cantidad: 1 }] })];
  const { codigos, errores } = grilla.prcArmarLote(filas);
  assert.deepStrictEqual(errores, []);
  assert.deepStrictEqual(codigos, [{ plu: '9001', kgPorUnidad: 0.5, insumos: [{ plu: '6334', cantidad: 1, rol: 'envase' }, { plu: '6335', cantidad: 2, rol: 'tapa' }, { plu: '1', cantidad: 1 }] }]);
});
