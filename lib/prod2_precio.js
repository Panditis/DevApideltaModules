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

module.exports = { precioDeVenta, margenParaPrecio, conIvaDe, MARGEN_MIN };
