'use strict';
// Puras de la grilla de Códigos de Envasado (precios_prod_codigos_env.js). Scripts de browser: sin `document` sólo exportan.
const test = require('node:test');
const assert = require('node:assert');
globalThis.prrTxt = n => (n == null ? '' : String(n).replace('.', ','));
globalThis.prrNum = v => { const t = String(v ?? '').trim().replace(',', '.'); return t === '' ? null : Number(t); };
const env = require('../public/js/precios_prod_codigos_env.js');
const { prcNuevaFila } = require('../public/js/precios_prod_codigos_grilla.js');

const it = (plu, nombre = null, cantidad = '1') => ({ plu, nombre, cantidad });
const fila = (extra = {}) => prcNuevaFila({ plu: '9001', kg: '0,5', granel: { plu: '7067', nombre: 'MIEL' }, ...extra });

test('fila de la API: granel, envase, tapa, extras y minutos pasan a celdas (cantidad en texto)', () => {
  const f = env.prcEnvFilaDeCodigo({ plu: '9001', kgPorUnidad: 0.5, granelPlu: '7067', granelNombre: 'MIEL', envase: { plu: 6334, nombre: 'FRASCO', cantidad: 1 },
    tapa: null, extras: [{ plu: '6340', nombre: 'ETIQUETA', cantidad: 0.5 }], minutosPorUnidad: 1.5, validado: true }, 'Miel 500', 1200);
  assert.deepStrictEqual([f.kg, f.granel, f.envase, f.tapa, f.min, f.costo, f.validado], ['0,5', { plu: '7067', nombre: 'MIEL' }, { plu: '6334', nombre: 'FRASCO', cantidad: '1' }, null, '1,5', 1200, true]);
  assert.deepStrictEqual(f.extras, [{ plu: '6340', nombre: 'ETIQUETA', cantidad: '0,5' }]);
  assert.deepStrictEqual(env.prcEnvFilaDeCodigo({ plu: 'n-1', sinSiga: true, kgPorUnidad: 1 }).estado, { t: 'sin', m: 'Sin SIGA' });
});

test('lote: arma el body del PUT con envase, tapa, extras y minutos; sin minutos o en 0 los omite', () => {
  const f = fila({ envase: it('6334'), tapa: it('6335', null, '2'), extras: [it('6340', null, '0,5')], min: '1,5' });
  const { codigos, indices, errores } = env.prcEnvArmarLote([f, fila({ plu: '9002', min: '0' }), prcNuevaFila({ plu: 'n-1', sinSiga: true })]);
  assert.deepStrictEqual(errores, []);
  assert.deepStrictEqual(indices, [0, 1]);
  assert.deepStrictEqual(codigos[0], { plu: '9001', kgPorUnidad: 0.5, granelPlu: '7067', envase: { plu: '6334', cantidad: 1 }, tapa: { plu: '6335', cantidad: 2 },
    extras: [{ plu: '6340', cantidad: 0.5 }], minutosPorUnidad: 1.5 });
  assert.deepStrictEqual(codigos[1], { plu: '9002', kgPorUnidad: 0.5, granelPlu: '7067' });
});

test('lote: errores de cliente por columna (código, kg, granel obligatorio, repetidos, cantidad, minutos)', () => {
  const mal = env.prcEnvArmarLote([
    fila({ plu: '', kg: '0', granel: null }),
    fila({ plu: '9001', granel: { plu: '6334', nombre: null }, envase: it('6334'), tapa: it('6335'), extras: [it('6335'), it('6340', null, '0')], min: '-1' }),
    fila({ plu: '9001' }),
    fila({ plu: '9003', granel: { plu: '9003', nombre: null } }),
  ]);
  const por = i => mal.errores.filter(e => e.i === i).map(e => e.campo).sort();
  assert.deepStrictEqual(por(0), ['granel', 'kg', 'plu']);
  assert.deepStrictEqual(por(1), ['extras', 'granel', 'min']);
  assert.deepStrictEqual(por(2), ['plu']);
  assert.deepStrictEqual(por(3), ['granel']);
  assert.match(mal.errores.find(e => e.i === 2).error, /Repetido en la grilla \(fila 2\)/);
});

test('elegir en un buscador: rechaza PLU repetidos en la fila y limpia lo propuesto de esa celda', () => {
  const f = fila({ envase: it('6334'), extras: [it('6340')], prop: { granel: true, envase: true } });
  assert.match(env.prcEnvConItem(f, 'tapa', { plu: '6334' }).error, /ya está en esta fila/);
  assert.match(env.prcEnvConItem(f, 'extras', { plu: '7067' }).error, /ya está/);
  assert.match(env.prcEnvConItem(f, 'granel', { plu: '6340' }).error, /ya está/);
  assert.match(env.prcEnvConItem(f, 'granel', { plu: '9001' }).error, /mismo código de venta/);
  assert.match(env.prcEnvConItem(f, 'tapa', { plu: 'abc' }).error, /numérico/);
  const ok = env.prcEnvConItem(f, 'granel', { plu: '7068', nombre: 'OTRA' });
  assert.deepStrictEqual(ok.campos, { granel: { plu: '7068', nombre: 'OTRA' }, prop: { granel: false, envase: true } });
  assert.deepStrictEqual(env.prcEnvConItem(f, 'extras', { plu: '6341', nombre: 'X' }).campos.extras.map(x => [x.plu, x.cantidad]), [['6340', '1'], ['6341', '1']]);
});

test('propuesta de SIGA: rellena sólo celdas vacías y las marca; no pisa lo cargado ni repite PLUs', () => {
  const p = { granelPlu: '7067', granelNombre: 'MIEL', kgPorUnidad: 0.5, envase: it('6334', 'FRASCO'), tapa: it('6335', 'TAPA'), extras: [it('6340', 'ETIQ'), it('7067', 'dup')] };
  const vacia = prcNuevaFila({ plu: '9001' });
  const r = env.prcEnvAplicarPropuesta(vacia, p);
  assert.deepStrictEqual([r.kg, r.granel.plu, r.envase.plu, r.tapa.plu, r.extras.map(x => x.plu)], ['0,5', '7067', '6334', '6335', ['6340']]);
  assert.deepStrictEqual(r.prop, { kg: true, granel: true, envase: true, tapa: true, extras: ['6340'] });
  assert.strictEqual(env.prcEnvAplicarPropuesta(fila({ kg: '2', envase: it('6335'), extras: [it('1')] }), p), null, 'todo lo demás ya está cargado y la tapa repetiría el envase');
  const soloTapa = env.prcEnvAplicarPropuesta(fila({ kg: '2', envase: it('1'), extras: [it('2')] }), p);
  assert.deepStrictEqual(Object.keys(soloTapa).sort(), ['prop', 'tapa']);
  assert.strictEqual(soloTapa.tapa.plu, '6335');
  assert.strictEqual(env.prcEnvAplicarPropuesta(fila({ envase: it('6334'), tapa: it('6335'), extras: [it('1')] }), p), null);
  assert.strictEqual(env.prcEnvAplicarPropuesta(vacia, null), null);
});

test('pegado: Código y Peso; materia prima, envase y tapa opcionales; rechazos con línea y motivo', () => {
  const txt = ['9001\t0,5\t7067\t6334\t6335', '9002\t1', '', 'abc\t1', '9003\t0', '9004\t1\tx', '9005\t1\t\t6334'].join('\n');
  const { filas, rechazos } = env.prcEnvParsearPegado(txt);
  assert.deepStrictEqual(filas.map(f => f.plu), ['9001', '9002', '9005']);
  assert.deepStrictEqual(filas[0].granel, { plu: '7067', nombre: null });
  assert.deepStrictEqual(filas[0].tapa, { plu: '6335', nombre: null, cantidad: '1' });
  assert.strictEqual(filas[1].granel, undefined);
  assert.strictEqual(filas[2].granel, undefined);
  assert.strictEqual(filas[2].envase.plu, '6334');
  assert.deepStrictEqual(rechazos.map(r => r.linea), [4, 5, 6]);
  assert.match(rechazos[2].motivo, /materia prima/);
});

test('errores del server a columna: granelPlu, envase, tapa, extras[i], kgPorUnidad, resto = código', () => {
  const c = env.prcEnvCampoDeError;
  assert.deepStrictEqual(['granelPlu: no existe', 'envase.plu: x', 'tapa.plu: x', 'extras[1].plu: x', 'kgPorUnidad: x', 'plu: x', 'otra cosa'].map(c),
    ['granel', 'envase', 'tapa', 'extras', 'kg', 'plu', 'plu']);
});

test('nota de fallo de precarga: lleva el rid para el botón Reintentar y se reemplaza por fila', () => {
  const n = env.prcEnvNotaFallo('9001', 'SIGA caído', 'r1');
  assert.deepStrictEqual(n.rid, 'r1');
  assert.match(n.t, /9001: no se pudo traer la fórmula de SIGA \(SIGA caído\)/);
  assert.match(env.prcEnvNotaFallo('9001', null, 'r1').t, /sin respuesta/);
  const quedan = env.prcEnvSinNotaFallo(['texto', n, env.prcEnvNotaFallo('9002', 'x', 'r2')], 'r1');
  assert.strictEqual(quedan.length, 2);
  assert.strictEqual(quedan[1].rid, 'r2');
});

// ── Mover un extra a Envase / Tapa (arregla lo que dejó la migración) ──
test('mover extra: destinos sólo en celdas vacías y el extra tiene que estar en la fila', () => {
  const f = prcNuevaFila({ plu: '1', extras: [{ plu: '493', nombre: 'Envase Vidrio', cantidad: '1' }], tapa: { plu: '9', nombre: null, cantidad: '1' } });
  assert.deepStrictEqual(env.prcEnvDestinosExtra(f, '493'), ['envase']);
  assert.deepStrictEqual(env.prcEnvDestinosExtra(f, '777'), []);
  assert.deepStrictEqual(env.prcEnvDestinosExtra({ ...f, tapa: null }, '493'), ['envase', 'tapa']);
});
test('mover extra: conserva la cantidad, saca el extra y la propuesta, y no muta', () => {
  const f = prcNuevaFila({ plu: '1', extras: [{ plu: '3022737', nombre: 'Tapa Axial', cantidad: '2' }, { plu: '5', nombre: null, cantidad: '1' }], prop: { extras: ['3022737', '5'] } });
  const r = env.prcEnvMoverExtra(f, '3022737', 'tapa');
  assert.deepStrictEqual(r.campos.tapa, { plu: '3022737', nombre: 'Tapa Axial', cantidad: '2' });
  assert.deepStrictEqual(r.campos.extras.map(x => x.plu), ['5']);
  assert.deepStrictEqual(r.campos.prop.extras, ['5']);
  assert.strictEqual(f.extras.length, 2); assert.strictEqual(f.tapa, null);
});
test('mover extra: errores (celda ocupada, destino inválido, extra inexistente)', () => {
  const f = prcNuevaFila({ plu: '1', extras: [{ plu: '493', nombre: null, cantidad: '1' }], envase: { plu: '8', nombre: null, cantidad: '1' } });
  assert.match(env.prcEnvMoverExtra(f, '493', 'envase').error, /ya tiene un ítem/);
  assert.match(env.prcEnvMoverExtra(f, '493', 'granel').error, /Destino/);
  assert.match(env.prcEnvMoverExtra(f, '000', 'tapa').error, /ya no está/);
});

test('pegado de una sola columna: el peso es opcional (lo propone SIGA); si viene, tiene que ser mayor a 0', () => {
  const { filas, rechazos } = env.prcEnvParsearPegado('9001\n9002\t\n9003\t0,25\n9004\t0');
  assert.deepStrictEqual(filas.map(f => [f.plu, f.kg]), [['9001', ''], ['9002', ''], ['9003', '0,25']]);
  assert.deepStrictEqual(rechazos.map(r => r.linea), [4]);
});
