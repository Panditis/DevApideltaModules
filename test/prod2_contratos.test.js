'use strict';
// Contratos back↔front de Producción v2 y el llamado HTTP local a la fórmula SIGA (QA tarea 12).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { snapshotValidado, estadoDe } = require('../lib/prod2_revision');
const { crearFormulaSiga } = require('../routes/rutas_prod2');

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

test('crearFormulaSiga: PLU como parámetro (nunca en el SQL), tipo de cada componente y mensaje sin fórmula', async () => {
  const pedidos = [];
  const filas = sqlTxt => (sqlTxt.includes('FROM ProductosComponentes')
    ? [{ plu: 10, nombre: 'Frasco 500', cantPorUnidad: '1', rubro: 'Envases' }, { plu: 11, nombre: 'Miel', cantPorUnidad: '0.5', rubro: '' }]
    : [{ nombre: 'Miel 500' }]);
  const getPool = async () => ({ request: () => { const p = { inputs: {} }; pedidos.push(p);
    return { input: (n, _t, v) => { p.inputs[n] = v; }, query: async q => { p.sql = q; return { recordset: filas(q) }; } }; } });
  const f = crearFormulaSiga({ getPool, sql: { VarChar: () => 'vc' }, tiposPackaging: n => ({ esEnvase: /frasco/i.test(n) }),
    FORMULA_ACTIVA_SQL: '1=1', SIN_FORMULA_GENERICO_SQL: '1=1' });
  const r = await f('123');
  assert.deepStrictEqual(r, { plu: '123', nombre: 'Miel 500', mensaje: null, componentes: [
    { plu: '10', nombre: 'Frasco 500', cantPorUnidad: 1, tipo: 'envase' }, { plu: '11', nombre: 'Miel', cantPorUnidad: 0.5, tipo: 'otro' }] });
  assert.ok(pedidos.every(p => p.inputs.plu === '123' && !p.sql.includes('123')));
});

function formulaVacia(prod) {
  const getPool = async () => ({ request: () => ({ input: () => {},
    query: async q => ({ recordset: q.includes('FROM ProductosComponentes') ? [] : (prod ? [prod] : []) }) }) });
  return crearFormulaSiga({ getPool, sql: { VarChar: () => 'vc' }, tiposPackaging: () => ({}),
    FORMULA_ACTIVA_SQL: '1=1', SIN_FORMULA_GENERICO_SQL: '1=1' });
}

test('crearFormulaSiga: producto existente sin fórmula → componentes vacíos y mensaje de "sin fórmula"', async () => {
  const r = await formulaVacia({ nombre: 'Miel 500' })(77);
  assert.deepStrictEqual(r, { plu: '77', nombre: 'Miel 500', componentes: [], mensaje: 'Este producto no tiene fórmula cargada en SIGA.' });
});

test('crearFormulaSiga: PLU inexistente → nombre null y mensaje de "no existe"', async () => {
  const r = await formulaVacia(null)('999');
  assert.deepStrictEqual(r, { plu: '999', nombre: null, componentes: [], mensaje: 'El PLU no existe en SIGA (o no tiene fórmula).' });
});
