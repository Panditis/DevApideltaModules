'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { plusProd2 } = require('../lib/prod2_plus');

const tmpRuta = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prod2plus-')), 'produccion_v2.json');

test('plusProd2: sin archivo o corrupto → Set vacío', () => {
  const ruta = tmpRuta();
  assert.deepStrictEqual([...plusProd2(ruta)], []);
  fs.writeFileSync(ruta, '{roto');
  assert.deepStrictEqual([...plusProd2(ruta)], []);
});

test('plusProd2: PLU de códigos (incluye variantes) y refresca por mtime', () => {
  const ruta = tmpRuta();
  fs.writeFileSync(ruta, JSON.stringify({ codigos: [{ plu: 10 }, { plu: '20', variante: { deMinorista: '10', tipo: 'bulto', unidades: 6 } }] }));
  assert.deepStrictEqual([...plusProd2(ruta)].sort(), ['10', '20']);
  fs.writeFileSync(ruta, JSON.stringify({ codigos: [{ plu: '30' }] }));
  const futuro = new Date(Date.now() + 5000);
  fs.utimesSync(ruta, futuro, futuro);
  assert.deepStrictEqual([...plusProd2(ruta)], ['30']);
});
