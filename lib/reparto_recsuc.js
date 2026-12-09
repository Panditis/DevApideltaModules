'use strict';
// Archivos del control de envíos: un REC-SUC por sucursal con todos sus controles cerrados.
// REC-SUC = archivo de importación de stock de Siga (generarRecSuc); diferencias = CSV para la NC.
const BOM = '﻿';   // Excel abre UTF-8 con acentos y respeta el `;`
const r3 = x => Math.round(x * 1000) / 1000;
const { cantFinal } = require('./reparto');
const campo = v => (/[;"\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const csv = filas => BOM + filas.map(f => f.map(campo).join(';')).join('\r\n') + '\r\n';

// Formato "Importar Stock.csv" de Siga (ejemplo del usuario 2026-12-09), sin encabezado, `;`, CRLF,
// Latin-1: IdSucursal;PLU;Nombre;Cantidad;1;PLU. IdSucursal = la que recibe; 1 = valor fijo; decimal punto.
// Viaja en base64 para que el navegador baje los bytes Latin-1 tal cual (un string JSON saldría en UTF-8).
const textoSiga = v => String(v ?? '').replace(/[;\r\n]+/g, ' ').replace(/[^\x00-\xFF]/g, '?');
// productos = rep.totalPorProducto(cerrados de la sucursal): [{ plu, nombre, cant }].
function generarRecSuc(idSucursal, productos) {
  const filas = productos.filter(p => p.cant > 0)
    .map(p => [Number(idSucursal), p.plu, textoSiga(p.nombre), r3(p.cant), 1, p.plu].join(';'));
  const contenido = filas.map(f => f + '\r\n').join('');
  return { nombre: 'Importar Stock.csv', mime: 'text/csv;charset=windows-1252',
    contenido, base64: Buffer.from(contenido, 'latin1').toString('base64') };
}

// Renglones con diferencia de los controles dados (base para la NC manual): recibido = lo que contó la
// sucursal; final = lo que va al REC-SUC.
function csvDiferencias(controles) {
  const filas = controles.flatMap(c => c.lineas.map(l => [c.comprobante, l.plu, l.nombre || '', r3(l.enviado), r3(l.recibido), r3(cantFinal(l)), r3(cantFinal(l) - l.enviado)]))
    .filter(f => f[6] !== 0 || f[4] !== f[3]);
  return csv([['Comprobante', 'PLU', 'Producto', 'Facturado', 'Recibido', 'Final', 'Diferencia'], ...filas]);
}

module.exports = { generarRecSuc, csvDiferencias };
