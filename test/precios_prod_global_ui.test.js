'use strict';
// Funciones puras de la vista global Presentaciones (rediseño Producción F3): filtros, agrupación, lotes por acción, mapeo de
// errores a filas, Pack/Bulto portado. Script de browser sin DOM: sólo exporta.
const test = require('node:test');
const assert = require('node:assert');
const g = require('../public/js/precios_prod_global_datos.js');

const F = (o) => ({ productoId: 'p-a', clase: 'receta', producto: 'Pepas', variante: 'Membrillo', recetaId: 'membrillo', receta: 'Membrillo', plu: '101',
  sinSiga: false, nombre: 'Pepas 500 g', kgPorUnidad: 0.5, envase: null, insumos: [], minutosPorUnidad: null, validado: false, actualizado: 't1', ...o });
const FILAS = [
  F({}),
  F({ plu: '102', nombre: 'Pepas 1 kg', kgPorUnidad: 1, envase: '900', receta: null }), // asignada a la base: sin receta
  F({ recetaId: 'batata', variante: 'Batata', receta: 'Batata', plu: null, nombre: null, kgPorUnidad: null }), // variedad sin código
  F({ productoId: 'p-m', clase: 'envasado', producto: 'Miel', variante: 'Pradera', recetaId: null, receta: '7067', plu: '201', nombre: 'Miel 500 g' }),
  F({ productoId: 'p-s', clase: 'envasado', producto: '', variante: 'Suelta', recetaId: null, receta: null, plu: 'n-vieja', sinSiga: true, nombre: null }),
];

test('filtrar: clase, Sin receta, Sin código y buscador (sin tildes, por código/nombre/variante/producto)', () => {
  assert.strictEqual(g.prgFiltrar(FILAS).length, 5);
  assert.deepStrictEqual(g.prgFiltrar(FILAS, { clase: 'envasado' }).map(f => f.plu), ['201', 'n-vieja']);
  assert.deepStrictEqual(g.prgFiltrar(FILAS, { modo: 'sinReceta' }).map(f => f.plu), ['102', 'n-vieja']);
  assert.deepStrictEqual(g.prgFiltrar(FILAS, { modo: 'sinCodigo' }).map(f => f.variante), ['Batata']);
  assert.deepStrictEqual(g.prgFiltrar(FILAS, { q: 'pradera' }).map(f => f.plu), ['201']);
  assert.deepStrictEqual(g.prgFiltrar(FILAS, { q: ' 1 KG ' }).map(f => f.plu), ['102']);
  assert.deepStrictEqual(g.prgFiltrar(FILAS, { q: 'sin familia' }).map(f => f.plu), ['n-vieja']); // familia vacía se busca como "Sin familia"
  assert.deepStrictEqual(g.prgFiltrar(FILAS, { clase: 'receta', modo: 'sinReceta', q: 'pepas' }).map(f => f.plu), ['102']);
  assert.deepStrictEqual(g.prgConteos(FILAS), { todas: 5, sinReceta: 2, sinCodigo: 1 });
  assert.deepStrictEqual(g.prgFiltrar(null), []);
});

test('agrupar: por producto/familia en orden, con conteos de códigos, sin receta y sin código', () => {
  const gs = g.prgAgrupar(FILAS);
  assert.deepStrictEqual(gs.map(x => [x.producto, x.clase, x.filas.length, x.codigos, x.sinReceta, x.sinCodigo]),
    [['Pepas', 'receta', 3, 2, 1, 1], ['Miel', 'envasado', 1, 1, 0, 0], ['Sin familia', 'envasado', 1, 1, 1, 0]]);
  assert.deepStrictEqual(g.prgAgrupar([]), []);
  // la misma etiqueta en clases distintas no se mezcla
  assert.strictEqual(g.prgAgrupar([F({}), F({ clase: 'envasado', productoId: 'p-x' })]).length, 2);
});

test('estado de fila: sin código, Sin SIGA, costeo del producto o snapshot si todavía no llegó', () => {
  assert.strictEqual(g.prgEstadoFila(F({ plu: null }), null).t, 'sinCodigo');
  assert.strictEqual(g.prgEstadoFila(F({ plu: 'n-x', sinSiga: true }), null).t, 'sin');
  assert.deepStrictEqual(g.prgEstadoFila(F({ validado: true }), null), { t: 'ok', m: 'Validado' });
  assert.strictEqual(g.prgEstadoFila(F({}), null).t, 'sv');
  const det = pres => ({ presentaciones: { 101: pres } });
  assert.strictEqual(g.prgEstadoFila(F({}), det({ estado: 'cambio', faltantes: [] })).t, 'cambio');
  assert.strictEqual(g.prgEstadoFila(F({}), det({ estado: 'ok', faltantes: [] })).t, 'ok');
  assert.strictEqual(g.prgEstadoFila(F({}), det({ estado: 'ok', faltantes: ['mermaPct'] })).t, 'falta'); // faltantes gana
  assert.strictEqual(g.prgEstadoFila(F({}), det({ estado: 'sin-validar', faltantes: [] })).t, 'sv');
  assert.strictEqual(g.prgEstadoFila(F({ plu: '999' }), det({ estado: 'ok' })).t, 'sv'); // no hay costeo de ese código: snapshot
});

test('validar todos: sólo sin validar o con cambios', () => {
  const dets = { 'p-a': { presentaciones: { 101: { estado: 'ok', faltantes: [] }, 102: { estado: 'cambio', faltantes: [] } } } };
  const r = g.prgParaValidar(FILAS.filter(f => f.plu && !f.sinSiga), id => dets[id] || null);
  assert.deepStrictEqual(r.map(f => f.plu), ['102', '201']); // 101 ya validado; 201 sin costeo cargado → snapshot sin validar
});

test('variedades: de un producto (para asignar receta) y destinos de pegado', () => {
  assert.deepStrictEqual(g.prgVariedadesDe(FILAS, 'p-a'), [{ recetaId: 'batata', nombre: 'Batata' }, { recetaId: 'membrillo', nombre: 'Membrillo' }]);
  assert.deepStrictEqual(g.prgVariedadesDe(FILAS, 'p-m'), []); // Envasado no tiene receta
  const v = g.prgVariedades(FILAS);
  assert.deepStrictEqual(v.map(x => x.label), ['Pepas › Membrillo', 'Pepas › Batata', 'Miel › Pradera', 'Sin familia › Suelta']);
  assert.strictEqual(v.length, 4); // 101 y 102 comparten variedad: una sola entrada
});

test('lotes: asignar-receta exige Con receta, un solo producto y recetaId', () => {
  const act = { 'p-a': 't1', 'p-m': 't9' };
  const ok = g.prgArmarLotes('asignar-receta', [FILAS[1]], act, { recetaId: 'membrillo' });
  assert.deepStrictEqual(ok.lotes, [{ accion: 'asignar-receta', items: [{ productoId: 'p-a', plu: '102' }], actualizados: { 'p-a': 't1' }, recetaId: 'membrillo' }]);
  assert.match(g.prgArmarLotes('asignar-receta', [FILAS[0], FILAS[3]], act, { recetaId: 'x' }).error, /solo aplica a Con receta/);
  assert.match(g.prgArmarLotes('asignar-receta', [FILAS[0], F({ productoId: 'p-b' })], act, { recetaId: 'x' }).error, /un solo producto/);
  assert.match(g.prgArmarLotes('asignar-receta', [FILAS[0]], act, {}).error, /variedad/);
});

test('lotes: asignar-envase, duplicar, eliminar y validar', () => {
  const act = { 'p-a': 't1', 'p-m': 't9' };
  const sel = [FILAS[0], FILAS[3]]; // ambas clases
  const env = g.prgArmarLotes('asignar-envase', sel, act, { envasePlu: ' 900 ' });
  assert.deepStrictEqual(env.lotes[0].actualizados, { 'p-a': 't1', 'p-m': 't9' });
  assert.strictEqual(env.lotes[0].envasePlu, '900');
  assert.match(g.prgArmarLotes('asignar-envase', sel, act, { envasePlu: 'abc' }).error, /numérico/);
  const dup = g.prgArmarLotes('duplicar', sel, act, { nuevos: ['301', '302'] });
  assert.deepStrictEqual(dup.lotes[0].items, [{ productoId: 'p-a', plu: '101', nuevoPlu: '301' }, { productoId: 'p-m', plu: '201', nuevoPlu: '302' }]);
  assert.match(g.prgArmarLotes('duplicar', sel, act, { nuevos: ['301'] }).error, /un código nuevo por cada código/);
  assert.match(g.prgArmarLotes('duplicar', sel, act, { nuevos: ['301', 'x'] }).error, /línea 2/);
  assert.match(g.prgArmarLotes('duplicar', sel, act, { nuevos: ['301', '301'] }).error, /repetido/);
  assert.strictEqual(g.prgArmarLotes('eliminar', [FILAS[4]], act).lotes[0].items[0].plu, 'n-vieja'); // también claves n-…
  assert.deepStrictEqual(g.prgArmarLotes('validar', sel, act).lotes[0].items.map(i => i.plu), ['101', '201']);
  assert.match(g.prgArmarLotes('validar', [FILAS[2]], act).error, /al menos un código/); // variedad sin código no se selecciona
  assert.match(g.prgArmarLotes('volar', sel, act).error, /desconocida/);
});

test('lotes: más de 100 códigos se parten y cada parte lleva sólo sus actualizados', () => {
  const muchas = Array.from({ length: 230 }, (_, i) => F({ productoId: i < 150 ? 'p-a' : 'p-b', plu: String(1000 + i) }));
  const lotes = g.prgArmarLotes('validar', muchas, { 'p-a': 'a1', 'p-b': 'b1' }).lotes;
  assert.deepStrictEqual(lotes.map(l => l.items.length), [100, 100, 30]);
  assert.deepStrictEqual(Object.keys(lotes[0].actualizados), ['p-a']);
  assert.deepStrictEqual(Object.keys(lotes[1].actualizados).sort(), ['p-a', 'p-b']);
  assert.deepStrictEqual(Object.keys(lotes[2].actualizados), ['p-b']);
  assert.deepStrictEqual(g.prgMezclarActualizados({ 'p-a': 'a1', 'p-b': 'b1' }, [{ productoId: 'p-a', actualizado: 'a2' }]), { 'p-a': 'a2', 'p-b': 'b1' });
});

test('respuesta del lote: red, SIGA, conflicto, errores por fila, error simple y éxito con fallidos', () => {
  const r = (status, datos, ok = status === 200 && !datos.error) => ({ status, ok, datos });
  assert.strictEqual(g.prgInterpretar(r(0, { error: 'sin red' }, false)).tipo, 'red');
  assert.strictEqual(g.prgInterpretar(r(503, { error: 'SIGA no responde' }, false)).tipo, 'siga');
  assert.strictEqual(g.prgInterpretar(r(409, {}, false)).tipo, 'conflicto');
  const errs = [{ fila: 0, productoId: 'p-a', plu: '101', error: 'nuevoPlu: no existe' }, { fila: 0, productoId: 'p-a', plu: '101', error: 'otro' }, { fila: 1, productoId: 'p-m', plu: '201', error: 'x' }];
  const e = g.prgInterpretar(r(200, { error: 'hay 2 filas con error', errores: errs }, false));
  assert.strictEqual(e.tipo, 'errores');
  assert.deepStrictEqual([...g.prgErroresPorFila(e.errores)], [['p-a|101', 'nuevoPlu: no existe; otro'], ['p-m|201', 'x']]);
  assert.strictEqual(g.prgInterpretar(r(200, { error: 'accion: debe ser…' }, false)).tipo, 'error');
  const ok = g.prgInterpretar(r(200, { accion: 'validar', guardados: [{ productoId: 'p-a', actualizado: 't2' }], fallidos: [{ productoId: 'p-m', status: 409, error: 'cambió' }] }));
  assert.strictEqual(ok.tipo, 'ok');
  assert.strictEqual(ok.fallidos.length, 1);
  const nombre = id => ({ 'p-m': 'Miel › Pradera' })[id] || id;
  assert.match(g.prgTextoFallidos(ok.fallidos, nombre), /este producto: Miel › Pradera \(otro usuario lo cambió\)/);
  assert.strictEqual(g.prgTextoFallidos([], nombre), '');
});

test('Pack/Bulto portado: filas por código con vínculos, sugerido del sistema y sin vínculos omitido', () => {
  const esquema = {
    nombre: 'Pepas 500 g',
    mayoristas: [{ plu: '5001', nombre: 'Pack x6', tipo: 'pack', origen: 'siga', unidades: 6, vigente: 2900 }, { plu: '5002', nombre: 'Bulto x24', tipo: 'bulto', unidades: 24, vigente: 11000 }],
    sugeridos: { sistema: { mayoristas: [{ plu: '5001', neto: 2500, conIva: 3025, deltaPct: 4.3, estado: 'subir', margenTotalNetoPct: 31.2, margenTotalIvaPct: 58 }] } },
  };
  const dets = { 'p-a': { presentaciones: { 101: { nombre: 'Pepas 500 g', esquema }, 102: { esquema: { mayoristas: [] } } } } };
  const grupos = g.prgFilasPackBulto(FILAS.filter(f => f.plu), id => dets[id] || null);
  assert.strictEqual(grupos.length, 1); // 102 sin vínculos y 201 sin costeo: no aparecen
  assert.deepStrictEqual([grupos[0].plu, grupos[0].producto, grupos[0].variedad], ['101', 'Pepas', 'Membrillo']);
  assert.deepStrictEqual(grupos[0].filas[0], { plu: '5001', nombre: 'Pack x6', tipo: 'pack', origen: 'siga', unidades: 6, vigente: 2900, neto: 2500, conIva: 3025, deltaPct: 4.3, estado: 'subir', margenNetoPct: 31.2, margenIvaPct: 58, faltante: null });
  assert.strictEqual(grupos[0].filas[1].neto, null); // sin sugerido para ese bulto
  // sugerido con error del motor: se muestran los vínculos con el vigente y sin precios
  const roto = { 'p-a': { presentaciones: { 101: { esquema: { ...esquema, sugeridos: { sistema: { error: 'sin costo' } } } } } } };
  const g2 = g.prgFilasPackBulto([FILAS[0]], id => roto[id]);
  assert.deepStrictEqual([g2[0].filas[0].neto, g2[0].filas[0].vigente], [null, 2900]);
});

test('Pack/Bulto con todos: incluye códigos sin vínculos y respeta el origen manual', () => {
  const esquema = { mayoristas: [{ plu: '5001', nombre: 'Pack x6', tipo: 'pack', origen: 'manual' }, { plu: '5002', nombre: 'Bulto', tipo: 'bulto' }] };
  const dets = { 'p-a': { presentaciones: { 101: { esquema }, 102: { esquema: { mayoristas: [] } } } } };
  const grupos = g.prgFilasPackBulto(FILAS.filter(f => f.plu), id => dets[id] || null, { todos: true });
  assert.deepStrictEqual(grupos.map(x => [x.plu, x.filas.length, x.productoId]), [['101', 2, 'p-a'], ['102', 0, 'p-a']]); // 201 sin costeo: no aparece
  assert.deepStrictEqual(grupos[0].filas.map(f => f.origen), ['manual', 'siga']); // sin campo = de SIGA (no se ofrece Quitar)
});

test('tipo sugerido de pack/bulto por nombre', () => {
  assert.strictEqual(g.prgTipoPackSugerido('Pack x6 pepas'), 'pack');
  assert.strictEqual(g.prgTipoPackSugerido('Packaging caja'), 'bulto');
  assert.strictEqual(g.prgTipoPackSugerido(null), 'bulto');
});

test('chequeo de asignación de pack/bulto', () => {
  const vinc = [{ plu: '5001', basePlu: '101', baseNombre: 'Pepas' }, { plu: '5002', basePlu: '300', baseNombre: 'Otro' }];
  assert.strictEqual(g.prgChequearAsignacion('101', '', vinc).ok, false);
  assert.strictEqual(g.prgChequearAsignacion('101', '101', vinc).ok, false); // el propio código
  assert.deepStrictEqual(g.prgChequearAsignacion('101', '5001', vinc), { ok: true, mueveDe: null }); // ya es de este código
  assert.deepStrictEqual(g.prgChequearAsignacion('101', '5002', vinc), { ok: true, mueveDe: { basePlu: '300', baseNombre: 'Otro' } });
  assert.deepStrictEqual(g.prgChequearAsignacion('101', '9999', vinc), { ok: true, mueveDe: null });
});

test('claves y productos de las filas', () => {
  assert.strictEqual(g.prgClaveFila(FILAS[2]), 'p-a|batata|');
  assert.strictEqual(g.prgClaveFila(FILAS[3]), 'p-m||201');
  assert.strictEqual(g.prgClaveItem('p-a', '101'), 'p-a|101');
  assert.deepStrictEqual(g.prgProductosDe(FILAS), ['p-a', 'p-m', 'p-s']);
});

test('estado de carga del costeo: vacío, cargando, listo, parcial con errores y todos con error', () => {
  const ok = { definicion: {} }, mal = { error: 'SIGA caído' };
  assert.deepStrictEqual(g.prgEstadoCarga([], {}), { estado: 'vacio', total: 0, cargados: 0, errores: [] });
  assert.strictEqual(g.prgEstadoCarga(['a', 'b'], { a: ok }).estado, 'cargando'); // b sin pedir todavía
  assert.strictEqual(g.prgEstadoCarga(['a', 'b'], { a: ok, b: { cargando: true } }).estado, 'cargando');
  assert.deepStrictEqual(g.prgEstadoCarga(['a', 'b'], { a: ok, b: ok }), { estado: 'listo', total: 2, cargados: 2, errores: [] });
  const parcial = g.prgEstadoCarga(['a', 'b'], { a: ok, b: mal });
  assert.deepStrictEqual([parcial.estado, parcial.cargados, parcial.errores], ['parcial', 1, [{ id: 'b', error: 'SIGA caído' }]]); // ya no queda "calculando"
  const todos = g.prgEstadoCarga(['a', 'b'], { a: mal, b: mal });
  assert.deepStrictEqual([todos.estado, todos.cargados, todos.errores.length], ['parcial', 0, 2]);
  assert.strictEqual(g.prgEstadoCarga(['a'], null).estado, 'cargando');
});

test('texto de códigos: cuenta códigos, no filas', () => {
  assert.strictEqual(g.prgTextoCodigos(1), '1 código');
  assert.strictEqual(g.prgTextoCodigos(0), '0 códigos');
  assert.strictEqual(g.prgTextoCodigos(2), '2 códigos');
});
