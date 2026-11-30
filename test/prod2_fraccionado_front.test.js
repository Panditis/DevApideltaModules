'use strict';
// Producción v2 · front del fraccionado del código: modelo del borrador (prod2_codigos_fraccionado.js), payload del
// código (prod2_codigos_modelo.js) y el concepto de solo lectura con avisos (prod2_codigos_vista.js). Sin DOM: vm.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function cargar() {
  const ctx = { window: {}, esc: s => String(s ?? '').replace(/</g, '&lt;').replace(/"/g, '&quot;'), fmtMoney: n => String(n) };
  vm.createContext(ctx);
  for (const n of ['prod2_ui', 'prod2_api', 'prod2_receta_costeo', 'prod2_codigos_fraccionado', 'prod2_codigos_modelo', 'prod2_codigos_formula', 'prod2_codigos_vista']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', `${n}.js`), 'utf8'), ctx, { filename: n });
  }
  return ctx.window.Prod2;
}
const plano = x => JSON.parse(JSON.stringify(x)); // objetos del contexto vm → comparables con deepStrictEqual

test('borrador de fraccionado: vacío sin dato, ida y vuelta con máquina y manual', () => {
  const { codFraccionado: FR } = cargar();
  assert.deepStrictEqual(plano(FR.aBorrador(undefined)), { tipo: '', maquinaId: '', minutos: '', insumo: 'propios' });
  assert.deepStrictEqual(plano(FR.aBorrador({ tipo: 'maquina', maquinaId: 'env', minutos: 1.5 })), { tipo: 'maquina', maquinaId: 'env', minutos: '1.5', insumo: 'propios' });
  assert.deepStrictEqual(plano(FR.aPayload(FR.aBorrador({ tipo: 'manual', minutos: 0, insumo: 'bolsa' }))), { tipo: 'manual', minutos: 0, insumo: 'bolsa' });
  assert.deepStrictEqual(plano(FR.aPayload({ tipo: 'maquina', maquinaId: 'env', minutos: '1,5', insumo: 'propios' })), { tipo: 'maquina', maquinaId: 'env', minutos: 1.5 });
  assert.strictEqual(FR.aPayload(FR.vacio()), undefined);
});

test('validación de cliente: máquina obligatoria y minutos >= 0; sin marcar no valida nada', () => {
  const { codFraccionado: FR } = cargar();
  assert.deepStrictEqual(plano(FR.validar(FR.vacio())), []);
  assert.deepStrictEqual(plano(FR.validar({ tipo: 'manual', minutos: '0', insumo: 'propios' })), []);
  assert.match(FR.validar({ tipo: 'maquina', maquinaId: '', minutos: '1' }).join(), /elegí la máquina/);
  for (const minutos of ['', '  ', '-1', 'abc']) assert.match(FR.validar({ tipo: 'manual', minutos, insumo: 'bolsa' }).join(), /minutos por unidad/, minutos);
});

test('payload del código: lleva fraccionado sólo si está marcado; la variante nunca', () => {
  const { codModelo: M } = cargar();
  const dueno = { tipo: 'receta', id: 'r1' };
  const b = M.aBorrador({ plu: '500', tipo: 'minorista', kgMP: 0.5, insumos: [], fraccionado: { tipo: 'maquina', maquinaId: 'env', minutos: 1.5 } });
  assert.deepStrictEqual(plano(M.aPayload(b, dueno).fraccionado), { tipo: 'maquina', maquinaId: 'env', minutos: 1.5 });
  assert.strictEqual('fraccionado' in M.aPayload(M.aBorrador({ plu: '500', tipo: 'minorista', kgMP: 0.5, insumos: [] }), dueno), false);
  const v = M.aBorrador({ plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' }, insumos: [], fraccionado: { tipo: 'manual', minutos: 1, insumo: 'bolsa' } });
  assert.strictEqual('fraccionado' in M.aPayload(v, dueno), false);
  assert.match(M.validar({ ...b, fraccionado: { tipo: 'maquina', maquinaId: '', minutos: '1' } }).join(), /elegí la máquina/);
  assert.deepStrictEqual(plano(M.validar({ ...v, plu: '800', fraccionado: { tipo: 'maquina', maquinaId: '', minutos: '' } })), []);
});

test('vista: fraccionado como filas del costeo (sin propios repetidos ni $/kg) y avisos traducidos (también en la fila)', () => {
  const { codVista: V } = cargar();
  const costeo = { base: { tipo: 'mp', cantidad: 0.5, costoUnit: 100, importe: 50 }, lineas: [], faltantes: [], costo: 80 };
  const fraccionadoCosto = { concepto: 'Costo de fraccionado', tipo: 'manual', porUnidad: 40, porKg: 80, avisos: ['sinBolsa', 'sinCosto:302', 'raro'],
    lineas: [{ plu: '_manoObra', nombre: '<b>MO', rol: 'mo', cantidad: 2, costoUnit: 900, importe: 30 }, { plu: '301', nombre: 'Frasco', rol: 'insumo', origen: 'propios', importe: 10 }] };
  const c = { plu: '500', tipo: 'minorista', kgMP: 0.5, insumos: [], dueno: { tipo: 'receta', id: 'r1' }, costeo, fraccionadoCosto, fuente: { tipo: 'receta', id: 'r1', costoKg: 100 }, nombres: {}, fuentes: {} };
  const d = V.desglose(c);
  assert.match(d, /Fraccionado \(manual\) · &lt;b>MO/);
  assert.match(d, /2 min/);
  assert.doesNotMatch(d, /Frasco/, 'los propios no se repiten');
  assert.doesNotMatch(d, /\/kg|solo lectura/);
  assert.match(d, /no se suman dos veces/);
  assert.match(d, /no tiene bolsa ni bobina configurada/);
  assert.match(d, /El insumo 302 no tiene costo: no suma/);
  assert.match(d, />raro</); // aviso desconocido: se muestra tal cual
  assert.doesNotMatch(V.desglose({ ...c, fraccionadoCosto: null }), /Fraccionado/);
  assert.match(V.desglose({ ...c, fraccionadoCosto: { ...fraccionadoCosto, lineas: [], avisos: [] } }), /sin líneas, no suma costo/);
  const est = { cargando: false, error: null, lista: [c], seleccion: [], expandidos: [], abiertos: [], mensaje: null, sucio: false };
  assert.match(V.html(est), /Fraccionado: aviso/);
  assert.doesNotMatch(V.html({ ...est, lista: [{ ...c, fraccionadoCosto: { ...fraccionadoCosto, avisos: [] } }] }), /Fraccionado: aviso/);
});
