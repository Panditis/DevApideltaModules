const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { packagingDeRegistro, esSoloEtiquetado } = require('../lib/produccion_packaging');

// ── Packaging que descuenta una carga (envase / tapa / etiqueta) ──────────────
// La carga guarda las cantidades con el CantPorUnidad de la fórmula; la conciliación las lee de
// ahí y sólo recalcula (1 por unidad / fórmula actual) para las cargas viejas que no las tienen.

const ENV = { rol: 'Envasado', nombre: 'Ana' };
const ETQ = { rol: 'Etiquetado', nombre: 'Karen' };
const FORMULA = [{ plu: '9614', nombre: 'Etiqueta Vinagre', rubro: 'ETIQUETAS', cantPorUnidad: 1 }];

test('usa las cantidades guardadas en la carga (factor distinto de 1)', () => {
  // Arrange: 100 u con 2 envases y 2 etiquetas por unidad, ya calculados al guardar.
  const reg = { plu: '5298', cantFraccionada: 100, roles: [ENV, ETQ],
                envase: '700', envaseNombre: 'Envase 1L', cantEnvase: 200,
                tapa: '800', tapaNombre: 'Tapa', cantTapa: 100,
                etiqueta: '9614', etiquetaNombre: 'Etiqueta Vinagre', cantEtiqueta: 200 };

  // Act: la fórmula actual dice 1 por unidad, pero manda lo guardado.
  const { lineas } = packagingDeRegistro(reg, FORMULA);

  // Assert
  assert.deepStrictEqual(lineas.map(l => [l.tipo, l.plu, l.cantidad]),
    [['envase', '700', 200], ['tapa', '800', 100], ['etiqueta', '9614', 200]]);
});

test('carga sólo de Etiquetado: consume la etiqueta y nada de envase/tapa', () => {
  // Arrange: caso real PLU 5298 (vinagre), 1100 u, sólo Etiquetado:Karen.
  const reg = { plu: '5298', cantFraccionada: 1100, ordenId: null, roles: [ETQ], envase: '700', tapa: '800' };

  // Act
  const { lineas } = packagingDeRegistro(reg, FORMULA);

  // Assert
  assert.strictEqual(esSoloEtiquetado(reg), true);
  assert.deepStrictEqual(lineas.map(l => [l.tipo, l.plu, l.cantidad]), [['etiqueta', '9614', 1100]]);
});

test('carga vieja sin cantidades: envase/tapa 1 por unidad y etiqueta de la fórmula actual', () => {
  // Arrange
  const reg = { plu: '5298', cantFraccionada: 50, roles: [ENV, ETQ], envase: '700', tapa: '800' };
  const formula = [{ ...FORMULA[0], cantPorUnidad: 2 }];

  // Act
  const { lineas, sinEtiqueta } = packagingDeRegistro(reg, formula);

  // Assert
  assert.strictEqual(sinEtiqueta, false);
  assert.deepStrictEqual(lineas.map(l => [l.tipo, l.cantidad]), [['envase', 50], ['tapa', 50], ['etiqueta', 100]]);
});

test('sin Etiquetado no hay etiqueta, y la tarea extra no es sólo-Etiquetado', () => {
  // Arrange / Act
  const { lineas } = packagingDeRegistro({ plu: '1', cantFraccionada: 10, roles: [ENV, { rol: 'Etiquetado', nombre: ' ' }] }, FORMULA);

  // Assert
  assert.deepStrictEqual(lineas, []);
  assert.strictEqual(esSoloEtiquetado({ plu: 'ACT', roles: [ETQ] }), false);
});

// ── Guardado desde el modal de carga (función inline del HTML) ─────────────────
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'apidelta_produccion_dia.html'), 'utf8');
function fuenteDe(nombre) {
  const ini = HTML.indexOf(`function ${nombre}(`);
  assert.notStrictEqual(ini, -1, `no se encontró function ${nombre}(`);
  let nivel = 0, visto = false;
  for (let i = ini; i < HTML.length; i++) {
    if (HTML[i] === '{') { nivel++; visto = true; }
    else if (HTML[i] === '}') { nivel--; if (visto && nivel === 0) return HTML.slice(ini, i + 1); }
  }
  assert.fail(`no se pudo cerrar function ${nombre}(`);
}
function lineaDe(nombre) {
  const ini = HTML.indexOf(`const ${nombre} =`);
  assert.notStrictEqual(ini, -1, `no se encontró const ${nombre}`);
  return HTML.slice(ini, HTML.indexOf('\n', ini));
}
const pfPackagingGuardado = new Function('_pfPackPorElem', [
  lineaDe('_RE_CONSUMO_LEGACY'), fuenteDe('_consumeCarga'), lineaDe('_esEtiquetaComp'), fuenteDe('_pfPackagingGuardado'),
  'return _pfPackagingGuardado;'].join('\n'));

test('al guardar, el envase elegido fuera de la fórmula toma el factor del que reemplaza', () => {
  // Arrange: la fórmula lleva 2 envases 700 por unidad; se eligió el 701 (no está en la fórmula).
  const comps = [
    { IdComponente: 700, Componente: 'Envase A', Rubro: 'ENVASES', CantPorUnidad: '2' },
    { IdComponente: 9614, Componente: 'Etiqueta Vinagre', Rubro: 'ETIQUETAS', CantPorUnidad: '3' },
  ];
  const fn = pfPackagingGuardado([{ comps, sugerido: { envase: { codigo: 700 } } }]);

  // Act
  const conEtq = fn({ eidx: 0, envase: '701', tapa: '' }, 10, [ENV, ETQ]);
  const sinEtq = fn({ eidx: 0, envase: '701', tapa: '999' }, 10, [ENV]);

  // Assert
  assert.deepStrictEqual(conEtq, { cantEnvase: 20, etiqueta: '9614', etiquetaNombre: 'Etiqueta Vinagre', cantEtiqueta: 30 });
  assert.deepStrictEqual(sinEtq, { cantEnvase: 20, cantTapa: 10 });   // tapa desconocida → 1 por unidad
});

// ── Consumos por tarea (plantilla del producto) ───────────────────────────────
// Con roles[].consume manda la marca, no el nombre de la tarea.
const { consume, daAlta } = require('../lib/produccion_packaging');

test('con marcas: cada ítem consume lo suyo, sin importar el nombre', () => {
  const reg = { plu: '500', cantFraccionada: 10, envase: '700', tapa: '701', roles: [
    { rol: 'Cocción', nombre: 'Ana', consume: ['insumos'] },
    { rol: 'Llenado', nombre: 'Mili', consume: ['envase'] },
    { rol: 'Tapado', nombre: '', consume: ['tapa'] },                       // sin persona: no consume
    { rol: 'Envasado', nombre: 'Juan', consume: [] },                       // el nombre ya no cuenta
  ] };
  assert.strictEqual(consume(reg, 'insumos'), true);
  assert.strictEqual(consume(reg, 'envase'), true);
  assert.strictEqual(consume(reg, 'tapa'), false);
  assert.deepStrictEqual(packagingDeRegistro(reg, FORMULA).lineas.map(l => l.tipo), ['envase']);
});

test('con marcas: da de alta cualquier ítem de envase, tapa o insumos; sólo etiqueta no', () => {
  assert.strictEqual(daAlta({ roles: [{ rol: 'Envasado', nombre: 'Ana', consume: ['envase'] }] }), true);
  assert.strictEqual(daAlta({ roles: [{ rol: 'Cocción', nombre: 'Ana', consume: ['insumos'] }] }), true);
  const soloEtq = { plu: '500', roles: [{ rol: 'Etiquetar', nombre: 'Karen', consume: ['etiqueta'] },
                                        { rol: 'Preparación', nombre: '', consume: ['insumos'] }] };
  assert.strictEqual(daAlta(soloEtq), false);
  assert.strictEqual(esSoloEtiquetado(soloEtq), true);
});

test('sin marcas: regla vieja por nombre (Envasado = insumos + envase, Etiquetado = etiqueta)', () => {
  const reg = { roles: [ENV] };
  assert.strictEqual(consume(reg, 'insumos'), true);
  assert.strictEqual(consume(reg, 'envase'), true);
  assert.strictEqual(consume(reg, 'tapa'), true);
  assert.strictEqual(consume(reg, 'etiqueta'), false);
  assert.strictEqual(consume({ roles: [ETQ] }, 'etiqueta'), true);
});

test('el front decide los consumos igual que el server', () => {
  const consumeFront = new Function([lineaDe('_RE_CONSUMO_LEGACY'), fuenteDe('_consumeCarga'), 'return _consumeCarga;'].join('\n'))();
  const casos = [
    { roles: [ENV] }, { roles: [ETQ] }, { responsables: [ENV, ETQ] }, {},
    { roles: [{ rol: 'Llenado', nombre: 'Ana', consume: ['envase'] }, { rol: 'Envasado', nombre: 'Juan' }] },
    { roles: [{ rol: 'Tapado', nombre: 'Ana', consume: ['tapa'] }] },
    { roles: [{ rol: 'Cocción', nombre: ' ', consume: ['insumos'] }] },
  ];
  for (const reg of casos) for (const tipo of ['insumos', 'envase', 'tapa', 'etiqueta']) {
    assert.strictEqual(consumeFront(reg, tipo), consume(reg, tipo), `${JSON.stringify(reg)} · ${tipo}`);
  }
});
