const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const js = fs.readFileSync(path.join(__dirname, '../public/js/vencimientos.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../public/vencimientos.html'), 'utf8');

test('semáforo: filas amarillo/rojo se pintan en ambas tablas, con CSS', () => {
  assert.match(js, /fila--\$\{l\.semaforo\}/);
  assert.strictEqual((js.match(/claseSemaforo\(l\)/g) || []).length, 2);
  assert.doesNotMatch(html, /tr\.fila--(rojo|amarillo) td \{ background/);
  assert.match(html, /\.prod-nom/);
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

test('avisos sin oferta: botón con modal de lotes, sin chips inline', () => {
  assert.match(js, /id="avisosBtn" class="banda banda--\$\{urgente \? 'rojo' : 'amarillo'\}" aria-haspopup="dialog"/);
  assert.match(js, /abrirModal\('mAvisos', 'avisosCerrar'\)/);
  assert.match(js, /sort\(\(a, b\) => a\.dias - b\.dias\)/);
  assert.match(js, /data-of="\$\{esc\(l\.id\)\}"/);
  assert.match(html, /id="mAvisos" class="velo"[\s\S]*aria-modal="true" aria-labelledby="mAvisosT"/);
  assert.match(html, /id="avisosLista"/);
  assert.match(html, /id="avisosCerrar"[^>]*data-cerrar/);
  assert.doesNotMatch(js, /aviso-chip/);
  assert.doesNotMatch(html, /aviso-chip/);
});
