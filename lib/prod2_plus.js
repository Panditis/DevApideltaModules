'use strict';
// Única fuente de "qué PLU son de Producción v2" para las demás tabs.
// Las variantes bulto/pack son códigos propios (`codigos[]` con campo `variante`), así que `codigos[].plu` las incluye.
// Nunca tira: sin archivo o corrupto → Set vacío (no rompe Reventa/Fraccionado).
const fs = require('node:fs');
const { RUTA_DEFAULT } = require('./prod2_store');

const cache = new Map(); // ruta → { mtimeMs, set }

function plusProd2(ruta = RUTA_DEFAULT) {
  try {
    const { mtimeMs } = fs.statSync(ruta);
    const previo = cache.get(ruta);
    if (previo && previo.mtimeMs === mtimeMs) return previo.set;
    const datos = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    const set = new Set((Array.isArray(datos.codigos) ? datos.codigos : []).filter(c => c && c.plu != null).map(c => String(c.plu)));
    cache.set(ruta, { mtimeMs, set });
    return set;
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(`[prod2_plus] no se pudo leer ${ruta}: ${err.message}`);
    cache.delete(ruta);
    return new Set();
  }
}

module.exports = { plusProd2 };
