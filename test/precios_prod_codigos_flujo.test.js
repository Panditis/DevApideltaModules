'use strict';
// Reglas puras de las tarjetas de Códigos (precios_prod_codigos_flujo.js): copiar de la anterior, Enter, guardar → validar, foco.
const test = require('node:test');
const assert = require('node:assert');
globalThis.prrTxt = n => (n == null ? '' : String(n).replace('.', ','));
globalThis.prrNum = v => { const t = String(v ?? '').trim().replace(',', '.'); return t === '' ? null : Number(t); };
const fl = require('../public/js/precios_prod_codigos_flujo.js');
const { prcNuevaFila } = require('../public/js/precios_prod_codigos_grilla.js');

const it = (plu, nombre = null, cantidad = '1') => ({ plu, nombre, cantidad });
const fila = (extra = {}) => prcNuevaFila({ plu: '9001', kg: '0,5', ...extra });
const modelo = () => fila({ plu: '9000', granel: { plu: '7067', nombre: 'MIEL' }, envase: it('6334', 'FRASCO', '2'), tapa: it('6335', 'TAPA'), extras: [it('6340', 'ETIQ', '0,5'), it('6341', 'SELLO')] });

test('anterior: la tarjeta inmediata, saltando las "Sin SIGA"; la primera no tiene', () => {
  const a = fila({ plu: '1' }), s = fila({ plu: 'n-1', sinSiga: true }), b = fila({ plu: '2' });
  assert.strictEqual(fl.prcfAnterior([a, s, b], b), a);
  assert.strictEqual(fl.prcfAnterior([a, s, b], a), null);
  assert.strictEqual(fl.prcfAnterior([s, b], b), null);
});

test('copiar un espacio simple: trae el ítem con su cantidad y saca la marca de propuesto', () => {
  const f = fila({ prop: { envase: true, tapa: true } });
  const r = fl.prcfCopiar(f, modelo(), 'envase');
  assert.deepStrictEqual(r.campos, { envase: { plu: '6334', nombre: 'FRASCO', cantidad: '2' }, prop: { envase: false, tapa: true } });
  assert.deepStrictEqual(fl.prcfCopiar(f, modelo(), 'granel').campos.granel, { plu: '7067', nombre: 'MIEL' }); // la materia prima no lleva cantidad
  assert.deepStrictEqual(f.prop, { envase: true, tapa: true }, 'no muta');
});

test('copiar un espacio simple: error si ya tiene ítem, si el modelo no lo tiene o si el PLU choca con la tarjeta', () => {
  assert.match(fl.prcfCopiar(fila({ envase: it('1') }), modelo(), 'envase').error, /Ya tiene el envase/);
  assert.match(fl.prcfCopiar(fila(), fila({ plu: '9000' }), 'tapa').error, /no tiene la tapa/);
  assert.match(fl.prcfCopiar(fila({ extras: [it('6335')] }), modelo(), 'tapa').error, /ya está en esta fila/);
  assert.match(fl.prcfCopiar(fila({ plu: '7067' }), modelo(), 'granel').error, /mismo código de venta/);
  assert.match(fl.prcfCopiar(fila(), null, 'granel').error, /anterior/);
  assert.match(fl.prcfCopiar(fila(), modelo(), 'min').error, /inválido/);
});

test('copiar extras: suma los que faltan (con cantidad) y avisa si no hay nada nuevo', () => {
  const f = fila({ extras: [it('6340', 'ETIQ', '3')] });
  const r = fl.prcfCopiar(f, modelo(), 'extras');
  assert.deepStrictEqual(r.campos.extras, [it('6340', 'ETIQ', '3'), { plu: '6341', nombre: 'SELLO', cantidad: '1' }]);
  assert.match(fl.prcfCopiar(fila({ extras: [it('6340'), it('6341')] }), modelo(), 'extras').error, /ya están en esta/);
  assert.match(fl.prcfCopiar(fila(), fila({ plu: '9000' }), 'extras').error, /no tiene extras/);
  // un extra del modelo que ya es envase de la tarjeta no se duplica
  assert.deepStrictEqual(fl.prcfCopiar(fila({ envase: it('6341') }), modelo(), 'extras').campos.extras.map(x => x.plu), ['6340']);
});

test('copiables: sólo los espacios que muestran el botón ↑', () => {
  assert.deepStrictEqual(fl.prcfCopiables(fila(), modelo()), ['granel', 'envase', 'tapa', 'extras']);
  assert.deepStrictEqual(fl.prcfCopiables(fila({ granel: { plu: '1', nombre: null }, envase: it('2') }), modelo()), ['tapa', 'extras']);
  assert.deepStrictEqual(fl.prcfCopiables(fila(), null), []);
});

test('Enter: campo siguiente disponible, y en el último a la primera de la siguiente tarjeta (nunca crea)', () => {
  const orden = fl.PRCF_ORDEN_ENV, todos = ['plu', 'kg', 'granel', 'envase', 'tapa', 'extras', 'min'];
  assert.deepStrictEqual(fl.prcfDestinoEnter({ orden, disponibles: todos, actual: 'plu', haySiguiente: true }), { tarjeta: 'misma', campo: 'kg' });
  // materia prima y envase ya elegidos (sin buscador): de kg salta a la tapa
  assert.deepStrictEqual(fl.prcfDestinoEnter({ orden, disponibles: ['plu', 'kg', 'tapa', 'extras', 'min'], actual: 'kg', haySiguiente: true }), { tarjeta: 'misma', campo: 'tapa' });
  assert.deepStrictEqual(fl.prcfDestinoEnter({ orden, disponibles: todos, actual: 'min', haySiguiente: true }), { tarjeta: 'siguiente', campo: 'plu' });
  assert.strictEqual(fl.prcfDestinoEnter({ orden, disponibles: todos, actual: 'min', haySiguiente: false }), null);
  assert.strictEqual(fl.prcfDestinoEnter({ orden, disponibles: todos, actual: 'xx', haySiguiente: true }), null);
  // Con receta: kg → primera tilde → siguiente tarjeta; sin tildes, de kg a la siguiente
  assert.deepStrictEqual(fl.prcfDestinoEnter({ orden: fl.PRCF_ORDEN_REC, disponibles: ['plu', 'kg', 'ins'], actual: 'kg', haySiguiente: true }), { tarjeta: 'misma', campo: 'ins' });
  assert.deepStrictEqual(fl.prcfDestinoEnter({ orden: fl.PRCF_ORDEN_REC, disponibles: ['plu', 'kg'], actual: 'kg', haySiguiente: true }), { tarjeta: 'siguiente', campo: 'plu' });
  assert.strictEqual(fl.prcfClaveCampo('t:7001'), 'ins');
  assert.strictEqual(fl.prcfClaveCampo('kg'), 'kg');
});

test('orden de Tab declarado: código, kg, materia prima, envase, tapa, extras (y MO al final)', () => {
  assert.deepStrictEqual(fl.PRCF_ORDEN_ENV, ['plu', 'kg', 'granel', 'envase', 'tapa', 'extras', 'min']);
});

test('nivel de la tarjeta: error > aviso > nada', () => {
  assert.strictEqual(fl.prcfNivelTarjeta(fila({ err: { kg: 'mal' } }), 'ok'), 'err');
  assert.strictEqual(fl.prcfNivelTarjeta(fila({ estado: { t: 'err', m: 'x' } }), 'ok'), 'err');
  assert.strictEqual(fl.prcfNivelTarjeta(fila({ estado: { t: 'caido', m: 'x' } }), 'ok'), 'aviso');
  assert.strictEqual(fl.prcfNivelTarjeta(fila(), 'faltantes'), 'aviso');
  assert.strictEqual(fl.prcfNivelTarjeta(fila(), 'cambio'), 'aviso');
  assert.strictEqual(fl.prcfNivelTarjeta(fila({ editada: true }), 'faltantes'), '', 'editada: el costo viejo no aplica');
  assert.strictEqual(fl.prcfNivelTarjeta(fila(), 'ok'), '');
  assert.strictEqual(fl.prcfNivelTarjeta(fila({ sinSiga: true }), 'faltantes'), '');
});

test('guardar y validar: si no guarda, no valida nada', async () => {
  let valido = 0;
  const r = await fl.prcfGuardarYValidar({ guardar: async () => false, cuantos: () => 3, validar: async () => { valido++; return { tipo: 'ok' }; } });
  assert.deepStrictEqual(r, { estado: 'no-guardo' });
  assert.strictEqual(valido, 0);
  assert.strictEqual(fl.prcfMensaje(r), '');
});

test('guardar y validar: guarda, valida y devuelve lo omitido', async () => {
  const r = await fl.prcfGuardarYValidar({ guardar: async () => true, cuantos: () => 2, validar: async () => ({ tipo: 'ok', omitidos: [{ tipo: 'presentacion', id: '5', faltantes: ['6334'] }] }) });
  assert.strictEqual(r.estado, 'listo');
  assert.strictEqual(r.n, 2);
  assert.strictEqual(r.omitidos.length, 1);
  assert.strictEqual(fl.prcfMensaje(r), 'Códigos guardados y 2 validados');
  assert.strictEqual(fl.prcfMensaje({ estado: 'listo', n: 1 }), 'Códigos guardados y 1 validado');
});

test('guardar y validar: guardó pero no hay nada validable → no pide la validación', async () => {
  let valido = 0;
  const r = await fl.prcfGuardarYValidar({ guardar: async () => true, cuantos: () => 0, validar: async () => { valido++; return { tipo: 'ok' }; } });
  assert.deepStrictEqual(r, { estado: 'guardo', n: 0 });
  assert.strictEqual(valido, 0);
});

test('guardar y validar: se guardó pero la validación falla → mensaje claro de reintento', async () => {
  const r = await fl.prcfGuardarYValidar({ guardar: async () => true, cuantos: () => 1, validar: async () => ({ tipo: 'siga', msg: 'SIGA no responde' }) });
  assert.strictEqual(r.estado, 'guardo-sin-validar');
  assert.match(fl.prcfMensaje(r), /^Se guardó, pero no se pudo validar: reintentá/);
  assert.match(fl.prcfMensaje(r), /SIGA no responde/);
});

test('selector de foco: devuelve el mismo campo tras repintar (código, buscador, cantidad de un extra)', () => {
  assert.strictEqual(fl.prcfSelectorFoco({ c: 'kg', rid: 'f3' }), '.prct[data-rid="f3"] [data-c="kg"]');
  assert.strictEqual(fl.prcfSelectorFoco({ busca: 'envase', rid: 'f3' }), '.prct[data-rid="f3"] [data-busca="envase"]');
  assert.strictEqual(fl.prcfSelectorFoco({ q: '6340', slot: 'extras', rid: 'f3' }), '.prct[data-rid="f3"] [data-q="6340"][data-slot="extras"]');
  assert.strictEqual(fl.prcfSelectorFoco({ a: 'quitar' }), null);
  assert.strictEqual(fl.prcfSelectorFoco(undefined), null);
});
