'use strict';
// Precio de venta de Producción v2 (puro). Margen SOBRE COSTO: neto = costo × (1 + m/100); m > −100.
// IVA: solo Vista general legado (precioDeVenta/margenParaPrecio con conIvaDe). Producción (tab Márgenes) va sin IVA;
// las variantes pack/bulto parten del precio de Producción del minorista (baseVariante en rutas_prod2_general.js).
// ponytail: conIvaDe sigue en false para variantes solo por el margenPct legado de Vista general; unificar si se usa.
// ponytail: sin gastos de venta ni extras de minorista del esquema; sumarlos si el usuario los quiere en v2.
// Sin redondeo: el cálculo intermedio va exacto; redondear2 solo al presentar.
const MARGEN_MIN = -100;
const num = v => typeof v === 'number' && Number.isFinite(v);

const conIvaDe = codigo => !codigo.variante;

function precioDeVenta(costo, margenPct, { ivaPct = 0, conIva = false } = {}) {
  if (!num(costo) || costo < 0 || !num(margenPct) || !(margenPct > MARGEN_MIN)) return null;
  return costo * (1 + margenPct / 100) * (conIva ? 1 + ivaPct / 100 : 1);
}

function margenParaPrecio(precioFinal, costo, { ivaPct = 0, conIva = false } = {}) {
  if (!num(precioFinal) || !num(costo) || !(costo > 0)) return null;
  const neto = conIva ? precioFinal / (1 + ivaPct / 100) : precioFinal;
  const m = (neto / costo - 1) * 100;
  return m > MARGEN_MIN ? m : null;
}

// Descuento de mayoristas sobre el precio minorista: 0 ≤ d < 100.
const descuentoValido = d => num(d) && d >= 0 && d < 100;

// Precio con margen de producción + margen de locales (sumados sobre el costo de venta), menos el descuento (mayoristas).
// descuentoPct null o fuera de rango → null (sin definir, igual que el margen). Sin redondeo comercial.
function precioConLocales(costoVenta, margenProduccion, margenLocales, { ivaPct = 0, conIva = false, descuentoPct = 0 } = {}) {
  if (!num(costoVenta) || costoVenta < 0 || !num(margenProduccion) || !num(margenLocales) || !descuentoValido(descuentoPct)) return null;
  const factor = 1 + margenProduccion / 100 + margenLocales / 100;
  if (!(factor > 0)) return null;
  return costoVenta * factor * (conIva ? 1 + ivaPct / 100 : 1) * (1 - descuentoPct / 100);
}

// Inverso: descuento que lleva el precio sin descuento a precioSiga. Puede dar < 0 (SIGA más caro): lo decide quien llama.
function descuentoParaPrecio(precioSiga, precioSinDescuento) {
  if (!num(precioSiga) || !num(precioSinDescuento) || !(precioSinDescuento > 0)) return null;
  return (1 - precioSiga / precioSinDescuento) * 100;
}

// Inverso: margen de producción que da `precio` con el margen de locales dado.
function margenProduccionParaPrecio(precio, costoVenta, margenLocales, { ivaPct = 0, conIva = false } = {}) {
  if (!num(margenLocales)) return null;
  const total = margenParaPrecio(precio, costoVenta, { ivaPct, conIva });
  if (total == null) return null;
  const mp = total - margenLocales;
  return mp > MARGEN_MIN ? mp : null;
}

// Códigos guardados antes del campo `venta` → 'presentacion'.
const ventaDe = codigo => (codigo.venta === 'kg' ? 'kg' : 'presentacion');

// Costo sobre el que se pone el precio: por presentación = costo del código; por kg = costo ÷ kgMP
// (variante: su costo es el del minorista, así que divide por el kgMP del minorista). Sin kgMP > 0 o sin costo → null.
function costoDeVenta(codigo, costo, kgMPMinorista) {
  if (!num(costo)) return null;
  if (ventaDe(codigo) === 'presentacion') return costo;
  const kg = codigo.variante ? kgMPMinorista : codigo.kgMP;
  return num(kg) && kg > 0 ? costo / kg : null;
}

// Pasa la base del minorista (por su unidad de venta) a la unidad de venta de la variante.
// Minorista por kg y variante por unidad (la presentación del minorista) → × kgMP; al revés → ÷ kgMP; iguales → 1.
// Si hace falta kgMP y no es > 0 → null.
function factorUnidad(variante, minorista) {
  const vMin = ventaDe(minorista), vVar = ventaDe(variante);
  if (vMin === vVar) return 1;
  const kg = minorista.kgMP;
  if (!num(kg) || !(kg > 0)) return null;
  return vMin === 'kg' ? kg : 1 / kg;
}

module.exports = { precioDeVenta, margenParaPrecio, precioConLocales, margenProduccionParaPrecio, descuentoParaPrecio, descuentoValido, conIvaDe, ventaDe, costoDeVenta, factorUnidad, MARGEN_MIN };
