'use strict';
// Precio de venta de Producción v2 (puro). Margen SOBRE COSTO: neto = costo × (1 + m/100); m > −100.
// Convención de IVA (igual que muestra SIGA): minorista y mayorista exclusivo → precio CON IVA;
// variantes bulto/pack → precio SIN IVA (SIGA guarda el mayorista pack/bulto sin IVA).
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

// Precio con margen de producción + margen de locales (sumados sobre el costo de venta). Sin redondeo comercial.
function precioConLocales(costoVenta, margenProduccion, margenLocales, { ivaPct = 0, conIva = false } = {}) {
  if (!num(costoVenta) || costoVenta < 0 || !num(margenProduccion) || !num(margenLocales)) return null;
  const factor = 1 + margenProduccion / 100 + margenLocales / 100;
  if (!(factor > 0)) return null;
  return costoVenta * factor * (conIva ? 1 + ivaPct / 100 : 1);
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

module.exports = { precioDeVenta, margenParaPrecio, precioConLocales, margenProduccionParaPrecio, conIvaDe, ventaDe, costoDeVenta, MARGEN_MIN };
