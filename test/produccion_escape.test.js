const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// Producción del día arma casi toda la pantalla con innerHTML. Los nombres de producto, clientes,
// tambores, observaciones y responsables vienen de SiGA o de lo que tipea la sala: sin escapar,
// un nombre con "<img onerror=...>" ejecuta código en la PC de sala.
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'apidelta_produccion_dia.html'), 'utf8');

const ini = HTML.indexOf('function escEnv(');
const escEnv = new Function(`${HTML.slice(ini, HTML.indexOf('\n', ini))}; return escEnv;`)();

test('escEnv escapa los cinco caracteres especiales de HTML', () => {
  assert.strictEqual(escEnv(`<img src=x onerror="a('b')">&`),
    '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
  assert.strictEqual(escEnv(null), '');
  assert.strictEqual(escEnv(12), '12');
});

test('los textos de SiGA no se interpolan crudos en los templates', () => {
  // Arrange: campos de texto libre que vuelven a aparecer en tablas, tarjetas y modales.
  const crudos = ['o.producto', 'o.cliente', 'o.tambor', 'o.encargado', 'r.observacion', 'r.seccion',
    'c.Componente', 'c.Unidad', 'p.nombre', 'd.nombre', 'data.error', 'data.aviso'];

  // Act: buscar `${campo}`, `${campo||'—'}` o `${cleanNombre(campo)}` sin escEnv alrededor
  // (los `${campo ? ... : ''}` son condicionales: el valor va escapado adentro).
  const hallados = crudos.filter(c =>
    new RegExp(`\\$\\{(cleanNombre\\()?${c.replace('.', '\\.')}\\)?(\\s*\\|\\|[^}]*)?\\}`).test(HTML));

  // Assert
  assert.deepStrictEqual(hallados, []);
});
