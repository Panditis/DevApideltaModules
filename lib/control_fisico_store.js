'use strict';
// ── Control físico: persistencia en data/control_fisico/ ──────────────────────
// config.json (global), vistos.json ([idProducto], global), listas/AAAA-MM-DD.json
// ({lista: {estado, productos, ...}, sucursales: {[idSucursal]: dia}}) y eventos.jsonl (append-only).
// Escritura tmp+rename como lib/vencimientos.js.
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

async function leerJSON(ruta, vacio) {
  try { return JSON.parse(await fs.readFile(ruta, 'utf8')); }
  catch (err) {
    if (err.code === 'ENOENT') return vacio;
    throw new Error(`No se pudo leer ${path.basename(ruta)}: ${err.message}`);
  }
}

async function escribirAtomico(ruta, datos) {
  await fs.mkdir(path.dirname(ruta), { recursive: true });
  const tmp = `${ruta}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(datos, null, 2), 'utf8');
  try { await fs.rename(tmp, ruta); }
  catch (err) { await fs.rm(tmp, { force: true }); throw err; }
}

function crearStore(dir) {
  const rutaLista = fecha => path.join(dir, 'listas', `${fecha}.json`);
  const RUTA_CONFIG = path.join(dir, 'config.json');
  const RUTA_VISTOS = path.join(dir, 'vistos.json');
  const RUTA_EVENTOS = path.join(dir, 'eventos.jsonl');

  // ponytail: cola global, alcanza para ~8 sucursales x 10 filas; colas por fecha si hiciera falta.
  let cola = Promise.resolve();
  const encolar = tarea => { const r = cola.then(tarea); cola = r.catch(() => {}); return r; };

  return {
    encolar,
    leerConfig: () => leerJSON(RUTA_CONFIG, {}),
    guardarConfig: c => escribirAtomico(RUTA_CONFIG, c),
    leerVistos: async () => { const v = await leerJSON(RUTA_VISTOS, []); return Array.isArray(v) ? v : []; },
    guardarVistos: v => escribirAtomico(RUTA_VISTOS, v),
    leerLista: fecha => leerJSON(rutaLista(fecha), {}),
    guardarLista: (fecha, l) => escribirAtomico(rutaLista(fecha), l),
    async fechasConLista() {
      try { return (await fs.readdir(path.join(dir, 'listas'))).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map(f => f.slice(0, 10)).sort(); }
      catch (err) { if (err.code === 'ENOENT') return []; throw err; }
    },
    async evento(e) {
      await fs.mkdir(dir, { recursive: true });
      await fs.appendFile(RUTA_EVENTOS, JSON.stringify({ en: new Date().toISOString(), ...e }) + '\n', 'utf8');
    },
  };
}

module.exports = { crearStore };
