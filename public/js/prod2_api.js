// Producción v2 · cliente de la API /api/precios/prod2/recetas. Todo error sale como ErrorApi con
// `status` (0 = sin conexión) y el texto de {error} que manda el backend.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const BASE = '/api/precios/prod2/recetas';
  const BASE_COD = '/api/precios/prod2/codigos';
  const BASE_FAM = '/api/precios/prod2/familias';
  const BASE_FAM_ETQ = '/api/precios/prod2/familias-etiquetado';
  const BASE_GEN = '/api/precios/prod2';
  const q = encodeURIComponent;

  class ErrorApi extends Error {
    constructor(mensaje, status) { super(mensaje); this.name = 'ErrorApi'; this.status = status; }
  }

  async function pedir(ruta, { method = 'GET', body } = {}, base = BASE) {
    let res;
    try {
      res = await fetch(base + ruta, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (_err) {
      throw new ErrorApi('No se pudo conectar con el servidor. Revisá tu conexión y reintentá.', 0);
    }
    const datos = await res.json().catch(() => null);
    if (!res.ok) throw new ErrorApi((datos && datos.error) || `Error ${res.status} del servidor`, res.status);
    if (method !== 'GET' && P.badge) P.badge.refrescar(); // un cambio puede mover estados: se actualiza el badge de la tab
    return datos;
  }

  // 409 por versión vieja (el backend dice "recargá") vs 409 por regla de negocio (receta usada por códigos).
  const esConflictoVersion = err => err.status === 409 && /recarg/i.test(err.message);

  function mensaje(err) {
    if (esConflictoVersion(err)) return 'La receta cambió mientras la editabas (otra persona la guardó). Se recargó la versión actual.';
    if (err.status === 503) return `SIGA no disponible: ${err.message}`;
    if (err.status === 500) return 'Error interno del servidor. Reintentá; si sigue, avisá a sistemas.';
    return err.message || 'Error inesperado';
  }

  function mensajeCodigo(err) {
    if (esConflictoVersion(err)) return 'El código cambió mientras lo editabas (otra persona lo guardó). Se recargó la lista.';
    return mensaje(err);
  }

  function mensajeFamilia(err) {
    if (esConflictoVersion(err)) return 'La familia cambió mientras la editabas (otra persona la guardó). Se recargó la versión actual.';
    return mensaje(err);
  }

  const crudFamilias = base => {
    const fam = (ruta, opciones) => pedir(ruta, opciones, base);
    return {
      listar: () => fam(''),
      leer: id => fam(`/${q(id)}`),
      crear: familia => fam('', { method: 'POST', body: familia }),
      guardar: (id, familia) => fam(`/${q(id)}`, { method: 'PUT', body: familia }),
      eliminar: (id, actualizado) => fam(`/${q(id)}?actualizado=${q(actualizado)}`, { method: 'DELETE' }),
    };
  };
  const familias = crudFamilias(BASE_FAM);
  const familiasEtiquetado = crudFamilias(BASE_FAM_ETQ);

  const cod = (ruta, opciones) => pedir(ruta, opciones, BASE_COD);
  const codigos = {
    listar: dueno => cod(`?dueno=${q(dueno)}`),
    crear: codigo => cod('', { method: 'POST', body: codigo }),
    guardar: (plu, codigo) => cod(`/${q(plu)}`, { method: 'PUT', body: codigo }),
    eliminar: (plu, actualizado) => cod(`/${q(plu)}?actualizado=${q(actualizado)}`, { method: 'DELETE' }),
    candidatos: plu => cod(`/candidatos/${q(plu)}`),
    formulaSiga: plu => cod(`/formula-siga/${q(plu)}`),
    masivo: cuerpo => cod('/insumos-masivo', { method: 'POST', body: cuerpo }),
  };

  const gen = (ruta, opciones) => pedir(ruta, opciones, BASE_GEN);
  const cuerpoV = actualizado => ({ method: 'POST', body: { actualizado } });
  const general = {
    listar: () => gen('/general'),
    alertas: () => gen('/alertas'),
    margenProduccion: (plu, margenProduccion, actualizado, forzar) => gen(`/codigos/${q(plu)}/margen-produccion`, { method: 'PUT', body: { margenProduccion, actualizado, ...(forzar ? { forzar: true } : {}) } }),
    descuento: (plu, descuentoPct, actualizado, forzar) => gen(`/codigos/${q(plu)}/descuento`, { method: 'PUT', body: { descuentoPct, actualizado, ...(forzar ? { forzar: true } : {}) } }),
    validarProduccion: (plu, actualizado) => gen(`/codigos/${q(plu)}/validar-produccion`, cuerpoV(actualizado)),
    igualarProduccion: (plu, actualizado) => gen(`/codigos/${q(plu)}/igualar-produccion`, cuerpoV(actualizado)),
    config: () => gen('/config'),
    guardarConfig: cuerpo => gen('/config', { method: 'PUT', body: cuerpo }),
  };

  P.api = {
    general,
    codigos,
    familias,
    familiasEtiquetado,
    mensajeCodigo,
    mensajeFamilia,
    listar: () => pedir(''),
    leer: id => pedir(`/${q(id)}`),
    crear: receta => pedir('', { method: 'POST', body: receta }),
    guardar: (id, receta) => pedir(`/${q(id)}`, { method: 'PUT', body: receta }),
    eliminar: (id, actualizado) => pedir(`/${q(id)}?actualizado=${q(actualizado)}`, { method: 'DELETE' }),
    // id 'nueva' = diff contra receta vacía. No escribe.
    // kg: kilos que representa la receta; el backend escala las cantidades (sin kg usa 1).
    importarSiga: (id, pluOrigen, kg) => pedir(`/${q(id)}/importar-siga`, { method: 'POST', body: { pluOrigen, kg } }),
    aplicarImportacion: (id, pluOrigen, expectedActualizado, kg) =>
      pedir(`/${q(id)}/aplicar-importacion`, { method: 'POST', body: { pluOrigen, expectedActualizado, kg } }),
    esConflictoVersion,
    mensaje,
  };
})();
