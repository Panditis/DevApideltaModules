'use strict';
// Producción v2 › margen fijo, igualar a SIGA, validar, config de tolerancia, vista general y alertas.
// Se monta desde rutas_prod2.js con el mismo store (misma cola de escritura).
// Deps propias: preciosSiga(plus) → Map plu→PrecioVenta SIGA (sucursal 1, lista de venta); ivaVentaPct() → % global.
const express = require('express');
const { ErrorProd2 } = require('../lib/prod2_store');
const { costearCodigos } = require('../lib/prod2_costear');
const { precioDeVenta, margenParaPrecio, conIvaDe, costoDeVenta, MARGEN_MIN } = require('../lib/prod2_precio');
const { componentesDe, snapshotValidado, estadoDe } = require('../lib/prod2_revision');
const { redondear2 } = require('../lib/precios_costeo');
const { redondearMultiplo } = require('../lib/precios_esquema');

const BASE = '/api/precios/prod2';
const r2 = n => (n == null ? null : redondear2(n));

function margenDe(v) {
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || !(v > MARGEN_MIN)) throw new ErrorProd2('margenPct: número mayor a -100, o null', 400);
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

// Defaults para archivos guardados antes de que existiera el campo.
const configDe = datos => ({ tolerancia: 3, redondeo: 50, ...(datos.config || {}) });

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
    const { tolerancia, redondeo } = configDe(datos);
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
    return { filas, ivaPct, tolerancia, redondeo, recetas, familias };
  }

  async function codigoDe(plu) {
    const datos = await store.leer();
    const c = datos.codigos.find(x => x.plu === String(plu));
    if (!c) throw new ErrorProd2('Código inexistente', 404);
    return { datos, c };
  }

  // Guarda solo campos de E4 sobre el código tal cual está (sin validarCodigo: no cambia nada más). 409 por versión.
  const guardarCampos = (c, actualizado, campos) => store.guardar('codigos', { ...c, ...campos, actualizado });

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
    let precios;
    try { precios = await preciosSiga([c.plu]); }
    catch (err) { console.error('[prod2] precio SIGA:', err.message); throw sigaCaido(); }
    const precio = precios.get(c.plu);
    if (precio == null) throw new ErrorProd2(`El PLU ${c.plu} no tiene precio de venta en SIGA`, 400);
    const margenPct = margenParaPrecio(precio, fila.costoVenta, { ivaPct: ivaVentaPct(), conIva: conIvaDe(c) }); // SIGA: pesable con precio por kg
    if (margenPct == null) throw new ErrorProd2('Con el precio de SIGA el margen quedaría en -100 % o menos', 400);
    return guardarCampos(c, actualizado, { margenPct });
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

  router.get(`${BASE}/config`, ruta(async () => { const { tolerancia, redondeo } = configDe(await store.leer()); return { tolerancia, redondeo }; }));
  router.put(`${BASE}/config`, ruta(async req => {
    const body = req.body || {};
    if (!('tolerancia' in body) && !('redondeo' in body)) throw new ErrorProd2('Falta tolerancia o redondeo', 400);
    const cambios = {
      ...('tolerancia' in body && { tolerancia: toleranciaDe(body.tolerancia) }),
      ...('redondeo' in body && { redondeo: redondeoDe(body.redondeo) }),
    };
    const { tolerancia, redondeo } = configDe({ config: await store.guardarConfig(cambios) });
    return { tolerancia, redondeo };
  }));

  // Al leer, SIGA caído no rompe: precioSiga null.
  async function preciosDe(plus) {
    try { return { precios: await preciosSiga(plus), sigaDisponible: true }; }
    catch (err) { console.error('[prod2] precios SIGA (general):', err.message); return { precios: new Map(), sigaDisponible: false }; }
  }

  router.get(`${BASE}/general`, ruta(async () => {
    const { filas, ivaPct, tolerancia, redondeo, recetas, familias } = await evaluar(await store.leer());
    const { precios, sigaDisponible } = await preciosDe(filas.map(f => f.c.plu));
    const duenoDe = d => {
      const e = d && (d.tipo === 'receta' ? recetas : familias).get(d.id);
      return d ? { tipo: d.tipo, id: d.id, nombre: e ? e.nombre : null } : null;
    };
    const codigos = filas.map(({ c, costo, costoVenta, precio, estado, motivos }) => ({
      plu: c.plu, nombre: c.nombre, dueno: duenoDe(c.dueno), tipo: c.tipo, variante: c.variante || null,
      costo, venta: c.venta, costoVenta: r2(costoVenta), fuente: c.fuente, margenPct: c.margenPct, precioVenta: r2(precio), conIva: conIvaDe(c),
      precioSiga: precios.get(c.plu) ?? null, estado, motivos,
      validado: c.validado ? { fecha: c.validado.fecha, precio: c.validado.precio } : null,
      actualizado: c.actualizado,
    }));
    return { tolerancia, redondeo, ivaPct, sigaDisponible, codigos };
  }));

  router.get(`${BASE}/alertas`, ruta(async () => {
    const { filas, tolerancia } = await evaluar(await store.leer());
    const cuenta = e => filas.filter(f => f.estado === e).length;
    return { aRevisar: cuenta('a-revisar'), sinMargen: cuenta('sin-margen'), tolerancia };
  }));

  return router;
};
