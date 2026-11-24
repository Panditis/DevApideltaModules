const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const js = fs.readFileSync(path.join(__dirname, '../public/js/vencimientos.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../public/vencimientos.html'), 'utf8');

test('semáforo: filas amarillo/rojo se pintan en ambas tablas, con CSS', () => {
  assert.match(js, /fila--\$\{l\.semaforo\}/);
  assert.strictEqual((js.match(/claseSemaforo\(l\)/g) || []).length, 2);
  assert.match(html, /tr\.fila--amarillo td/);
  assert.match(html, /tr\.fila--rojo td/);
  assert.match(html, /tbody tr\.fila--rojo:hover td/);
  assert.match(html, /tr\.fila--rojo td:first-child \{ box-shadow: inset 5px/);
  assert.match(html, /\.badge-dias/);
  assert.match(js, /badgeDias\(l\)/);
});

test("estado ok de la clase oferta dice 'En oferta'; vencido sigue 'OK'", () => {
  assert.match(js, /k === 'oferta' \? 'En oferta' : 'OK'/);
});

test('historial: reabrir con botón, endpoint y etapa reiniciada', () => {
  assert.match(js, /reabierto: 'Reabierto'/);
  assert.match(js, /data-reabrir-reg/);
  assert.match(js, /\/reabrir`, \{ method: 'POST', body: \{ idSucursal: idSucursalAdmin\(\) \} \}/);
  assert.match(html, /\.hist-reabrir/);
  // etapaRegistro: 'reabierto' limpia vencido/vendido/devuelto y conserva oferta
  const fn = js.match(/function etapaRegistro[\s\S]*?\n}\n/)[0];
  const etapaRegistro = new Function('ETAPA_DE_TIPO', 'QUITADA', 'tiempo', 'nMovDe', `${fn}; return etapaRegistro;`)(
    { 'oferta-sistema': 'oferta', vendido: 'vendido', vencido: 'vencido' }, { 'oferta-sistema-quitada': 'oferta' },
    m => m.t, m => m.n);
  const base = [{ tipo: 'oferta-sistema', n: 1, t: 1 }, { tipo: 'vencido', t: 2 }];
  assert.strictEqual(etapaRegistro(base), 'vencido');
  assert.strictEqual(etapaRegistro([...base, { tipo: 'reabierto', t: 3 }]), 'oferta');
  assert.strictEqual(etapaRegistro([{ tipo: 'vendido', t: 1 }, { tipo: 'reabierto', t: 2 }]), 'cargado');
});
