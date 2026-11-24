'use strict';
// Lógica pura de las pestañas Variedades / Insumos y MO y del punto ● del árbol (Producción › Recetas, etapa 1).
const test = require('node:test');
const assert = require('node:assert');
const rec = require('../public/js/precios_prod_recetas.js');
const vt = require('../public/js/precios_prod_variedades_tabla.js');
const pi = require('../public/js/precios_prod_insumos_puro.js');
const env = require('../public/js/precios_prod_envasado.js');
globalThis.motivosFalta = rec.motivosFalta;
globalThis.codigosDeDetalle = rec.codigosDeDetalle;

test('motivosFalta: sin códigos, sin SIGA, sin insumos, costo incompleto y receta incompleta', () => {
  assert.deepStrictEqual(rec.motivosFalta([], false), ['Sin códigos']);
  assert.deepStrictEqual(rec.motivosFalta([{ plu: '1', sinSiga: false, faltantes: 0, sinInsumos: false }]), []);
  const m = rec.motivosFalta([{ sinSiga: true, faltantes: 0, sinInsumos: false }, { sinSiga: false, faltantes: 2, sinInsumos: true }, { sinSiga: true, faltantes: 1, sinInsumos: true }], true);
  assert.deepStrictEqual(m, ['2 códigos sin SIGA', '2 códigos sin insumos', '2 códigos con costo incompleto', 'Receta incompleta']);
});

test('codigosDeDetalle + estructuraProducto: el punto sale de los códigos de cada variedad', () => {
  const det = {
    definicion: { recetas: { b: { nombre: 'Base' }, v1: { nombre: 'A', varianteDe: 'b' }, v2: { nombre: 'B', varianteDe: 'b' }, v3: { nombre: 'C', varianteDe: 'b' } },
      presentaciones: { 11: { recetaId: 'v1', insumos: [{ plu: '5', cantidad: 1 }] }, 'n-x1': { recetaId: 'v2' }, 13: { recetaId: 'v3', insumos: [] } } },
    presentaciones: { 11: { faltantes: [] }, 13: { faltantes: ['5'] } }, recetas: {},
  };
  const v = Object.fromEntries(rec.estructuraProducto(det).variantes.map(x => [x.id, x]));
  assert.deepStrictEqual(v.v1.motivos, []);
  assert.strictEqual(v.v1.falta, false);
  assert.deepStrictEqual(v.v2.motivos, ['1 código sin SIGA']);
  assert.deepStrictEqual(v.v3.motivos, ['1 código sin insumos', '1 código con costo incompleto']);
  assert.strictEqual(rec.codigosDeDetalle(det).length, 3);
});

test('subsDe / subValida: base y variedad tienen pestañas distintas', () => {
  assert.deepStrictEqual(rec.subsDe(false), ['receta', 'variedades', 'insumos']);
  assert.deepStrictEqual(rec.subsDe(true), ['receta', 'codigos', 'insumos']);
  assert.strictEqual(rec.subValida('codigos', false), 'receta');
  assert.strictEqual(rec.subValida('variedades', true), 'receta');
  assert.strictEqual(rec.subValida('insumos', true), 'insumos');
});

test('preMotivosVariedad: sin códigos siempre; con detalle abierto suma lo que falta', () => {
  assert.deepStrictEqual(env.preMotivosVariedad({ plus: 0 }), ['Sin códigos']);
  assert.deepStrictEqual(env.preMotivosVariedad({ plus: 2 }), []);
  const det = { definicion: { presentaciones: { 'n-1': {} } }, presentaciones: {} };
  assert.deepStrictEqual(env.preMotivosVariedad({ plus: 1 }, det), ['1 código sin SIGA']);
});

test('textoQueCambia: extras, quita, sobrescribe, rinde y merma; vacío = igual a la base; recorta a 4', () => {
  const nom = p => ({ 10: 'miel', 20: 'azúcar', 30: 'harina' }[p] || p);
  const t = vt.textoQueCambia({ extras: [{ plu: 10, cantidad: 8, unidad: 'kg' }], quita: ['20'], sobrescribe: { 30: 3 } }, nom, () => 'kg');
  assert.strictEqual(t.corto, '+ miel 8 kg · − azúcar · ~ harina 3 kg');
  assert.strictEqual(vt.textoQueCambia({}).corto, 'Igual a la base');
  assert.strictEqual(vt.textoQueCambia({ extras: [{ plu: 1, cantidad: 1.5, unidad: 'u' }], rendimientoKg: 12, mermaPct: 2 }).corto, '+ 1 1,5 u · rinde 12 kg · merma 2 %');
  const largo = vt.textoQueCambia({ quita: ['1', '2', '3', '4', '5', '6'] });
  assert.match(largo.corto, /· \+2 más$/);
  assert.strictEqual(largo.completo.split(' · ').length, 6);
});

const BASE_CAT = [{ plu: '6334', nombre: 'ENVASE', cantidad: 1, rol: 'envase' }, { plu: '6335', nombre: 'TAPA', cantidad: 1, rol: 'tapa' }];
const datosVar = (delta, extra = {}) => ({ id: 'p', tipo: 'receta', recetaId: 'miel', actualizado: 'S1', base: { origen: 'producto', actualizado: 'S1', catalogo: BASE_CAT, minutosDefault: 3 }, delta,
  efectivo: { catalogo: [{ plu: '6336', nombre: 'ETIQ', cantidad: 1, rol: 'etiqueta', origen: 'propio' }], minutos: 3, minutosOrigen: 'heredado' }, ...extra });

test('piDeltaDeEstado: sin cambios = null; sobrescribe igual a la base no es delta', () => {
  const ed = pi.piEdVariedad(datosVar(null));
  assert.strictEqual(pi.piDeltaDeEstado(ed, BASE_CAT), null);
  ed.sob = { 6334: { cant: '1', rol: 'envase' } };
  assert.strictEqual(pi.piDeltaDeEstado(ed, BASE_CAT), null);
});

test('piDeltaDeEstado: extras, quita, sobrescribe parcial y minutos propios', () => {
  const ed = pi.piEdVariedad(datosVar(null));
  ed.extras = [{ plu: '6336', nombre: null, cant: '2,5', rol: 'etiqueta' }, { plu: '9', nombre: null, cant: '1', rol: '' }];
  ed.quita = ['6335', '9999'];
  ed.sob = { 6334: { cant: '2', rol: 'envase' }, 6335: { cant: '5', rol: '' } };
  ed.minutos = '4';
  assert.deepStrictEqual(pi.piDeltaDeEstado(ed, BASE_CAT), {
    extras: [{ plu: '6336', cantidad: 2.5, rol: 'etiqueta' }, { plu: '9', cantidad: 1 }], quita: ['6335'], sobrescribe: { 6334: { cantidad: 2 } }, minutosDefault: 4 });
});

test('piEdVariedad y piFilasVariedad: arma el estado desde el delta y marca el origen de cada fila', () => {
  const ed = pi.piEdVariedad(datosVar({ extras: [{ plu: '6336', cantidad: 1, rol: 'etiqueta' }], quita: ['6335'], sobrescribe: { 6334: { cantidad: 2 } }, minutosDefault: 4 }));
  assert.strictEqual(ed.extras[0].nombre, 'ETIQ');
  assert.strictEqual(ed.minutos, '4');
  const filas = pi.piFilasVariedad(ed, BASE_CAT);
  assert.deepStrictEqual(filas.map(f => [f.plu, f.origen, f.cant]), [['6334', 'sobrescrito', '2'], ['6335', 'quitado', '1'], ['6336', 'propio', '1']]);
  assert.strictEqual(filas[0].rol, 'envase');
});

test('piBodyVariedad: manda recetaId solo si hay y el sello del producto', () => {
  const ed = pi.piEdVariedad(datosVar(null));
  assert.deepStrictEqual(pi.piBodyVariedad(ed, BASE_CAT, 'miel'), { recetaId: 'miel', actualizado: 'S1', delta: null });
  assert.deepStrictEqual(pi.piBodyVariedad(ed, BASE_CAT, null), { actualizado: 'S1', delta: null });
});

test('piBodyBase: catálogo con cantidades numéricas, rol solo si hay, minutos null si vacío', () => {
  const ed = pi.piEdBase({ base: { actualizado: 'B1', catalogo: BASE_CAT, minutosDefault: null } });
  ed.catalogo.push({ plu: '7', nombre: null, cant: '0,5', rol: '' });
  assert.deepStrictEqual(pi.piBodyBase(ed), { actualizado: 'B1', catalogo: [{ plu: '6334', cantidad: 1, rol: 'envase' }, { plu: '6335', cantidad: 1, rol: 'tapa' }, { plu: '7', cantidad: 0.5 }], minutosDefault: null });
  ed.minutos = '2,5';
  assert.strictEqual(pi.piBodyBase(ed).minutosDefault, 2.5);
});

test('piBodyBasePropuesta y piBodyVariedadPropuesta: usan el sello recibido', () => {
  const b = pi.piBodyBasePropuesta({ catalogo: [{ plu: 6334, cantidad: 1, rol: 'envase' }, { plu: 5, cantidad: 2 }], minutosDefault: 2 }, 'S9');
  assert.deepStrictEqual(b, { actualizado: 'S9', catalogo: [{ plu: '6334', cantidad: 1, rol: 'envase' }, { plu: '5', cantidad: 2 }], minutosDefault: 2 });
  assert.deepStrictEqual(pi.piBodyVariedadPropuesta({ id: 'p', recetaId: null, delta: { extras: [] } }, 'S2'), { actualizado: 'S2', delta: { extras: [] } });
});

test('piErrorBase / piErrorVariedad: cantidad, repetidos y minutos', () => {
  const base = cat => ({ catalogo: cat, minutos: '' });
  assert.match(pi.piErrorBase(base([{ plu: '1', nombre: 'X', cant: '', rol: '' }])), /cantidad de X/);
  assert.match(pi.piErrorBase(base([{ plu: '1', cant: '1', rol: '' }, { plu: '1', cant: '2', rol: '' }])), /repetido/);
  assert.strictEqual(pi.piErrorBase(base([{ plu: '1', cant: '1', rol: '' }])), '');
  assert.match(pi.piErrorBase({ catalogo: [], minutos: '-1' }), /minutos/);
  assert.match(pi.piErrorVariedad({ extras: [], sob: { 6334: { cant: '0', rol: '' } }, minutos: '' }), /sobrescrita de 6334/);
  assert.strictEqual(pi.piErrorVariedad({ extras: [], sob: {}, minutos: '' }), '');
});

test('piInterpretarError: sello, huérfanos, SIGA caído, sin red y error de entrada', () => {
  assert.strictEqual(pi.piInterpretarError({ status: 0, datos: { error: 'x' } }).tipo, 'red');
  assert.strictEqual(pi.piInterpretarError({ status: 503, datos: { error: 'No se pudo verificar en SIGA, reintentá' } }).tipo, 'siga');
  const s = pi.piInterpretarError({ status: 409, datos: { error: 'otro usuario', actualizado: 'N' } });
  assert.deepStrictEqual([s.tipo, s.actualizado], ['sello', 'N']);
  const h = pi.piInterpretarError({ status: 409, datos: { error: 'quita', huerfanos: [{ id: 'p', nombre: 'Miel', claves: ['6334', '6335'] }] } });
  assert.strictEqual(h.tipo, 'huerfanos');
  assert.strictEqual(pi.piTextoHuerfanos(h.huerfanos), '• Miel: 6334, 6335');
  assert.strictEqual(pi.piInterpretarError({ status: 200, datos: { error: 'catalogo[0].cantidad: ...' } }).tipo, 'error');
});

test('piArmarCtx: base y variedad Con receta, variedad y familia de Envasado', () => {
  assert.deepStrictEqual(pi.piArmarCtx({ clase: 'receta', id: 'p', tab: 'b', baseTab: 'b' }), { clase: 'receta', modo: 'base', productoId: 'p', recetaId: null, key: 'ins:b' });
  assert.deepStrictEqual(pi.piArmarCtx({ clase: 'receta', id: 'p', tab: 'miel', baseTab: 'b' }), { clase: 'receta', modo: 'variedad', productoId: 'p', recetaId: 'miel', key: 'ins:miel' });
  assert.strictEqual(pi.piArmarCtx({ clase: 'envasado', id: 'v1', tab: 'env' }).key, 'ins:env');
  assert.deepStrictEqual(pi.piArmarCtx({ clase: 'envasado', id: null, famProductoId: 'v1' }), { clase: 'envasado', modo: 'base', productoId: 'v1', recetaId: null, key: 'ins:fam' });
  assert.strictEqual(pi.piArmarCtx({ clase: 'envasado', id: null, famProductoId: null }), null);
  assert.strictEqual(pi.piUrlInsumos({ recetaId: 'a b' }), '/insumos?recetaId=a%20b');
  assert.strictEqual(pi.piUrlInsumos({ recetaId: null }), '/insumos');
});

test('piPlanPropuesta: vista previa legible de base y delta por variedad', () => {
  const prop = { base: { catalogo: [{ plu: '6334', cantidad: 1, rol: 'envase' }], minutosDefault: 2 }, variedades: [
    { id: 'p', recetaId: 'clasica', nombre: 'Clásica', delta: null },
    { id: 'p', recetaId: 'miel', nombre: 'Miel', delta: { extras: [{ plu: '6335', cantidad: 1 }], quita: [], sobrescribe: { 6334: { cantidad: 2 } }, minutosDefault: 4 } }] };
  const plan = pi.piPlanPropuesta(prop, p => 'N' + p);
  assert.deepStrictEqual(plan.base, ['1 × N6334 (envase)', 'Minutos por unidad: 2']);
  assert.deepStrictEqual(plan.variedades[0], { nombre: 'Clásica', conDelta: false, lineas: ['Igual a la base'] });
  assert.deepStrictEqual(plan.variedades[1].lineas, ['+ 1 × N6335', '~ N6334: cantidad 2', 'Minutos propios: 4']);
  assert.strictEqual(pi.piPropuestaVacia({ base: { catalogo: [], minutosDefault: null }, variedades: [{ delta: null }] }), true);
  assert.strictEqual(pi.piPropuestaVacia(prop), false);
});
