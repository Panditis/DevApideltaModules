'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const p = require('../lib/preparados');

const ev = (eventos, o) => p.agregarEvento(eventos, { tipo: 'scan', usuario: 'ana', ts: '2026-12-09T08:00:00', ...o });

test('parsearCodigo: etiqueta de balanza con verificador válido → kg; inválido o caja → barras', () => {
  // "20" + PLU 02121 + 01250 g → verificador calculado
  const doce = '200212101250';
  let s = 0; for (let i = 0; i < 12; i++) s += Number(doce[i]) * (i % 2 ? 3 : 1);
  const ok = doce + ((10 - (s % 10)) % 10);
  assert.deepStrictEqual(p.parsearCodigo(ok), { tipo: 'balanza', plu: 2121, cant: 1.25 });
  const malo = doce + ((Number(ok[12]) + 1) % 10);
  assert.strictEqual(p.parsearCodigo(malo).tipo, 'barras');
  assert.deepStrictEqual(p.parsearCodigo('17790001234567'), { tipo: 'barras', codigo: '17790001234567', caja: true });
  assert.strictEqual(p.parsearCodigo('7790001234567').caja, false);
});

test('totales: suma, meta congelada, parcial/completo y ajuste a cero', () => {
  let e = ev([], { suc: 'riv', plu: 2121, cant: 2, meta: 5 });
  e = ev(e, { suc: 'riv', plu: 2121, cant: 1, meta: 99 });
  assert.deepStrictEqual(p.totales(e, {}).riv['2121'], { cant: 3, meta: 5, extra: false, estado: 'parcial' });
  e = ev(e, { suc: 'riv', plu: 2121, cant: 2, meta: 5 });
  assert.strictEqual(p.totales(e, {}).riv['2121'].estado, 'completo');
  e = ev(e, { suc: 'riv', plu: 2121, cant: -5, meta: 5, tipo: 'ajuste' });
  assert.strictEqual(p.totales(e, {}).riv, undefined);
  assert.strictEqual(e.map(x => x.id).join(), '1,2,3,4');
});

test('deshacer anula el último pendiente del usuario en esa sucursal, sin mutar', () => {
  let e = ev([], { suc: 'riv', plu: 1, cant: 1 });
  e = ev(e, { suc: 'riv', plu: 2, cant: 1, usuario: 'otro' });
  e = ev(e, { suc: 'urq', plu: 3, cant: 1 });
  const r = p.deshacer(e, 'riv', 'ana');
  assert.strictEqual(r.evento.plu, 1);
  assert.strictEqual(e[0].anulado, false);
  assert.strictEqual(r.eventos[0].anulado, true);
  assert.strictEqual(p.deshacer(r.eventos, 'riv', 'ana'), null);
});

test('resta de Central: solo sin cotizar, piso 0 por sucursal', () => {
  let e = ev([], { suc: 'riv', plu: 10, cant: 3 });
  e = ev(e, { suc: 'urq', plu: 10, cant: 2 });
  e = ev(e, { suc: 'chaca', plu: 10, cant: -4, tipo: 'ajuste' });
  assert.deepStrictEqual(p.restoPorPlu(e, {}), { 10: 5 });
  const c = p.aplicarCotizado(e, { riv: { 10: { primera: '2026-12-09 09:00:00', ultima: '2026-12-09 09:00:00' } } });
  assert.strictEqual(c[0].cotizadoAt, '2026-12-09T09:00:00');
  assert.strictEqual(e[0].cotizadoAt, null);
  assert.deepStrictEqual(p.restoPorPlu(c, {}), { 10: 2 });
});

test('ciclo de la flag: cotización posterior → cotizado; REC-SUC posterior a la cotización → limpia', () => {
  const e = ev([], { suc: 'riv', plu: 7, cant: 4, meta: 4 });
  // cotización anterior a la marca no vincula
  assert.strictEqual(p.aplicarCotizado(e, { riv: { 7: { primera: '2026-12-09 07:00:00', ultima: '2026-12-09 07:30:00' } } }), e);
  const c = p.aplicarCotizado(e, { riv: { 7: { primera: '2026-12-09 07:00:00', ultima: '2026-12-09 10:00:00' } } });
  assert.strictEqual(p.totales(c, {}).riv['7'].estado, 'cotizado');
  assert.strictEqual(p.totales(c, { riv: '2026-12-09 09:59:00' }).riv['7'].estado, 'cotizado');   // REC-SUC previo: sigue
  assert.strictEqual(p.totales(c, { riv: '2026-12-09 10:30:00' }).riv, undefined);                // limpia
  assert.deepStrictEqual(p.desdePendientes(e), { riv: '2026-12-09T08:00:00' });
  assert.deepStrictEqual(p.desdePendientes(c), {});
});

test('liberación: facturación posterior a la preparación + recepción después → vencido; el cotizado no vence', () => {
  let e = ev([], { suc: 'riv', plu: 5, cant: 2, ts: '2026-12-01T08:00:00' });
  e = ev(e, { suc: 'riv', plu: 6, cant: 1, ts: '2026-12-02T08:00:00' });   // preparado después de esa facturación
  e = ev(e, { suc: 'urq', plu: 5, cant: 1, ts: '2026-12-01T08:00:00' });
  e = p.aplicarCotizado(e, { urq: { 5: { primera: '2026-12-01 09:00:00', ultima: '2026-12-01 09:00:00' } } });
  // riv: última COTIZACION antes del último REC-SUC = 01/12 18:00 (posterior al primer preparado).
  const v = p.marcarVencidos(e, { riv: '2026-12-01 18:00:00.000', urq: '2026-12-01 18:00:00.000' });
  assert.strictEqual(v[0].vencido, true);
  assert.ok(!v[1].vencido);
  assert.ok(!v[2].vencido);   // cotizado: no vence
  assert.deepStrictEqual(p.restoPorPlu(v, {}), { 6: 1 });
  assert.deepStrictEqual(p.vencidos(v, 'riv', {}, 0).map(x => [x.plu, x.cant]), [[5, 2]]);
  // sin facturación + recepción posterior no cambia nada (mismo array)
  assert.strictEqual(p.marcarVencidos(e, {}), e);
  assert.strictEqual(p.marcarVencidos(e, { riv: '2026-11-30 10:00:00.000' }), e);
});

test('leer/escribir: archivo ausente → vacío; corrupto → error; escritura atómica', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-'));
  const ruta = path.join(dir, 'preparados.json');
  assert.deepStrictEqual(p.leer(ruta), { eventos: [] });
  p.escribir(ruta, { eventos: ev([], { suc: 'riv', plu: 1, cant: 1 }) });
  assert.strictEqual(p.leer(ruta).eventos.length, 1);
  assert.deepStrictEqual(fs.readdirSync(dir), ['preparados.json']);
  fs.writeFileSync(ruta, '{roto');
  assert.throws(() => p.leer(ruta));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('cotizadoAlAgregar: con cotización y sin pendientes nace cotizado; con pendientes lo vincula aplicarCotizado', () => {
  const cot = { ultima: '2026-12-09 07:00:00' };
  assert.strictEqual(p.cotizadoAlAgregar([], {}, 'riv', 1, cot), '2026-12-09T07:00:00');
  assert.strictEqual(p.cotizadoAlAgregar([], {}, 'riv', 1, null), null);
  const e = ev([], { suc: 'riv', plu: 1, cant: 1 });
  assert.strictEqual(p.cotizadoAlAgregar(e, {}, 'riv', 1, cot), null);
  // nace cotizado y parcial: estado parcial gana sobre cotizado mientras falte
  const c = ev([], { suc: 'riv', plu: 1, cant: 1, meta: 3, cotizadoAt: '2026-12-09 07:00:00' });
  assert.strictEqual(p.totales(c, {}).riv['1'].estado, 'parcial');
  assert.deepStrictEqual(p.restoPorPlu(c, {}), {});
});
