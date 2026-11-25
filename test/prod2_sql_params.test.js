'use strict';
// Regresión: en SIGA IdProducto es texto (hay códigos no numéricos) y el driver msnodesqlv8 ya declara @p0, @p1…
// Las consultas en lote de la v2 deben usar parámetros propios (@pluN) de tipo texto.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearNombresSiga, crearPlusEnSiga } = require('../routes/rutas_prod2');

function poolFalso(filas) {
  const capturado = { inputs: [], texto: '' };
  const req = {
    input(nombre, tipo, valor) { capturado.inputs.push({ nombre, tipo, valor }); return req; },
    async query(texto) { capturado.texto = texto; return { recordset: filas }; },
  };
  return { capturado, getPool: async () => ({ request: () => req }) };
}
const sqlFalso = { VarChar: n => ({ tipo: 'VarChar', n }), Int: { tipo: 'Int' } };

for (const [nombre, crear, filas] of [
  ['nombresSiga', crearNombresSiga, [{ plu: '1', nombre: 'A' }, { plu: '10', nombre: 'B' }]],
  ['plusEnSiga', crearPlusEnSiga, [{ plu: '1' }, { plu: '10' }]],
]) {
  test(`${nombre} usa @pluN de tipo texto (sin chocar con @pN del driver)`, async () => {
    const { capturado, getPool } = poolFalso(filas);
    await crear({ getPool, sql: sqlFalso })(['1', '10', 'O']);
    assert.deepEqual(capturado.inputs.map(i => i.nombre), ['plu0', 'plu1', 'plu2']);
    assert.ok(capturado.inputs.every(i => i.tipo.tipo === 'VarChar' && typeof i.valor === 'string'));
    assert.match(capturado.texto, /IN \(@plu0,@plu1,@plu2\)/);
    assert.doesNotMatch(capturado.texto, /@p\d/);
  });
}
