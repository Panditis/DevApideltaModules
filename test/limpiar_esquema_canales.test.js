'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { main } = require('../scripts/limpiar_esquema_canales');
const { migrarEsquemaCanales } = require('../lib/precios_config_esquema');

// costeo ya migrado por completo (lo que deja migrar_esquema_canales.js) + claves extra
const MIGRADO = migrarEsquemaCanales({}).costeo;

const dirCon = archivos => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'limpiar-esq-'));
  for (const [n, d] of Object.entries(archivos)) fs.writeFileSync(path.join(dir, n), JSON.stringify(d));
  return dir;
};
const leer = (dir, n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));

test('limpiar: backup una vez, saca lo muerto de costeo.json y la segunda vez no toca nada', () => {
  const dir = dirCon({
    'costeo.json': { ...MIGRADO, costoHora: 4500, margenProducto: { 1: { minorista: 5 } }, packBulto: { descPackPct: 9.7, vinculosManuales: {} } },
  });
  const r1 = main(dir);
  assert.match(r1[0], /costeo\.json: limpio \(packBulto\.descPackPct\)/);
  // costoHora volvió (mano de obra de Producción, 2026-10-13) y margenProducto es nuevo (ajuste por producto): se conservan
  assert.deepStrictEqual(leer(dir, 'costeo.json'), { ...MIGRADO, costoHora: 4500, margenProducto: { 1: { minorista: 5 } }, packBulto: { vinculosManuales: {} } });
  assert.strictEqual(leer(dir, 'costeo.json.bak-limpieza-esquema').costoHora, 4500);
  assert.deepStrictEqual(main(dir), ['costeo.json: ya limpio']);
  assert.ok(!fs.existsSync(path.join(dir, 'costeo.json.tmp')));
});

test('limpiar: costeo.json sin migrar → error sin tocar nada; archivo ausente → aviso', () => {
  const dir = dirCon({ 'costeo.json': { costoHora: 1 } });
  assert.throws(() => main(dir), /migrar_esquema_canales/);
  assert.strictEqual(leer(dir, 'costeo.json').costoHora, 1);
  const vacio = dirCon({ 'costeo.json': MIGRADO });
  assert.deepStrictEqual(main(vacio), ['costeo.json: ya limpio']);
});

test('limpiar: costeo.json a medio migrar (margenes de un tipo por la config) → error y nada se borra', () => {
  const parcial = { margenes: { almacen: {} }, curvaGanancia: {}, marcadosExportar: { 1: '2026-10-01' } };
  const dir = dirCon({ 'costeo.json': parcial });
  assert.throws(() => main(dir), /migrar_esquema_canales/);
  assert.deepStrictEqual(leer(dir, 'costeo.json'), parcial);
  assert.ok(!fs.existsSync(path.join(dir, 'costeo.json.bak-limpieza-esquema')));
});

test('limpiar: conserva lo que volvió el 2026-10-13 (costoHora)', () => {
  const dir = dirCon({ 'costeo.json': { ...MIGRADO, costoHora: 8268 } });
  assert.deepStrictEqual(main(dir), ['costeo.json: ya limpio']);
  assert.strictEqual(leer(dir, 'costeo.json').costoHora, 8268);
});

test('limpiar: conserva tipoProveedor (Reventa directo/distribuidor)', () => {
  const dir = dirCon({ 'costeo.json': { ...MIGRADO, tipoProveedor: { 1: 'directo' }, curvaGanancia: {} } });
  main(dir);
  assert.deepStrictEqual(leer(dir, 'costeo.json').tipoProveedor, { 1: 'directo' });
});
