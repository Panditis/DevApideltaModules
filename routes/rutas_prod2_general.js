'use strict';
// Producción v2 › margen fijo, igualar a SIGA, validar, config de tolerancia, vista general y alertas.
// Se monta desde rutas_prod2.js con el mismo store (misma cola de escritura).
// Deps propias: preciosSiga(plus) → Map plu→PrecioVenta SIGA (sucursal 1, lista de venta); ivaVentaPct() → % global.
const express = require('express');
const { ErrorProd2 } = require('../lib/prod2_store');
const { costearCodigos } = require('../lib/prod2_costear');
const { precioDeVenta, margenParaPrecio, precioConLocales, margenProduccionParaPrecio, descuentoParaPrecio, descuentoValido, conIvaDe, costoDeVenta, factorUnidad, MARGEN_MIN } = require('../lib/prod2_precio');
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

function descuentoDe(v) {
  if (v === null) return null;
  if (!descuentoValido(v)) throw new ErrorProd2('descuentoPct: número entre 0 y menos de 100, o null', 400);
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
const techoA2 = n => Math.ceil(n * 100 - 1e-9) / 100; // hacia arriba: el descuento mínimo no debe pasarse de SIGA
// Descuento mínimo para no superar SIGA; SIGA ≥ precio sin descuento → 0. Sin SIGA o sin precio → null.
const descuentoMinDe = (precioSiga, precioSinDescuento) => {
  const d = descuentoParaPrecio(precioSiga, precioSinDescuento);
  return d == null ? null : Math.max(0, techoA2(d));
};

// Precio de producción de una fila de evaluar(). `preciosSiga` = Map plu→precio SIGA (base de las variantes).
// Minorista: cv × (1 + (mp+ml)/100) × IVA. Mayorista exclusivo: cv × (1 + mp/100) × IVA (sin locales ni descuento).
// Variante pack/bulto: precio = sin descuento × (1 − d/100); d null → precio null.
//   Sin descuento = baseVariante (precio final del minorista validado, o su SIGA). No usa su propio mp.
// `cambios` = valores a probar antes de guardar.
// Base de descuento de una variante pack/bulto: precio FINAL con IVA (Producción trabaja solo con valores finales),
// a centavos: el front parte del mismo número. Se compara directo contra el SIGA de la variante.
// Minorista validado con costo y mp → 'precio-minorista': r2(cv) × (1 + mp/100 + ml/100) × IVA, sigue su margen al leer.
// Si no → 'siga-minorista': SIGA del minorista tal cual; sin SIGA → null.
// La base sale por la unidad de venta del minorista (baseMinorista) y se pasa a la de la variante con
// factorUnidad antes de redondear (pesable: minorista por kg, pack/bulto por unidad). Factor null → base null.
function baseVariante(c, { filas, codigos, ivaPct, margenLocales }, preciosSiga) {
  const deMin = c.variante.deMinorista;
  const min = codigos.get(deMin);
  const f = min ? factorUnidad(c, min) : null;
  const conFactor = (exacta, extra) => ({
    precioSinDescuento: exacta == null || f == null ? null : redondear2(exacta * f),
    baseMinorista: r2(exacta), factorUnidad: f, ...extra,
  });
  const filaMin = filas.find(x => x.c.plu === deMin);
  const cvMin = filaMin ? r2(filaMin.costoVenta) : null; // el que muestra GET /general
  const mpMin = min ? min.margenProduccion : null;
  if (min && min.validadoProduccion?.fecha && Number.isFinite(cvMin) && Number.isFinite(mpMin)) {
    return conFactor(cvMin * (1 + mpMin / 100 + margenLocales / 100) * (1 + ivaPct / 100), { baseDescuento: 'precio-minorista', minoristaValidado: true });
  }
  const siga = preciosSiga.get(deMin) ?? null;
  return conFactor(siga, { baseDescuento: 'siga-minorista', minoristaValidado: false });
}

// Locales del código: el mayorista exclusivo no los lleva (las variantes tampoco, pero no usan margen propio).
const localesDe = (c, margenLocales) => (c.tipo === 'mayorista' ? 0 : margenLocales);
// IVA de Producción (tab Márgenes): el mayorista exclusivo va sin IVA (costo × (1 + margen)). Vista general sigue con conIvaDe.
const ivaProduccionDe = (c, ivaPct) => ({ ivaPct, conIva: c.tipo === 'mayorista' && !c.variante ? false : conIvaDe(c) });

function produccionDe({ c, costoVenta }, ev, preciosSiga, cambios = {}) {
  const { ivaPct, margenLocales } = ev;
  const conDescuento = !!c.variante; // solo pack/bulto llevan descuento
  const iva = ivaProduccionDe(c, ivaPct);
  if (!conDescuento) {
    // Minorista y mayorista exclusivo: margen directo; el exclusivo sin locales ni descuento (se ignora el guardado).
    const margenProduccion = ('margenProduccion' in cambios ? cambios.margenProduccion : c.margenProduccion) ?? null;
    const ml = localesDe(c, margenLocales);
    const precio = precioConLocales(costoVenta, margenProduccion, ml, iva);
    return { conDescuento, margenProduccion, descuentoPct: null, iva, margenLocales: ml, baseDescuento: null, precioSinDescuento: precio, precio };
  }
  const descuentoPct = ('descuentoPct' in cambios ? cambios.descuentoPct : c.descuentoPct) ?? null;
  const base = baseVariante(c, ev, preciosSiga);
  const { precioSinDescuento } = base;
  const precio = precioSinDescuento == null || !descuentoValido(descuentoPct) ? null : precioSinDescuento * (1 - descuentoPct / 100);
  return { conDescuento, margenProduccion: null, descuentoPct, iva, margenLocales: 0, ...base, precio };
}

// PLUs de SIGA que necesita produccionDe para un código (la variante, además, el de su minorista).
const plusDe = c => (c.variante ? [c.plu, c.variante.deMinorista] : [c.plu]);
const sinPrecioMinorista = c => new ErrorProd2(`El minorista ${c.variante.deMinorista} no tiene precio en SIGA`, 400);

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
    return { filas, ivaPct, tolerancia, redondeo, margenLocales, recetas, familias, codigos };
  }

  async function codigoDe(plu) {
    const datos = await store.leer();
    const c = datos.codigos.find(x => x.plu === String(plu));
    if (!c) throw new ErrorProd2('Código inexistente', 404);
    return { datos, c };
  }

  // Guarda solo campos de E4 sobre el código tal cual está (sin validarCodigo: no cambia nada más). 409 por versión.
  const guardarCampos = (c, actualizado, campos) => store.guardar('codigos', { ...c, ...campos, actualizado });

  // Precios SIGA para escribir: caído → 503.
  async function preciosSigaExigidos(plus) {
    try { return await preciosSiga(plus); }
    catch (err) { console.error('[prod2] precio SIGA:', err.message); throw sigaCaido(); }
  }

  // Precio SIGA de un PLU para escribir: caído → 503, sin precio → 400. `precios` ya leídos, opcional.
  async function precioSigaExigido(plu, precios) {
    const precio = (precios || await preciosSigaExigidos([plu])).get(plu);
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
    if (c.variante) throw new ErrorProd2(`Usa el margen del minorista ${c.variante.deMinorista}`, 400);
    if (margenProduccion != null && req.body.forzar !== true) {
      const ev = await evaluar(datos);
      const fila = ev.filas.find(f => f.c.plu === c.plu);
      const { precios } = await preciosDe([c.plu]);
      const p = produccionDe(fila, ev, precios, { margenProduccion });
      const precioSiga = precios.get(c.plu);
      if (precioSiga != null && p.precio != null && p.precio > precioSiga + TOLERANCIA_SIGA) {
        const max = pisoA2(margenProduccionParaPrecio(precioSiga, fila.costoVenta, p.margenLocales, p.iva));
        throw new ErrorProd2(`Con ese margen el precio supera el de SIGA ($ ${precioSiga}). Máximo: ${max} %`, 400);
      }
    }
    return guardarCampos(c, actualizado, { margenProduccion });
  }));

  // Descuento de variantes pack/bulto (tab Márgenes): mismo chequeo vs SIGA que el margen de producción, con `forzar`.
  router.put(`${BASE}/codigos/:plu/descuento`, ruta(async req => {
    const actualizado = exigirVersion(req.body);
    if (!('descuentoPct' in req.body)) throw new ErrorProd2('Falta descuentoPct', 400);
    const descuentoPct = descuentoDe(req.body.descuentoPct);
    const { datos, c } = await codigoDe(req.params.plu);
    if (c.tipo !== 'mayorista') throw new ErrorProd2('El descuento es solo para códigos mayoristas', 400);
    if (!c.variante) throw new ErrorProd2('El mayorista exclusivo no lleva descuento: usá el margen', 400);
    if (descuentoPct != null && req.body.forzar !== true) {
      const ev = await evaluar(datos);
      const { precios } = await preciosDe(plusDe(c));
      const p = produccionDe(ev.filas.find(f => f.c.plu === c.plu), ev, precios, { descuentoPct });
      const precioSiga = precios.get(c.plu);
      if (precioSiga != null && p.precio != null && p.precio > precioSiga + TOLERANCIA_SIGA) {
        throw new ErrorProd2(`Con ese descuento el precio supera el de SIGA ($ ${precioSiga}). Descuento mínimo: ${descuentoMinDe(precioSiga, p.precioSinDescuento)} %`, 400);
      }
    }
    return guardarCampos(c, actualizado, { descuentoPct });
  }));

  // Minorista y mayorista exclusivo: calcula el margen de producción. Variante pack/bulto: calcula el descuento.
  router.post(`${BASE}/codigos/:plu/igualar-produccion`, ruta(async req => {
    const actualizado = exigirVersion(req.body);
    const { datos, c } = await codigoDe(req.params.plu);
    const ev = await evaluar(datos);
    const { ivaPct, margenLocales } = ev;
    const fila = ev.filas.find(f => f.c.plu === c.plu);
    if (c.variante) {
      // La variante no usa su costo: su base es baseVariante (precio del minorista validado o su SIGA).
      const precios = await preciosSigaExigidos(plusDe(c));
      const p = produccionDe(fila, ev, precios);
      if (p.precioSinDescuento == null) throw sinPrecioMinorista(c);
      const precio = await precioSigaExigido(c.plu, precios);
      const descuentoPct = descuentoParaPrecio(precio, p.precioSinDescuento);
      if (descuentoPct < 0) {
        const pista = p.minoristaValidado ? `subí el margen de producción del minorista ${c.variante.deMinorista}` : `revisá el precio del minorista ${c.variante.deMinorista} en SIGA`;
        throw new ErrorProd2(`El precio de SIGA ($ ${precio}) supera el precio sin descuento ($ ${r2(p.precioSinDescuento)}): ${pista}`, 400);
      }
      if (!descuentoValido(descuentoPct)) throw new ErrorProd2('Con el precio de SIGA el descuento quedaría en 100 % o más', 400);
      return guardarCampos(c, actualizado, { descuentoPct });
    }
    if (fila.costoVenta == null) throw new ErrorProd2('Falta costo: completá los costos antes de igualar a SIGA', 400);
    const precio = await precioSigaExigido(c.plu);
    const margenProduccion = margenProduccionParaPrecio(precio, fila.costoVenta, localesDe(c, margenLocales), ivaProduccionDe(c, ivaPct));
    if (margenProduccion == null) throw new ErrorProd2('Con el precio de SIGA el margen de producción quedaría en -100 % o menos', 400);
    return guardarCampos(c, actualizado, { margenProduccion });
  }));

  // Snapshot del tab Márgenes; independiente del `validado` de Vista general.
  router.post(`${BASE}/codigos/:plu/validar-produccion`, ruta(async req => {
    const actualizado = exigirVersion(req.body);
    const { datos, c } = await codigoDe(req.params.plu);
    const ev = await evaluar(datos);
    const fila = ev.filas.find(f => f.c.plu === c.plu);
    let precios = new Map(), sigaDisponible = true;
    if (c.variante) ({ precios, sigaDisponible } = await preciosDe(plusDe(c)));
    else if (fila.costoVenta == null) throw new ErrorProd2('Falta costo: no se puede validar', 400);
    const p = produccionDe(fila, ev, precios);
    if (c.variante && p.precioSinDescuento == null) throw sigaDisponible ? sinPrecioMinorista(c) : sigaCaido();
    if (!c.variante && p.margenProduccion == null) throw new ErrorProd2('Definí el margen de producción antes de validar', 400);
    if (p.conDescuento && p.descuentoPct == null) throw new ErrorProd2('Definí el descuento antes de validar', 400);
    // Variante: margenProduccion null y margenLocales 0, suma la base (precioSinDescuento) y descuentoPct. Exclusivo: locales 0.
    const validadoProduccion = {
      costo: r2(fila.costoVenta), margenProduccion: p.margenProduccion, margenLocales: p.margenLocales, precio: r2(p.precio),
      ...(p.conDescuento ? { precioSinDescuento: r2(p.precioSinDescuento), descuentoPct: p.descuentoPct } : {}), fecha: new Date().toISOString(),
    };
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
    const ev = await evaluar(await store.leer());
    const { filas, ivaPct, tolerancia, redondeo, margenLocales, recetas, familias } = ev;
    const { precios, sigaDisponible } = await preciosDe([...new Set(filas.flatMap(f => plusDe(f.c)))]);
    const duenoDe = d => {
      const e = d && (d.tipo === 'receta' ? recetas : familias).get(d.id);
      return d ? { tipo: d.tipo, id: d.id, nombre: e ? e.nombre : null } : null;
    };
    const codigos = filas.map(fila => {
      const { c, costo, costoVenta, precio, estado, motivos } = fila;
      const precioSiga = precios.get(c.plu) ?? null;
      const p = produccionDe(fila, ev, precios);
      return {
        plu: c.plu, nombre: c.nombre, dueno: duenoDe(c.dueno), tipo: c.tipo, variante: c.variante || null,
        costo, venta: c.venta, kgMP: c.kgMP ?? null, costoVenta: r2(costoVenta), fuente: c.fuente, margenPct: c.margenPct, precioVenta: r2(precio), conIva: conIvaDe(c),
        precioSiga, estado, motivos,
        margenProduccion: c.margenProduccion ?? null,
        margenProduccionEfectivo: p.margenProduccion,
        descuentoPct: p.descuentoPct,
        margenLocales: p.margenLocales, // efectivo: 0 en mayoristas
        baseDescuento: p.baseDescuento, // 'precio-minorista' | 'siga-minorista' | null (minorista y exclusivo)
        minoristaValidado: c.variante ? p.minoristaValidado : null,
        factorUnidad: c.variante ? p.factorUnidad : null, // base del minorista → unidad de la variante
        baseMinorista: c.variante ? p.baseMinorista : null, // base sin convertir, por la unidad de venta del minorista
        precioSinDescuento: p.conDescuento ? r2(p.precioSinDescuento) : null,
        precioProduccion: r2(p.precio),
        margenProduccionMax: p.conDescuento ? null : pisoA2(margenProduccionParaPrecio(precioSiga, costoVenta, p.margenLocales, p.iva)),
        descuentoMin: p.conDescuento ? descuentoMinDe(precioSiga, p.precioSinDescuento) : null,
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
