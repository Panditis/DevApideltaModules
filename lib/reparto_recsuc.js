'use strict';
// Archivos del control de envíos E3 (spec 2026-12-08-control-repartos-design.md).
// ponytail: REC-SUC PROVISORIO (CSV `PLU;Cantidad`, decimal punto). Cuando llegue el formato real de
// importación de Siga se reemplaza SOLO generarRecSuc; nada más depende de su contenido.
const BOM = '﻿';   // Excel abre UTF-8 con acentos y respeta el `;`
const r3 = x => Math.round(x * 1000) / 1000;
const campo = v => (/[;"\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const csv = filas => BOM + filas.map(f => f.map(campo).join(';')).join('\r\n') + '\r\n';

function generarRecSuc(encargo) {
  const filas = encargo.lineas.filter(l => l.recibido > 0).map(l => [l.plu, r3(l.recibido)]);
  return { nombre: `REC-SUC_${encargo.suc}_${encargo.id}.csv`, mime: 'text/csv;charset=utf-8',
    contenido: csv([['PLU', 'Cantidad'], ...filas]) };
}

// Solo renglones con recibido ≠ enviado (base para la NC manual y su REC-SUC de ajuste).
function csvDiferencias(encargo) {
  const filas = encargo.lineas.map(l => [l.plu, l.nombre || '', r3(l.enviado), r3(l.recibido), r3(l.recibido - l.enviado)])
    .filter(f => f[4] !== 0);
  return csv([['PLU', 'Producto', 'Enviado', 'Recibido', 'Diferencia'], ...filas]);
}

module.exports = { generarRecSuc, csvDiferencias };
