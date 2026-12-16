'use strict';
// Producción v2 › familias de Solo etiquetado (/api/precios/prod2/familias-etiquetado).
// Se monta desde rutas_prod2.js con el mismo store (misma cola de escritura). Sin SIGA: solo nombre y costos extra $/unid.
const express = require('express');
const { ErrorProd2 } = require('../lib/prod2_store');
const { validarFamiliaEtiquetado } = require('../lib/prod2_modelo');
const { sumaConceptos } = require('../lib/prod2_costeo');

const BASE = '/api/precios/prod2/familias-etiquetado';

const usanDe = (datos, id) => datos.codigos.filter(c => c.dueno && c.dueno.tipo === 'etiquetado' && c.dueno.id === id).map(c => c.plu);

module.exports = function crearRutasFamiliasEtiquetado({ store, ruta }) {
  const router = express.Router();

  const conResumen = (datos, f) => ({ ...f, extrasUnid: sumaConceptos(f.costosExtra), cantCodigos: usanDe(datos, f.id).length });

  router.get(BASE, ruta(async () => {
    const datos = await store.leer();
    return datos.familiasEtiquetado.map(f => conResumen(datos, f));
  }));

  router.get(`${BASE}/:id`, ruta(async req => {
    const datos = await store.leer();
    const f = datos.familiasEtiquetado.find(x => x.id === req.params.id);
    if (!f) throw new ErrorProd2('Familia inexistente', 404);
    return conResumen(datos, f);
  }));

  router.post(BASE, ruta(async req => {
    const { id, actualizado, ...entrada } = req.body || {};
    return store.guardar('familiasEtiquetado', validarFamiliaEtiquetado(entrada));
  }));

  router.put(`${BASE}/:id`, ruta(async req => {
    const body = req.body || {};
    if (!body.actualizado) throw new ErrorProd2('Falta `actualizado` (la versión que editaste)', 400);
    return store.guardar('familiasEtiquetado', validarFamiliaEtiquetado({ ...body, id: req.params.id }));
  }));

  // ponytail: chequeo de códigos y borrado no son atómicos; alcanza con un editor a la vez.
  router.delete(`${BASE}/:id`, ruta(async req => {
    const usan = usanDe(await store.leer(), req.params.id);
    if (usan.length) throw new ErrorProd2(`La usan los códigos ${usan.join(', ')}; sacalos antes de borrarla`, 409);
    await store.eliminar('familiasEtiquetado', req.params.id, req.query.actualizado);
    return { ok: true };
  }));

  return router;
};
