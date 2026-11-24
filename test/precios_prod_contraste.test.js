'use strict';
// Contraste real (WCAG) de los tokens de color de Producción: texto >= 4.5:1, bordes/color de parte sobre blanco >= 3:1.
const test = require('node:test');
const assert = require('node:assert');
const { PRR_TOKENS: T, PRR_PARES_TEXTO, PRR_PARES_BORDE, CSS_PRR } = require('../public/js/precios_prod_recetas.js');

const lum = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test('contraste: todos los tokens son hex de 6 dígitos', () => {
  Object.entries(T).forEach(([k, v]) => assert.match(v, /^#[0-9a-f]{6}$/i, k));
});
test('contraste: cada par texto/fondo llega a 4.5:1', () => {
  PRR_PARES_TEXTO.forEach(([fg, bg]) => assert.ok(ratio(T[fg], T[bg]) >= 4.5, `${fg} sobre ${bg}: ${ratio(T[fg], T[bg]).toFixed(2)}`));
});
test('contraste: bordes de controles y color de parte llegan a 3:1 sobre blanco', () => {
  PRR_PARES_BORDE.forEach(([fg, bg]) => assert.ok(ratio(T[fg], T[bg]) >= 3, `${fg} sobre ${bg}: ${ratio(T[fg], T[bg]).toFixed(2)}`));
});
test('tokens: el CSS define las variables y no repite hex fuera de ellas', () => {
  assert.ok(CSS_PRR.includes('--prr-mp:#2b5a24') && CSS_PRR.includes('--prr-borde-fuerte'));
  const fuera = CSS_PRR.replace(/^\.prr,\.prr-menu\{[^}]*\}/m, '').match(/#[0-9a-fA-F]{3,6}\b/g);
  assert.strictEqual(fuera, null, 'hex fuera de las variables: ' + fuera);
});
