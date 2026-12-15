'use strict';
// Control de repartos por facturación: lib/reparto.js (puro) y lib/reparto_recsuc.js (archivos).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const rep = require('../lib/reparto');
const { generarRecSuc, csvDiferencias } = require('../lib/reparto_recsuc');

const FACT = { comprobante: 'X-0001-00000010', fecha: '2026-12-09 08:00:00.000',
  lineas: [{ plu: 200, nombre: 'B', cant: 1 }, { plu: 100, nombre: 'Yerba', cant: 2 }, { plu: 300, nombre: 'Anulado', cant: 0 }] };
const vacio = () => ({ seq: 0, controles: [] });
const abrirUno = (store = vacio(), factura = FACT, suc = 'riv') => rep.abrir(store, { suc, idSucursal: 5, factura, usuario: 'ana', ts: 'T0' });

test('faltante por línea: recibido = lo controlado (escaneado o corregido, 0 si nada); solo abierto', () => {
  let c = abrirUno().control;
  c = rep.escanear(c, { plu: 100, cant: 1 }).control;
  const r = rep.faltante(c, 100);
  assert.deepStrictEqual([r.linea.recibido, r.linea.revisado, r.linea.origen], [1, true, 'faltante']);
  assert.strictEqual(rep.faltante(abrirUno().control, 100).linea.recibido, 0);
  assert.strictEqual(rep.faltante(rep.corregir(abrirUno().control, 100, 1.5).control, 100).linea.recibido, 1.5);
  assert.strictEqual(rep.resumen(r.control).difs, 1);
  assert.strictEqual(rep.faltante(c, 100, 0.5).linea.recibido, 1.5);   // con cant: facturado − cant
  assert.strictEqual(rep.faltante(c, 100, 5).linea.recibido, 0);       // piso 0
  const sobra = rep.corregir(abrirUno().control, 100, 3).control;     // facturado 2, corregido 3
  assert.throws(() => rep.faltante(sobra, 100, 0), e => e.status === 400);
  assert.throws(() => rep.faltante(sobra, 100), e => e.status === 400);
  const f = rep.faltante(c, 100, 0.5).control;                          // re-tildar no pisa el origen
  assert.deepStrictEqual(rep.tildar(f, 100).linea, f.lineas.find(l => l.plu === 100));
  assert.throws(() => rep.faltante(r.control, 999), e => e.status === 404);
  const todo = rep.faltante(r.control, 200).control;
  assert.throws(() => rep.faltante(rep.cerrar(todo), 100), e => e.status === 409);
});

test('abrir: renglones con cant > 0, recibido = facturado, orden PLU; 409 si ya existe; 400 sin productos; no muta', () => {
  const s0 = vacio();
  const { store, control } = abrirUno(s0);
  assert.deepStrictEqual(s0, vacio());
  assert.strictEqual(store.seq, 1);
  assert.deepStrictEqual([control.id, control.estado, control.comprobante, control.suc, control.idSucursal], [1, 'abierto', FACT.comprobante, 'riv', 5]);
  assert.deepStrictEqual(control.lineas.map(l => [l.plu, l.enviado, l.recibido, l.revisado]), [[100, 2, 2, false], [200, 1, 1, false]]);
  assert.throws(() => abrirUno(store), e => e.status === 409);
  assert.doesNotThrow(() => abrirUno(store, FACT, 'urq'));   // mismo comprobante, otra sucursal
  assert.throws(() => abrirUno(vacio(), { ...FACT, lineas: [{ plu: 1, cant: 0 }] }), e => e.status === 400);
});

test('tildar / corregir / escanear: avisos completo, sobra, noVenia; solo abierto', () => {
  let c = abrirUno().control;
  c = rep.tildar(c, 200).control;
  assert.deepStrictEqual(c.lineas[1], { ...c.lineas[1], revisado: true, origen: 'tilde', recibido: 1 });
  c = rep.corregir(c, 200, 0.5).control;
  assert.strictEqual(c.lineas[1].recibido, 0.5);
  let r = rep.escanear(c, { plu: 100, cant: 1 });
  assert.deepStrictEqual([r.linea.recibido, r.linea.revisado, r.aviso], [1, false, null]);
  r = rep.escanear(r.control, { plu: 100, cant: 1 });
  assert.deepStrictEqual([r.linea.recibido, r.linea.revisado, r.aviso], [2, true, 'completo']);
  r = rep.escanear(r.control, { plu: 100, cant: 0.5 });
  assert.strictEqual(r.aviso, 'sobra');
  r = rep.escanear(r.control, { plu: 555, nombre: 'Nuevo', cant: 0.25 });
  assert.deepStrictEqual([r.linea.enviado, r.linea.recibido, r.aviso, r.control.lineas.length], [0, 0.25, 'noVenia', 3]);
  assert.throws(() => rep.tildar(r.control, 999), e => e.status === 404);
  assert.deepStrictEqual(rep.resumen(r.control), { total: 3, revisadas: 3, difs: 3 });
  const cerrado = rep.cerrar(r.control, { usuario: 'ana', ts: 'T1' });
  assert.deepStrictEqual([cerrado.estado, cerrado.cerradoPor, cerrado.cerradoAt], ['cerrado', 'ana', 'T1']);
  assert.throws(() => rep.tildar(cerrado, 100), e => e.status === 409);
  assert.throws(() => rep.escanear(cerrado, { plu: 100, cant: 1 }), e => e.status === 409);
  assert.throws(() => rep.cerrar(cerrado), e => e.status === 409);
});

test('cerrar con pendientes → 400 {pendientes}', () => {
  const c = rep.tildar(abrirUno().control, 100).control;
  assert.throws(() => rep.cerrar(c), e => e.status === 400 && e.extra.pendientes === 1);
});

test('facturacionesPendientes: estados, excluye procesado, incluye control sin factura listada, orden fecha', () => {
  const f2 = { comprobante: 'X-0001-00000011', fecha: '2026-12-08 10:00:00.000', lineas: [{ plu: 1, cant: 1 }] };
  const f3 = { comprobante: 'X-0001-00000012', fecha: '2026-12-09 12:00:00.000', lineas: [{ plu: 1, cant: 1 }] };
  let { store } = abrirUno();                                                  // FACT abierto
  ({ store } = abrirUno(store, f3));                                           // f3 → procesado
  store = rep.conControl(store, { ...store.controles[1], estado: 'procesado' });
  const viejo = { comprobante: 'X-0001-00000001', fecha: '2026-12-01 00:00:00.000', lineas: [{ plu: 1, cant: 1 }] };
  ({ store } = abrirUno(store, viejo));                                        // ya no viene de Siga
  ({ store } = abrirUno(store, f2, 'urq'));                                    // otra sucursal
  const out = rep.facturacionesPendientes([FACT, f2, f3], store.controles, 'riv');
  assert.deepStrictEqual(out.map(f => [f.comprobante, f.estado]),
    [['X-0001-00000001', 'abierto'], ['X-0001-00000011', 'sin_controlar'], [FACT.comprobante, 'abierto']]);
  assert.deepStrictEqual([out[1].productos, out[1].controlId], [1, null]);
  assert.strictEqual(out[2].controlId, 1);
});

const FA = { comprobante: 'X-0001-00000020', fecha: '2026-12-10 08:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 2 }, { plu: 200, nombre: 'B', cant: 1 }] };
const FB = { comprobante: 'X-0001-00000021', fecha: '2026-12-09 08:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 3 }, { plu: 300, nombre: 'C', cant: 0 }] };
const abrirListaDe = (store, facturas, suc = 'riv', desde = null) => rep.abrirLista(store, { suc, idSucursal: 5, facturas, desde, usuario: 'ana', ts: 'T0' });

test('abrirLista: suma por PLU las facturas libres, fecha menor, LISTA-id; 409 si hay otra abierta; 400 sin libres; no muta', () => {
  const s0 = cerradoCon(vacio(), FACT);                             // FACT cerrado: queda aparte
  const copia = JSON.parse(JSON.stringify(s0));
  const { store, control } = abrirListaDe(s0, [FACT, FA, FB]);
  assert.deepStrictEqual(s0, copia);
  assert.deepStrictEqual([control.id, control.tipo, control.comprobante, control.fecha, control.estado], [2, 'lista', 'LISTA-2', FB.fecha, 'abierto']);
  assert.deepStrictEqual(control.comprobantes.map(({ comprobante, fecha }) => ({ comprobante, fecha })), [{ comprobante: FB.comprobante, fecha: FB.fecha }, { comprobante: FA.comprobante, fecha: FA.fecha }]);
  assert.deepStrictEqual(control.lineas.map(l => [l.plu, l.enviado, l.recibido, l.revisado, l.origen]), [[100, 5, 5, false, null], [200, 1, 1, false, null]]);
  assert.deepStrictEqual(store.controles.map(c => [c.id, c.estado]), [[1, 'cerrado'], [2, 'abierto']]);
  assert.throws(() => abrirListaDe(store, [FA]), e => e.status === 409);
  const cerrada = rep.conControl(store, { ...control, estado: 'cerrado' });
  assert.throws(() => abrirListaDe(cerrada, [FACT, FA, FB]), e => e.status === 400);   // todas tomadas
  assert.throws(() => abrirListaDe(vacio(), []), e => e.status === 400);
  assert.doesNotThrow(() => abrirListaDe(store, [FA], 'urq'));                         // otra sucursal
  assert.throws(() => abrirUno(store, FA), e => e.status === 409);                      // suelto: ya está en la lista
});

test('sumarALista: factura nueva se suma; regla por origen; PLU nuevo; sin cambios = mismo objeto', () => {
  const { store, control } = abrirListaDe(vacio(), [FA]);
  let c = rep.tildar(control, 100).control;                                             // tilde
  c = rep.escanear(c, { plu: 200, cant: 1 }).control;                                   // escaneo completo
  const FN = { comprobante: 'X-0001-00000030', fecha: 'F', lineas: [{ plu: 100, cant: 1 }, { plu: 200, cant: 1 }, { plu: 400, nombre: 'D', cant: 2 }] };
  const s = rep.conControl(store, c);
  const n = rep.sumarALista(c, [FA, FN], s.controles);
  assert.deepStrictEqual(n.comprobantes.map(x => x.comprobante), [FA.comprobante, FN.comprobante]);
  assert.deepStrictEqual(n.lineas.map(l => [l.plu, l.enviado, l.recibido, l.revisado, l.origen]),
    [[100, 3, 3, false, null], [200, 2, 1, false, 'escaneo'], [400, 2, 2, false, null]]);
  assert.strictEqual(rep.sumarALista(n, [FA, FN], rep.conControl(s, n).controles), n);  // nada nuevo
  // escaneo que ya alcanza lo nuevo sigue revisado; corregir/faltante vuelven a pendiente
  let c2 = rep.escanear(control, { plu: 100, cant: 5 }).control;
  c2 = rep.corregir(c2, 200, 0.5).control;
  const n2 = rep.sumarALista(c2, [FN], rep.conControl(store, c2).controles);
  assert.deepStrictEqual(n2.lineas.slice(0, 2).map(l => [l.enviado, l.recibido, l.revisado, l.origen]), [[3, 5, true, 'escaneo'], [2, 0.5, false, 'corregir']]);
  const c3 = rep.faltante(control, 200).control;
  assert.deepStrictEqual(rep.sumarALista(c3, [FN], rep.conControl(store, c3).controles).lineas[1].revisado, false);
  const cerrada = { ...control, estado: 'cerrado' };
  assert.strictEqual(rep.sumarALista(cerrada, [FN], store.controles), cerrada);         // solo abiertas
  assert.strictEqual(rep.sumarALista(abrirUno().control, [FN], []).lineas.length, 2);   // no lista: igual
});

test('abrirLista absorbe los abiertos por facturación con su progreso (fusión por PLU); cerrados aparte; refresco absorbe nuevos', () => {
  const FB2 = { comprobante: 'X-0001-00000040', fecha: '2026-12-08 08:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 1 }, { plu: 500, nombre: 'E', cant: 2 }] };
  const FC = { comprobante: 'X-0001-00000041', fecha: '2026-12-07 08:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 9 }] };
  let r = abrirUno(vacio(), FACT);                                                      // id 1: escaneo 1 de 2 en 100, faltante en 200
  let c = rep.escanear(r.control, { plu: 100, cant: 1 }).control;
  c = rep.faltante(c, 200).control;
  let store = rep.conControl(r.store, c);
  r = abrirUno(store, FB2);                                                             // id 2: tilde en 100
  store = rep.conControl(r.store, rep.tildar(r.control, 100).control);
  store = cerradoCon(store, FC);                                                        // id 3: cerrado, queda aparte
  const copia = JSON.parse(JSON.stringify(store));
  const { store: s, control } = abrirListaDe(store, [FACT, FB2, FC, FA]);
  assert.deepStrictEqual(store, copia);
  assert.deepStrictEqual(s.controles.map(x => [x.id, x.estado, x.tipo]), [[3, 'cerrado', undefined], [4, 'abierto', 'lista']]);
  assert.deepStrictEqual(control.comprobantes.map(x => x.comprobante), [FB2.comprobante, FACT.comprobante, FA.comprobante]);
  // 100: escaneo(2,esc1,rec1) + tilde(1,rec1) → 3/esc1/rec2 'corregir' sin revisar; + FA 2 → enviado 5, recibido fijo
  assert.deepStrictEqual(control.lineas.map(l => [l.plu, l.enviado, l.escaneado, l.recibido, l.revisado, l.origen]),
    [[100, 5, 1, 2, false, 'corregir'], [200, 2, 0, 0, false, 'faltante'], [500, 2, 0, 2, false, null]]);
  // Refresco: un control por facturación abierto después (con tilde) entra a la lista y sale del store.
  const FN = { comprobante: 'X-0001-00000050', fecha: '2026-12-11 00:00:00.000', lineas: [{ plu: 500, nombre: 'E', cant: 1 }, { plu: 600, nombre: 'F', cant: 1 }] };
  r = abrirUno(s, FN);
  const s2 = rep.conControl(r.store, rep.tildar(r.control, 600).control);
  const n = rep.sumarALista(control, [FACT, FB2, FC, FA, FN], s2.controles);
  assert.deepStrictEqual(n.comprobantes.map(x => x.comprobante).slice(-1), [FN.comprobante]);
  assert.deepStrictEqual(n.lineas.filter(l => l.plu >= 500).map(l => [l.plu, l.enviado, l.recibido, l.revisado, l.origen]),
    [[500, 3, 3, false, null], [600, 1, 1, true, 'tilde']]);
  const s3 = rep.conLista(s2, n);
  assert.deepStrictEqual(s3.controles.map(x => x.id), [3, 4]);
  assert.strictEqual(s3.controles[1], n);
  assert.strictEqual(rep.sumarALista(n, [FN], s3.controles), n);                       // nada más que absorber
});

test('separarLista: un control por comprobante, lo cargado repartido FIFO (más viejos primero); invariante de sumas', () => {
  const A = { comprobante: 'X-0001-00000060', fecha: '2026-12-01 08:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 2 }, { plu: 200, nombre: 'B', cant: 1 }] };
  const B = { comprobante: 'X-0001-00000061', fecha: '2026-12-02 08:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 3 }] };
  const { store, control } = abrirListaDe(vacio(), [B, A]);
  assert.deepStrictEqual(control.comprobantes[0], { comprobante: A.comprobante, fecha: A.fecha,
    lineas: [{ plu: 100, nombre: 'Yerba', cant: 2 }, { plu: 200, nombre: 'B', cant: 1 }] });
  const sep = c => rep.separarLista(rep.conControl(store, c), c.id, { usuario: 'ana', ts: 'T9' });
  const v = (r, plu) => r.controles.map(x => x.lineas.find(l => l.plu === plu)).map(l => l && [l.enviado, l.escaneado, l.recibido, l.revisado, l.origen]);
  const sumas = (cs, plu) => ['escaneado', 'recibido'].map(k => r3s(cs.flatMap(x => x.lineas).filter(l => l.plu === plu).map(l => l[k] || 0)));
  const r3s = xs => Math.round(xs.reduce((a, b) => a + b, 0) * 1000) / 1000;
  const casos = [
    ['faltante', rep.faltante(control, 100, 2).control, [[2, 0, 2, true, 'faltante'], [3, 0, 1, true, 'faltante']]],   // cae en el más nuevo
    ['sobrante', rep.corregir(control, 100, 7).control, [[2, 0, 2, true, 'corregir'], [3, 0, 5, true, 'corregir']]],   // al más nuevo
    ['escaneo parcial', rep.escanear(control, { plu: 100, cant: 3 }).control, [[2, 2, 2, true, 'escaneo'], [3, 1, 1, false, 'escaneo']]],
    ['sin tocar', control, [[2, 0, 2, false, null], [3, 0, 3, false, null]]],
  ];
  for (const [nombre, c, esperado] of casos) {
    const r = sep(c);
    assert.deepStrictEqual(v(r, 100), esperado, nombre);
    for (const plu of [100, 200]) assert.deepStrictEqual(sumas(r.controles, plu), sumas([c], plu), `${nombre} sumas ${plu}`);
  }
  const r = sep(rep.escanear(control, { plu: 999, nombre: 'X', cant: 1 }).control);                  // noVenia → al más nuevo
  assert.deepStrictEqual(r.controles.map(x => [x.id, x.comprobante, x.fecha, x.estado, x.creadoPor, x.creadoAt, x.suc, x.idSucursal, x.tipo]),
    [[2, A.comprobante, A.fecha, 'abierto', 'ana', 'T9', 'riv', 5, undefined], [3, B.comprobante, B.fecha, 'abierto', 'ana', 'T9', 'riv', 5, undefined]]);
  assert.deepStrictEqual(r.controles[1].lineas.map(l => [l.plu, l.enviado, l.recibido]), [[100, 3, 3], [999, 0, 1]]);
  assert.deepStrictEqual(r.controles[0].lineas.map(l => [l.plu, l.enviado, l.recibido]), [[100, 2, 2], [200, 1, 1]]);
  assert.deepStrictEqual([r.store.seq, r.store.controles.map(x => x.id)], [3, [2, 3]]);              // la lista sale del store
  assert.deepStrictEqual(rep.facturacionesPendientes([A, B], r.store.controles, 'riv').map(f => [f.comprobante, f.estado]),
    [[A.comprobante, 'abierto'], [B.comprobante, 'abierto']]);
  const vieja = { ...control, comprobantes: control.comprobantes.map(({ comprobante, fecha }) => ({ comprobante, fecha })) };
  assert.throws(() => sep(vieja), e => e.status === 409 && /no se puede separar/.test(e.message));
  assert.throws(() => sep({ ...control, estado: 'cerrado' }), e => e.status === 409);
  const suelto = abrirUno();
  assert.throws(() => rep.separarLista(suelto.store, suelto.control.id), e => e.status === 409);
});

test('corte (desde = último REC-SUC): abierto previo se oculta y no se absorbe; posterior sí; cerrado previo visible; lista vieja visible', () => {
  const DESDE = '2026-12-08 10:00:00';
  const VIEJO = { comprobante: 'X-0001-00000070', fecha: '2026-12-08 10:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 1 }] };   // = corte → oculto
  const CERR = { comprobante: 'X-0001-00000071', fecha: '2026-12-01 09:00:00.000', lineas: [{ plu: 100, nombre: 'Yerba', cant: 1 }] };
  let store = abrirUno(vacio(), VIEJO).store;                                         // id 1 abierto previo
  store = cerradoCon(store, CERR);                                                    // id 2 cerrado previo
  store = abrirUno(store, FACT).store;                                                // id 3 abierto posterior
  const pend = rep.facturacionesPendientes([FACT, FA], store.controles, 'riv', DESDE);
  assert.deepStrictEqual(pend.map(f => [f.comprobante, f.estado]), [[CERR.comprobante, 'cerrado'], [FACT.comprobante, 'abierto'], [FA.comprobante, 'sin_controlar']]);
  assert.strictEqual(rep.facturacionesPendientes([], store.controles, 'riv').length, 3);   // sin desde no se oculta nada
  const { store: s, control } = abrirListaDe(store, [FACT, FA], 'riv', DESDE);
  assert.deepStrictEqual(control.comprobantes.map(x => x.comprobante), [FACT.comprobante, FA.comprobante]);
  assert.deepStrictEqual(s.controles.map(c => [c.id, c.estado, c.tipo]), [[1, 'abierto', undefined], [2, 'cerrado', undefined], [4, 'abierto', 'lista']]);
  assert.strictEqual(rep.sumarALista(control, [FACT, FA], s.controles, DESDE), control);   // el viejo no se absorbe al refrescar
  assert.deepStrictEqual(rep.sumarALista(control, [], s.controles).comprobantes.length, 3);  // sin desde sí
  const vieja = { ...control, fecha: '2026-12-01 00:00:00.000' };                    // lista con fecha vieja: no se oculta
  assert.ok(rep.facturacionesPendientes([], rep.conControl(s, vieja).controles, 'riv', DESDE).some(f => f.tipo === 'lista'));
});

test('facturacionesPendientes: las facturas de una lista no se listan sueltas; la lista es una entrada', () => {
  const FN = { comprobante: 'X-0001-00000030', fecha: '2026-12-11 00:00:00.000', lineas: [{ plu: 1, cant: 1 }] };
  const { store } = abrirListaDe(vacio(), [FA, FB]);
  const out = rep.facturacionesPendientes([FA, FB, FN], store.controles, 'riv');
  assert.deepStrictEqual(out.map(f => [f.comprobante, f.estado, f.tipo]), [['LISTA-1', 'abierto', 'lista'], [FN.comprobante, 'sin_controlar', undefined]]);
  assert.deepStrictEqual(out[0].comprobantes.length, 2);
  assert.ok(!('tipo' in rep.facturacionesPendientes([FACT], abrirUno().store.controles, 'riv')[0]));
});

function cerradoCon(store, factura, cambios = c => c) {
  const r = abrirUno(store, factura);
  let c = cambios(r.control);
  for (const l of c.lineas) if (!l.revisado) c = rep.tildar(c, l.plu).control;
  c = rep.cerrar(c, { usuario: 'ana', ts: 'T1' });
  return rep.conControl(r.store, c);
}

test('Central: ajustar solo cerrado sin REC-SUC; total por producto; descargar → pendiente Siga → cerrado', () => {
  const f2 = { comprobante: 'X-0001-00000011', fecha: 'F2', lineas: [{ plu: 100, nombre: 'Yerba', cant: 3 }] };
  let store = cerradoCon(vacio(), FACT, c => rep.corregir(c, 100, 1.5).control);
  store = cerradoCon(store, f2);
  assert.throws(() => rep.ajustar(abrirUno(vacio()).control, 100, 1), e => e.status === 409);
  assert.throws(() => rep.ajustar(store.controles[0], 999, 1), e => e.status === 404);
  const cerr = rep.paraRecSuc(store.controles, 'riv');
  assert.deepStrictEqual(rep.totalPorProducto(cerr), [{ plu: 100, nombre: 'Yerba', cant: 4.5 }, { plu: 200, nombre: 'B', cant: 1 }]);
  assert.throws(() => rep.procesar(store.controles, 'riv'), e => e.status === 409);       // sin REC-SUC descargado
  const aj = rep.ajustar(store.controles[0], 100, 2, { usuario: 'luis', ts: 'T3' });
  assert.deepStrictEqual([aj.linea.final, rep.conDif(aj.linea).dif, rep.conDif(aj.linea).difSuc], [2, 0, -0.5]);
  assert.strictEqual(rep.ajustar(aj.control, 100, 1.5).linea.final, undefined);         // vuelve a lo recibido
  let controles = rep.marcarExportados(store.controles, cerr.map(c => c.id), { usuario: 'luis', ts: 'T2' });
  assert.deepStrictEqual([rep.paraRecSuc(controles, 'riv'), rep.pendientesSiga(controles, 'riv').length], [[], 2]);
  assert.throws(() => rep.ajustar(controles[0], 100, 1), e => e.status === 409);           // ya descargado
  const p = rep.procesar(controles, 'riv', { usuario: 'luis', ts: 'T4' });
  assert.deepStrictEqual(p.ids, [1, 2]);
  assert.ok(p.controles.every(c => c.estado === 'procesado' && c.procesadoPor === 'luis'));
  assert.deepStrictEqual([rep.paraRecSuc(p.controles, 'riv'), rep.pendientesSiga(p.controles, 'riv')], [[], []]);
  assert.throws(() => rep.procesar(p.controles, 'riv'), e => e.status === 409);
});

test('leer: inexistente vacío; store viejo de encargos → controles vacíos; corrupto tira', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reparto-leer-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ruta = path.join(dir, 'r.json');
  assert.deepStrictEqual(rep.leer(ruta), { seq: 0, controles: [] });
  fs.writeFileSync(ruta, JSON.stringify({ seq: 4, encargos: [{ id: 1 }] }));
  assert.deepStrictEqual(rep.leer(ruta).controles, []);
  assert.strictEqual(rep.leer(ruta).seq, 4);
  fs.writeFileSync(ruta, '{x');
  assert.throws(() => rep.leer(ruta));
});

test('REC-SUC: formato Importar Stock.csv de Siga (Latin-1, CRLF, sin encabezado) por sucursal', () => {
  const g = generarRecSuc(5, [{ plu: 1, nombre: 'Yerba; "x"', cant: 1.5 }, { plu: 2, nombre: 'B', cant: 0 }, { plu: 5, nombre: 'Dulce Doña ’x’', cant: 1 }]);
  assert.deepStrictEqual([g.nombre, g.mime], ['Importar Stock.csv', 'text/csv;charset=windows-1252']);
  assert.strictEqual(g.contenido, '5;1;Yerba  "x";1.5;1;1\r\n5;5;Dulce Doña ?x?;1;1;5\r\n');
  const bytes = Buffer.from(g.base64, 'base64');
  assert.strictEqual(bytes.toString('latin1'), g.contenido);
  assert.ok(bytes.includes(0xF1));   // ñ en Latin-1, un solo byte
  assert.strictEqual(generarRecSuc(5, []).contenido, '');
});

test('csvDiferencias: renglones con diferencia de todos los controles, con comprobante', () => {
  const c = { comprobante: 'X-0001-00000010', lineas: [
    { plu: 1, nombre: 'Yerba; "x"', enviado: 2, recibido: 1.5 }, { plu: 2, nombre: 'B', enviado: 1, recibido: 1 },
    { plu: 3, nombre: 'C', enviado: 1, recibido: 0, final: 1 }] };
  assert.strictEqual(csvDiferencias([c]),
    '﻿Comprobante;PLU;Producto;Facturado;Recibido;Final;Diferencia\r\nX-0001-00000010;1;"Yerba; ""x""";2;1.5;1.5;-0.5\r\nX-0001-00000010;3;C;1;0;1;0\r\n');
});

test('historial: solo cerrados/procesados, más recientes primero, filtro sucursal; búsqueda por PLU o nombre sin acentos', () => {
  const c = (id, suc, estado, fecha, lineas) => ({ id, suc, estado, fecha, comprobante: 'C' + id, cerradoAt: 'T', lineas });
  const L = (plu, nombre, enviado, recibido) => ({ plu, nombre, enviado, recibido });
  const cs = [c(1, 'riv', 'procesado', '2026-12-01', [L(100, 'Azúcar', 2, 2), L(7, 'Yerba', 1, 0)]), c(2, 'riv', 'cerrado', '2026-12-05', [L(100, 'Azúcar', 3, 3)]),
    c(3, 'riv', 'abierto', '2026-12-06', [L(100, 'Azúcar', 1, 1)]), c(4, 'urq', 'procesado', '2026-12-03', [L(100, 'Azúcar', 5, 4)])];
  const h = rep.historial(cs);
  assert.deepStrictEqual([h.total, h.comprobantes.map(x => x.id)], [3, [2, 4, 1]]);
  assert.deepStrictEqual([h.comprobantes[2].resumen.difs, h.comprobantes[2].lineas[1].dif], [1, -1]);
  assert.deepStrictEqual(rep.historial(cs, { suc: 'riv' }).comprobantes.map(x => x.id), [2, 1]);
  const b = rep.historial(cs, { q: 'AZUCAR' });
  assert.deepStrictEqual(b.lineas.map(l => [l.suc, l.comprobante, l.recibido, l.dif, l.estado]),
    [['riv', 'C2', 3, 0, 'cerrado'], ['urq', 'C4', 4, -1, 'procesado'], ['riv', 'C1', 2, 0, 'procesado']]);
  assert.deepStrictEqual(rep.historial(cs, { q: '7' }).lineas.map(l => l.nombre), ['Yerba']);   // número = PLU exacto
  assert.deepStrictEqual(rep.historial(cs, { q: 'azu', limite: 1 }), { total: 3, lineas: [b.lineas[0]] });
  assert.ok(!('tipo' in b.lineas[0]));
  const comps = [{ comprobante: 'X-1', fecha: '2026-12-07' }];
  const lista = { ...c(5, 'riv', 'cerrado', '2026-12-07', [L(100, 'Azúcar', 1, 1)]), tipo: 'lista', comprobantes: comps };
  const hl = rep.historial([lista], { q: 'azucar' }).lineas[0];
  assert.deepStrictEqual([hl.comprobante, hl.tipo, hl.comprobantes], ['C5', 'lista', comps]);
  assert.deepStrictEqual(rep.historial([lista]).comprobantes[0].comprobantes, comps);
});
