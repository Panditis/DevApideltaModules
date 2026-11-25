'use strict';
// Producción v2 › familias de solo envasado (/api/precios/prod2/familias).
// Se monta desde rutas_prod2.js con el mismo store (misma cola de escritura) y las mismas deps.
// El pluBase es materia prima que sigue vendiéndose: NO entra en plusProd2 (solo cubre codigos[]), no se excluye de otras tabs.
const express = require('express');
const { ErrorProd2 } = require('../lib/prod2_store');
const { validarFamilia } = require('../lib/prod2_modelo');
const { costoFamilia, armarFuentes } = require('../lib/prod2_costeo');

const BASE = '/api/precios/prod2/familias';
// costosEnvasado dado de baja (2026-11-25): no se valida ni se suma, pero lo ya guardado se conserva al re-guardar.
const conLegado = (previa, familia) => (previa && previa.costosEnvasado !== undefined ? { ...familia, costosEnvasado: previa.costosEnvasado } : familia);

module.exports = function crearRutasFamilias({ store, costosMP, plusEnSiga, plusV2, nombresDe, ruta, sigaCaido }) {
  const router = express.Router();

  async function familiaDe(id) {
    const f = ((await store.leer()).familias || []).find(x => x.id === id);
    if (!f) throw new ErrorProd2('Familia inexistente', 404);
    return f;
  }

  // Formato primero (sin SIGA), después existencia en SIGA y regla v2. SIGA caído → 503 antes de escribir.
  async function normalizar(entrada) {
    const previa = validarFamilia(entrada);
    let existentes;
    try { existentes = await plusEnSiga([previa.pluBase]); }
    catch (err) { console.error('[prod2] validando PLU base en SIGA:', err.message); throw sigaCaido(); }
    const codigos = (await store.leer()).codigos.map(c => c.plu);
    return validarFamilia(entrada, { plusValidos: existentes, plusV2: new Set([...plusV2(), ...codigos]) });
  }

  async function conCosteo(lista, conFuentes) {
    const plus = [...new Set(lista.map(f => f.pluBase))];
    const [costos, nombres] = await Promise.all([costosMP(plus), conFuentes ? nombresDe(plus) : new Map()]);
    return lista.map(f => ({
      ...f,
      costeo: costoFamilia(f, p => costos.get(p)),
      ...(conFuentes ? armarFuentes([f.pluBase], costos, nombres) : {}),
    }));
  }

  router.get(BASE, ruta(async () => conCosteo((await store.leer()).familias || [], false)));
  router.get(`${BASE}/:id`, ruta(async req => (await conCosteo([await familiaDe(req.params.id)], true))[0]));

  router.post(BASE, ruta(async req => {
    const { id, actualizado, ...entrada } = req.body || {};
    return store.guardar('familias', await normalizar(entrada));
  }));

  router.put(`${BASE}/:id`, ruta(async req => {
    const body = req.body || {};
    if (!body.actualizado) throw new ErrorProd2('Falta `actualizado` (la versión que editaste)', 400);
    const previa = ((await store.leer()).familias || []).find(f => f.id === req.params.id);
    return store.guardar('familias', conLegado(previa, await normalizar({ ...body, id: req.params.id })));
  }));

  // ponytail: chequeo de códigos y borrado no son atómicos; alcanza con un editor a la vez.
  router.delete(`${BASE}/:id`, ruta(async req => {
    const usan = (await store.leer()).codigos.filter(c => c.dueno && c.dueno.tipo === 'familia' && c.dueno.id === req.params.id).map(c => c.plu);
    if (usan.length) throw new ErrorProd2(`La usan los códigos ${usan.join(', ')}; sacalos antes de borrarla`, 409);
    await store.eliminar('familias', req.params.id, req.query.actualizado);
    return { ok: true };
  }));

  return router;
};
