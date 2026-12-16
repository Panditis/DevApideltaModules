'use strict';
// Persistencia de Producción v2 en data/produccion_v2.json (aislado de la Producción vieja).
// Escritura atómica (tmp + rename), cola en proceso y control de versión por entidad (`actualizado`, 409).
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const RUTA_DEFAULT = path.join(__dirname, '..', 'data', 'produccion_v2.json');
// Clave de cada colección: recetas/familias/familiasEtiquetado por `id` (uuid generado), códigos por `plu`.
const CLAVES = { recetas: 'id', familias: 'id', familiasEtiquetado: 'id', codigos: 'plu' };

// Error con status HTTP para que las rutas respondan sin adivinar (400/404/409).
class ErrorProd2 extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.name = 'ErrorProd2'; this.status = status; }
}

const vacio = () => ({ version: 1, config: { tolerancia: 3, redondeo: 50 }, recetas: [], familias: [], familiasEtiquetado: [], codigos: [] });

function crearStore(ruta = RUTA_DEFAULT) {
  async function leer() {
    let txt;
    try { txt = await fs.readFile(ruta, 'utf8'); }
    catch (err) { if (err.code === 'ENOENT') return vacio(); throw err; }
    return { ...vacio(), ...JSON.parse(txt) }; // corrupto → tira: no se arranca vacío para no pisar datos
  }

  async function escribir(datos) {
    const tmp = `${ruta}.${process.pid}.${crypto.randomUUID()}.tmp`;
    await fs.mkdir(path.dirname(ruta), { recursive: true });
    await fs.writeFile(tmp, JSON.stringify(datos, null, 2), 'utf8');
    try { await fs.rename(tmp, ruta); }
    catch (err) { await fs.rm(tmp, { force: true }); throw err; }
  }

  // ponytail: cola global en proceso; alcanza con un solo server escribiendo el archivo.
  let cola = Promise.resolve();
  function mutar(fn) {
    const tarea = cola.then(async () => {
      const { datos, resultado } = await fn(await leer());
      await escribir(datos);
      return resultado;
    });
    cola = tarea.catch(() => {});
    return tarea;
  }

  function clave(coleccion) {
    const k = CLAVES[coleccion];
    if (!k) throw new ErrorProd2(`Colección desconocida: ${coleccion}`);
    return k;
  }

  // Alta (sin clave existente) o edición (exige el `actualizado` que el cliente leyó). Pura sobre `lista`.
  function aplicar(lista, coleccion, entidad) {
    const k = clave(coleccion);
    const esCodigo = k === 'plu';
    const idx = entidad[k] == null ? -1 : lista.findIndex(e => String(e[k]) === String(entidad[k]));
    if (idx === -1 && entidad.actualizado != null) throw new ErrorProd2('No existe (fue borrado por otro usuario)', 404);
    if (idx >= 0 && lista[idx].actualizado !== entidad.actualizado) {
      throw new ErrorProd2(`Otro usuario lo modificó${esCodigo ? ` (PLU ${entidad.plu})` : ''}; recargá y volvé a intentar`, 409);
    }
    if (esCodigo && entidad.plu == null) throw new ErrorProd2('Falta el PLU del código');
    const nueva = { ...entidad, [k]: esCodigo ? String(entidad.plu) : (entidad.id || crypto.randomUUID()), actualizado: new Date().toISOString() };
    return { lista: idx === -1 ? [...lista, nueva] : lista.map((e, i) => (i === idx ? nueva : e)), nueva };
  }

  function guardar(coleccion, entidad) {
    return mutar(datos => {
      const { lista, nueva } = aplicar(datos[coleccion], coleccion, entidad);
      return { datos: { ...datos, [coleccion]: lista }, resultado: nueva };
    });
  }

  // Varias entidades en un solo write: si alguna falla (409/404) no se escribe ninguna.
  function guardarVarios(coleccion, entidades) {
    return mutar(datos => {
      let lista = datos[coleccion];
      const nuevas = entidades.map(e => { const r = aplicar(lista, coleccion, e); lista = r.lista; return r.nueva; });
      return { datos: { ...datos, [coleccion]: lista }, resultado: nuevas };
    });
  }

  function eliminar(coleccion, valorClave, actualizado) {
    return mutar(datos => {
      const k = clave(coleccion);
      const actual = datos[coleccion].find(e => String(e[k]) === String(valorClave));
      if (!actual) throw new ErrorProd2('No existe', 404);
      if (actual.actualizado !== actualizado) throw new ErrorProd2('Otro usuario lo modificó; recargá y volvé a intentar', 409);
      return { datos: { ...datos, [coleccion]: datos[coleccion].filter(e => e !== actual) }, resultado: true };
    });
  }

  function guardarConfig(config) {
    return mutar(datos => {
      const nueva = { ...datos.config, ...config };
      return { datos: { ...datos, config: nueva }, resultado: nueva };
    });
  }

  // Copia `<ruta>.bak-<motivo>` antes de cambiar el formato. Devuelve la ruta del backup.
  async function backup(motivo) {
    if (!/^[\w-]+$/.test(String(motivo))) throw new ErrorProd2('Motivo de backup inválido');
    const destino = `${ruta}.bak-${motivo}`;
    const tarea = cola.then(() => fs.copyFile(ruta, destino)).catch(err => { if (err.code !== 'ENOENT') throw err; });
    cola = tarea.catch(() => {});
    await tarea;
    return destino;
  }

  return { leer, guardar, guardarVarios, eliminar, guardarConfig, backup };
}

module.exports = { crearStore, ErrorProd2, RUTA_DEFAULT };
