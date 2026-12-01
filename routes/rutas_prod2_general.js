'use strict';
// Producción v2 › margen fijo, igualar a SIGA, validar, config de tolerancia, vista general y alertas.
// Se monta desde rutas_prod2.js con el mismo store (misma cola de escritura).
// Deps propias: preciosSiga(plus) → Map plu→PrecioVenta SIGA (sucursal 1, lista de venta); ivaVentaPct() → % global.
const express = require('express');
const { ErrorProd2 } = require('../lib/prod2_store');
const { costearCodigos } = require('../lib/prod2_costear');
const { precioDeVenta, margenParaPrecio, precioConLocales, margenProduccionParaPrecio, conIvaDe, costoDeVenta, MARGEN_MIN } = require('../lib/prod2_precio');
const { componentesDe, snapshotValidado, estadoDe } = require('../lib/prod2_revision');
const { redondear2 } = require('../lib/precios_costeo');
const { redondearMultiplo } = require('../lib/precios_esquema');

const BASE = '/api/precios/prod2';
const r2 = n => (n == null ? null : redondear2(n));

function margenDe(v, campo = 'margenPct') {
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || !(v > MARGEN_MIN)) throw new ErrorProd2(`${campo}: número mayor a -100, o null`, 400);
  return v;
}

function toleranciaDe(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) throw new ErrorProd2('tolerancia: número entre 0 y 100', 400);
  return v;
}

function redondeoDe(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100000) throw new ErrorProd2('redondeo: número entre 0 y 100000', 400);
  return v;
}

function margenLocalesDe(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1000) throw new ErrorProd2('margenLocales: número entre 0 y 1000', 400);
  return v;
}

// Defaults para archivos guardados antes de que existiera el campo.
const configDe = datos => ({ tolerancia: 3, redondeo: 50, margenLocales: 25, ...(datos.config || {}) });
const configPublica = ({ tolerancia, redondeo, margenLocales }) => ({ tolerancia, redondeo, margenLocales });
const TOLERANCIA_SIGA = 0.005;
const pisoA2 = n => (n == null ? null : Math.floor(n * 100 + 1e-9) / 100); // hacia abajo: el máximo no debe pasarse de SIGA

const exigirVersion = body => {
  if (!body || !body.actualizado) throw new ErrorProd2('Falta `actualizado` (la versión que editaste)', 400);
  return body.actualizado;
};

module.exports = function crearRutasGeneral({ store, costosMP, costeoFraccionado = () => ({}), nombresDe, preciosSiga, ivaVentaPct, ruta, sigaCaido }) {
  const router = express.Router();

  // Una pasada: costeo masivo + componentes + estado por código.
  async function evaluar(datos) {
    const { lista, costos, recetas, familias } = await costearCodigos(datos, { costosMP, nombresDe, cf: costeoFraccionado() });
    const ivaPct = ivaVentaPct();
    const { tolerancia, redondeo, margenLocales } = configDe(datos);
    const codigos = new Map(datos.codigos.map(c => [c.plu, c]));
    const filas = lista.map(c => {
      const costo = c.costeo.costo;
      const componentes = componentesDe(c, { recetas, familias, codigos }, { entradaDe: p => costos.get(p) });
      // Estado y snapshot siguen con el costo del código; el precio sale del costo de venta (por kg o por presentación).
      const costoVenta = costoDeVenta(c, costo, c.variante ? (codigos.get(c.variante.deMinorista) || {}).kgMP : null);
      const exacto = precioDeVenta(costoVenta, c.margenPct, { ivaPct, conIva: conIvaDe(c) });
      const precio = exacto == null ? null : redondearMultiplo(exacto, redondeo);
      return { c, costo, costoVenta, componentes, precio, ...estadoDe({ costo, margenPct: c.margenPct, componentes, validado: c.validado || null, tolerancia }) };
    });
    return { filas, ivaPct, tolerancia, redondeo, margenLocales, recetas, familias };
  }

  async function codigoDe(plu) {
    const datos = await store.leer();
    const c = datos.codigos.find(x => x.plu === String(plu));
    if (!c) throw new ErrorProd2('Código inexistente', 404);
    return { datos, c };
  }

  // Guarda solo campos de E4 sobre el código tal cual está (sin validarCodigo: no cambia nada más). 409 por versión.
  const guardarCampos = (c, actualizado, campos) => store.guardar('codigos', { ...c, ...campos, actualizado });

  // Precio SIGA de un PLU para escribir: caído → 503, sin precio → 400.
  async function precioSigaExigido(plu) {
    let precios;
    try { precios = await preciosSiga([plu]); }
    catch (err) { console.error('[prod2] precio SIGA:', err.message); throw sigaCaido(); }
    const precio = precios.get(plu);
    if (precio == null) throw new ErrorProd2(`El PLU ${plu} no tiene precio de venta en SIGA`, 400);
    return precio;
  }

  router.put(`${BASE}/codigos/:plu/margen`, ruta(async req => {
    const actualizado = exigirVersion(req.body);
    if (!('margenPct' in req.body)) throw new ErrorProd2('Falta margenPct', 400);
    const margenPct = margenDe(req.body.margenPct);
    const { c } = await codigoDe(req.params.plu);
    return guardarCampos(c, actualizado, { margenPct });
  }));

  router.post(`${BASE}/codigos/:plu/igualar-siga`, ruta(async req => {
    const actualizado = exigirVersion(req.body);
    const { datos, c } = await codigoDe(req.params.plu);
    const fila = (await evaluar(datos)).filas.find(f => f.c.plu === c.plu);
    if (fila.costoVenta == null) throw new ErrorProd2('Falta costo: completá los costos antes de igualar a SIGA', 400);
    const precio = await precioSigaExigido(c.plu);
    const margenPct = margenParaPrecio(precio, fila.costoVenta, { ivaPct: ivaVentaPct(), conIva: conIvaDe(c) }); // SIGA: pesable con precio por kg
    if (margenPct == null) throw new ErrorProd2('Con el precio de SIGA el margen quedaría en -100 % o menos', 400);
    return guardarCampos(c, actualizado, { margenPct });
  }));

  // Margen de producción (tab Márgenes): el precio con locales no puede superar el de SIGA, salvo `forzar: true`.
  // SIGA caído o sin precio → se guarda igual. No toca validadoProduccion (el front compara contra él).
  router.put(`${BASE}/codigos/:plu/margen-produccion`, ruta(async req => {
    const actualizado = exigirVersion(req.body);
    if (!('margenProduccion' in req.body)) throw new ErrorProd2('Falta margenProduccion', 400);
    const margenProduccion = margenDe(req.body.margenProduccion, 'margenProduccion');
    const { datos, c } = await codigoDe(req.params.plu);
    if (margenProduccion != null && req.body.forzar !== true) {
      const { filas, ivaPct, margenLocales } = await evaluar(datos);
      const fila = filas.find(f => f.c.plu === c.plu);
      const precioSiga = (await preciosDe([c.plu])).precios.get(c.plu);
      const iva = { ivaPct, conIva: conIvaDe(c) };
      const precio = precioConLocales(fila.costoVenta, margenProduccion, margenLocales, iva);
      if (precioSiga != null && precio != null && precio > precioSiga + TOLERANCIA_SIGA) {
        const max = pisoA2(margenProduccionParaPrecio(precioSiga, fila.costoVenta, margenLocales, iva));
        throw new ErrorProd2(`Con ese margen el precio supera el de SIGA ($ ${precioSiga}). Máximo: ${max} %`, 400);
      }
    }
    return guardarCampos(c, actualizado, { margenProduccion });
  }));

  router.post(`${BASE}/codigos/:plu/igualar-produccion`, ruta(async req => {
    const actualizado = exigirVersion(req.body);
    const { datos, c } = await codigoDe(req.params.plu);
    const { filas, ivaPct, margenLocales } = await evaluar(datos);
    const fila = filas.find(f => f.c.plu === c.plu);
    if (fila.costoVenta == null) throw new ErrorProd2('Falta costo: completá los costos antes de igualar a SIGA', 400);
    const precio = await precioSigaExigido(c.plu);
    const margenProduccion = margenProduccionParaPrecio(precio, fila.costoVenta, margenLocales, { ivaPct, conIva: conIvaDe(c) });
    if (margenProduccion == null) throw new ErrorProd2('Con el precio de SIGA el margen de producción quedaría en -100 % o menos', 400);
    return guardarCampos(c, actualizado, { margenProduccion });
  }));

  // Snapshot del tab Márgenes; independiente del `validado` de Vista general.
  router.post(`${BASE}/codigos/:plu/validar-produccion`, ruta(async req => {
    const actualizado = exigirVersion(req.body);
    const { datos, c } = await codigoDe(req.params.plu);
    const { filas, ivaPct, margenLocales } = await evaluar(datos);
    const fila = filas.find(f => f.c.plu === c.plu);
    if (fila.costoVenta == null) throw new ErrorProd2('Falta costo: no se puede validar', 400);
    if (c.margenProduccion == null) throw new ErrorProd2('Definí el margen de producción antes de validar', 400);
    const precio = precioConLocales(fila.costoVenta, c.margenProduccion, margenLocales, { ivaPct, conIva: conIvaDe(c) });
    const validadoProduccion = { costo: r2(fila.costoVenta), margenProduccion: c.margenProduccion, margenLocales, precio: r2(precio), fecha: new Date().toISOString() };
    return guardarCampos(c, actualizado, { validadoProduccion });
  }));

  router.post(`${BASE}/codigos/:plu/validar`, ruta(async req => {
    const actualizado = exigirVersion(req.body);
    const { datos, c } = await codigoDe(req.params.plu);
    const fila = (await evaluar(datos)).filas.find(f => f.c.plu === c.plu);
    if (fila.costoVenta == null) throw new ErrorProd2('Falta costo: no se puede validar', 400);
    if (c.margenPct == null) throw new ErrorProd2('Definí el margen antes de validar', 400);
    const validado = snapshotValidado({ costo: fila.costo, componentes: fila.componentes, precio: r2(fila.precio), fecha: new Date().toISOString() });
    return guardarCampos(c, actualizado, { validado });
  }));

  router.get(`${BASE}/config`, ruta(async () => configPublica(configDe(await store.leer()))));
  router.put(`${BASE}/config`, ruta(async req => {
    const body = req.body || {};
    if (!['tolerancia', 'redondeo', 'margenLocales'].some(k => k in body)) throw new ErrorProd2('Falta tolerancia, redondeo o margenLocales', 400);
    const cambios = {
      ...('tolerancia' in body && { tolerancia: toleranciaDe(body.tolerancia) }),
      ...('redondeo' in body && { redondeo: redondeoDe(body.redondeo) }),
      ...('margenLocales' in body && { margenLocales: margenLocalesDe(body.margenLocales) }),
    };
    return configPublica(configDe({ config: await store.guardarConfig(cambios) }));
  }));

  // Al leer, SIGA caído no rompe: precioSiga null.
  async function preciosDe(plus) {
    try { return { precios: await preciosSiga(plus), sigaDisponible: true }; }
    catch (err) { console.error('[prod2] precios SIGA (general):', err.message); return { precios: new Map(), sigaDisponible: false }; }
  }

  router.get(`${BASE}/general`, ruta(async () => {
    const { filas, ivaPct, tolerancia, redondeo, margenLocales, recetas, familias } = await evaluar(await store.leer());
    const { precios, sigaDisponible } = await preciosDe(filas.map(f => f.c.plu));
    const duenoDe = d => {
      const e = d && (d.tipo === 'receta' ? recetas : familias).get(d.id);
      return d ? { tipo: d.tipo, id: d.id, nombre: e ? e.nombre : null } : null;
    };
    const codigos = filas.map(({ c, costo, costoVenta, precio, estado, motivos }) => {
      const precioSiga = precios.get(c.plu) ?? null;
      const iva = { ivaPct, conIva: conIvaDe(c) };
      const margenProduccion = c.margenProduccion ?? null;
      return {
        plu: c.plu, nombre: c.nombre, dueno: duenoDe(c.dueno), tipo: c.tipo, variante: c.variante || null,
        costo, venta: c.venta, costoVenta: r2(costoVenta), fuente: c.fuente, margenPct: c.margenPct, precioVenta: r2(precio), conIva: conIvaDe(c),
        precioSiga, estado, motivos,
        margenProduccion,
        precioProduccion: r2(precioConLocales(costoVenta, margenProduccion, margenLocales, iva)),
        margenProduccionMax: pisoA2(margenProduccionParaPrecio(precioSiga, costoVenta, margenLocales, iva)),
        validado: c.validado ? { fecha: c.validado.fecha, precio: c.validado.precio } : null,
        validadoProduccion: c.validadoProduccion || null,
        actualizado: c.actualizado,
      };
    });
    return { tolerancia, redondeo, margenLocales, ivaPct, sigaDisponible, codigos };
  }));

  router.get(`${BASE}/alertas`, ruta(async () => {
    const { filas, tolerancia } = await evaluar(await store.leer());
    const cuenta = e => filas.filter(f => f.estado === e).length;
    return { aRevisar: cuenta('a-revisar'), sinMargen: cuenta('sin-margen'), tolerancia };
  }));

  return router;
};
