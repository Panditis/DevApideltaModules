'use strict';
// Producción v2 · #p2Detalle es compartido por recetas, familias y etiquetado: los listeners delegados de un modo inactivo
// no deben reaccionar (ni tirar) ante clics en el editor del modo activo. Carga prod2_recetas.js real en un vm con DOM mínimo.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const leer = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

function nodo() {
  const oyentes = {};
  return {
    oyentes, innerHTML: '', dataset: {}, classList: { toggle() {}, add() {}, remove() {} },
    addEventListener: (tipo, fn) => { (oyentes[tipo] = oyentes[tipo] || []).push(fn); },
    insertAdjacentHTML() {}, querySelector: () => null, querySelectorAll: () => [], focus() {},
  };
}

function montarRecetas() {
  const nodos = {};
  const get = id => (nodos[id] = nodos[id] || nodo());
  const ctx = {
    window: {}, esc: s => String(s ?? ''), fmtMoney: n => String(n), confirmar: async () => true,
    document: { getElementById: get, querySelector: () => nodo(), querySelectorAll: () => [] },
  };
  vm.createContext(ctx);
  for (const n of ['prod2_ui', 'prod2_api', 'prod2_receta_costeo', 'prod2_receta_editor']) vm.runInContext(leer(`public/js/${n}.js`), ctx, { filename: n });
  const P = ctx.window.Prod2;
  P.api = { ...P.api, listar: async () => [] };
  P.importModal = { iniciar() {} };
  P.codigos = { iniciar() {}, montar() {} };
  vm.runInContext(leer('public/js/prod2_recetas.js'), ctx, { filename: 'prod2_recetas' });
  P.abrir();
  return { P, detalle: get('p2Detalle') };
}

// Clic en un botón de conceptos (data-cc-accion) del editor de otro modo: corre todos los listeners de click de #p2Detalle.
function clicConcepto(detalle, accion, campo) {
  const boton = { dataset: { ccAccion: accion, ccCampo: campo, i: '0' } };
  const ev = { target: { closest: sel => (sel.includes('data-cc-accion') ? boton : null), dataset: {}, matches: () => false } };
  for (const fn of detalle.oyentes.click || []) fn(ev);
}

for (const [modo, flag, campo] of [['etiquetado', 'modoEtiquetado', 'costosExtra'], ['familias', 'modoFamilias', 'costosEnvasado']]) {
  test(`recetas inactiva: «Agregar/Quitar concepto» en el editor de ${modo} no corre la estructura de recetas`, () => {
    const { P, detalle } = montarRecetas();
    P[flag] = true;
    assert.doesNotThrow(() => clicConcepto(detalle, 'agregar', campo));
    assert.doesNotThrow(() => clicConcepto(detalle, 'quitar', campo));
  });
}

test('márgenes: familia de etiquetado sin guardar pide guardar «la familia», no «la receta»', () => {
  const nodos = {};
  const get = id => (nodos[id] = nodos[id] || nodo());
  const ctx = { window: {}, esc: s => String(s ?? ''), fmtMoney: n => String(n), document: { getElementById: get } };
  vm.createContext(ctx);
  for (const n of ['prod2_ui', 'prod2_api', 'prod2_general_modelo', 'prod2_margenes']) vm.runInContext(leer(`public/js/${n}.js`), ctx, { filename: n });
  ctx.window.Prod2.margenes.montar({ tipo: 'etiquetado', id: null });
  assert.match(get('p2Margenes').innerHTML, /Guardá la familia primero/);
});
