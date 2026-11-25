'use strict';
// Contratos back↔front de Producción v2 y el llamado HTTP local a la fórmula SIGA (QA tarea 12).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { snapshotValidado, estadoDe } = require('../lib/prod2_revision');
const { formulaSigaPorHttp } = require('../routes/rutas_prod2');

function genModelo() {
  const ctx = { window: {}, esc: s => String(s ?? ''), fmtMoney: n => String(n) };
  vm.createContext(ctx);
  for (const n of ['prod2_ui', 'prod2_general_modelo']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', `${n}.js`), 'utf8'), ctx, { filename: n });
  }
  return ctx.window.Prod2.genModelo;
}

test('motivo "componentes" del back se lee en el front (nuevos/quitados = PLU string)', () => {
  const validado = snapshotValidado({ costo: 10, precio: 20, fecha: 'F', componentes: [{ plu: '100', costo: 10, fuente: 'siga' }] });
  const { estado, motivos } = estadoDe({ costo: 10, margenPct: 50, validado, tolerancia: 3, componentes: [{ plu: '200', costo: 10, fuente: 'siga' }] });
  assert.strictEqual(estado, 'a-revisar');
  const m = motivos.find(x => x.tipo === 'componentes');
  assert.deepStrictEqual({ nuevos: m.nuevos, quitados: m.quitados }, { nuevos: ['200'], quitados: ['100'] });
  assert.strictEqual(genModelo().textoMotivo(m), 'Cambiaron los componentes; nuevos: 200; quitados: 100');
});

test('validado sobrevive el JSON del store: misma fuente string no genera motivo "fuente"', () => {
  const comp = [{ plu: '100', costo: 10, fuente: 'reventa' }];
  const validado = JSON.parse(JSON.stringify(snapshotValidado({ costo: 10, precio: 20, fecha: 'F', componentes: comp })));
  assert.deepStrictEqual(estadoDe({ costo: 10, margenPct: 50, validado, tolerancia: 3, componentes: comp }), { estado: 'ok', motivos: [] });
});

test('formulaSigaPorHttp: solo 127.0.0.1:PORT, PLU codificado, reenvía cookie; no-ok tira', async (t) => {
  const llamadas = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => { llamadas.push({ url, opts }); return { ok: !url.includes('999'), status: 503, json: async () => ({ componentes: [] }) }; });
  const f = formulaSigaPorHttp(8081);
  await f('123', { headers: { cookie: 'sid=x' } });
  assert.strictEqual(llamadas[0].url, 'http://127.0.0.1:8081/api/precios/produccion/formula-siga/123');
  assert.strictEqual(llamadas[0].opts.headers.cookie, 'sid=x');
  await f('../x?y', { headers: {} });
  assert.strictEqual(llamadas[1].url, 'http://127.0.0.1:8081/api/precios/produccion/formula-siga/..%2Fx%3Fy');
  await assert.rejects(f('999', { headers: {} }), /HTTP 503/);
});
