'use strict';
const express = require('express');
const produccion = require('../lib/precios_produccion');
const { insumosDe } = require('../lib/precios_produccion_herencia');
const { crearEnSiga } = require('./rutas_precios_produccion_envasado');

// ── Precios › Producción, rediseño 2026-11-20 (F3): vista global Presentaciones, ambas clases ──────────────────────────
// GET: todos los códigos de todas las variedades (más una fila plu:null por variedad sin códigos).
// POST lote: una acción masiva sobre códigos de varios productos. Semántica:
//   1) Error de input en cualquier fila → 200 { error, errores:[{fila, productoId, plu, error}] } y NO se guarda nada.
//   2) SIGA caído al verificar PLUs nuevos (envase, duplicar) → 503 sin escribir.
//   3) Todo válido → se escribe producto por producto (atómico por producto, con su `actualizado`). Si otro usuario cambió
//      un producto entre medio, ESE producto falla (409) y los demás quedan guardados: { guardados, fallidos }.
const ITEMS_MAX = 100;
const ACCIONES = ['asignar-receta', 'asignar-envase', 'duplicar', 'eliminar', 'validar'];

module.exports = function crearRutasGlobal(deps) {
  const { ruta, leer, mutarProducto, costosPorPlu, costearProductos, aplicarValidacion, hoy, fallar, ErrorEntrada, validarId, PLU, ID_PRODUCTO, ID_RECETA } = deps;
  const enSiga = crearEnSiga(costosPorPlu, ErrorEntrada);
  const costearSeguro = crearEnSiga(([datos, ids]) => costearProductos(datos, ids), ErrorEntrada); // mismo 503 que el chequeo
  const router = express.Router();

  router.get('/api/precios/produccion/presentaciones', ruta(async () => {
    const { productos } = leer();
    const filas = Object.entries(productos).flatMap(([id, p]) => filasDe(id, p))
      .sort((a, b) => a.producto.localeCompare(b.producto, 'es') || a.variante.localeCompare(b.variante, 'es') || String(a.plu).localeCompare(String(b.plu)));
    const actualizados = Object.fromEntries(Object.entries(productos).map(([id, p]) => [id, p.actualizado || '']));
    return { filas, actualizados };
  }));

  router.post('/api/precios/produccion/presentaciones/lote', ruta(async (req) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const { items, ids, act } = validarPedido(b);
    const ctx = await contextoDe(b, items, ids);
    ensayar(items, ids, ctx);
    return { accion: b.accion, ...escribir(items, ids, act, ctx) };
  }));

  function validarPedido(b) {
    if (!ACCIONES.includes(b.accion)) fallar(`accion: debe ser ${ACCIONES.join(', ')}`);
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > ITEMS_MAX) fallar(`items: debe ser una lista de 1 a ${ITEMS_MAX}`);
    const items = b.items.map((it, i) => {
      const x = it && typeof it === 'object' ? it : {};
      const f = { fila: i, productoId: String(x.productoId ?? ''), plu: String(x.plu ?? '').trim(), nuevoPlu: String(x.nuevoPlu ?? '').trim() };
      if (!ID_PRODUCTO.test(f.productoId)) fallar(`items[${i}].productoId inválido`);
      return f;
    });
    const ids = [...new Set(items.map(f => f.productoId))];
    const act = b.actualizados && typeof b.actualizados === 'object' ? b.actualizados : {};
    const sinAct = ids.filter(id => typeof act[id] !== 'string');
    if (sinAct.length) fallar(`actualizados: falta el de ${sinAct.join(', ')} (el valor que trajo GET .../presentaciones)`);
    return { items, ids, act };
  }

  // Lo que necesita SIGA se consulta antes de leer para escribir (sin await entre lectura y escritura). SIGA caído → 503.
  // ponytail: sin tope propio; el techo es el requestTimeout del pool de server.js (30 s). Tope por consulta si molesta.
  async function contextoDe(b, items, ids) {
    const ctx = { accion: b.accion, fecha: hoy() };
    if (b.accion === 'asignar-receta') ctx.recetaId = validarId(b.recetaId, ID_RECETA, 'recetaId');
    if (b.accion === 'asignar-envase') {
      ctx.envasePlu = validarId(b.envasePlu, PLU, 'envasePlu');
      if (!(await enSiga([ctx.envasePlu])).has(ctx.envasePlu)) fallar(`envasePlu: el PLU ${ctx.envasePlu} no existe en SIGA`);
    }
    if (b.accion === 'duplicar') ctx.nombres = await enSiga([...new Set(items.map(f => f.nuevoPlu).filter(x => PLU.test(x)))]);
    if (b.accion === 'validar') {
      const datos = leer();
      const existentes = ids.filter(id => Object.hasOwn(datos.productos, id));
      ctx.costeados = existentes.length ? (await costearSeguro([datos, existentes])).costeados : {};
    }
    return ctx;
  }

  // 1) Ensayo sobre lo leído: junta todos los errores de fila; con alguno no se guarda nada.
  function ensayar(items, ids, ctx) {
    const datos = leer();
    const errores = [];
    for (const id of ids) {
      const filas = items.filter(f => f.productoId === id);
      if (!Object.hasOwn(datos.productos, id)) { filas.forEach(f => errores.push({ ...sinNuevo(f), error: `producto ${id} no encontrado` })); continue; }
      errores.push(...aplicar(datos.productos[id], id, filas, datos, ctx).errores);
    }
    // Un PLU nuevo no puede repetirse en el lote (aunque sea en productos distintos). Sólo los de formato válido.
    if (ctx.accion === 'duplicar') {
      items.forEach((f, i) => {
        if (PLU.test(f.nuevoPlu) && items.slice(0, i).some(g => g.nuevoPlu === f.nuevoPlu)) errores.push({ ...sinNuevo(f), error: `nuevoPlu: ${f.nuevoPlu} repetido en el lote` });
      });
    }
    if (errores.length) throw new ErrorEntrada(`hay ${errores.length} fila(s) con error: no se guardó nada`, 200, { errores: errores.sort((x, y) => x.fila - y.fila) });
  }

  // 2) Escritura atómica por producto; un 409 sólo hace fallar a ese producto.
  function escribir(items, ids, act, ctx) {
    const guardados = [], fallidos = [];
    for (const id of ids) {
      const filas = items.filter(f => f.productoId === id);
      try {
        const p = mutarProducto(id, (actual, d) => {
          const r = aplicar(actual, id, filas, d, ctx);
          if (r.errores.length) throw new ErrorEntrada(r.errores[0].error);
          return r.producto;
        }, act[id]);
        guardados.push({ productoId: id, actualizado: p.actualizado });
      } catch (err) {
        if (!(err instanceof ErrorEntrada)) throw err;
        fallidos.push({ productoId: id, status: err.status, error: err.message });
      }
    }
    return { guardados, fallidos };
  }

  // Aplica la acción a las filas de UN producto sin mutarlo → { producto, errores }.
  function aplicar(p, id, filas, datos, ctx) {
    const errores = [];
    let nuevo = p;
    for (const f of filas) {
      try { nuevo = aplicarFila(nuevo, id, f, datos, ctx); } catch (err) {
        if (err instanceof ErrorEntrada && err.status !== 200) throw err;
        errores.push({ ...sinNuevo(f), error: err.message });
      }
    }
    return { producto: nuevo, errores };
  }

  function aplicarFila(p, id, f, datos, ctx) {
    const pres = p.presentaciones || {};
    if (!Object.hasOwn(pres, f.plu)) throw new Error(`código ${f.plu} no encontrado en "${produccion.nombreProducto(p)}"`);
    const pr = pres[f.plu];
    const conPres = (plu, v) => ({ ...p, presentaciones: { ...pres, [plu]: v } });
    const conValidado = v => (pr.validado ? { ...v, validado: pr.validado } : v);
    switch (ctx.accion) {
      case 'eliminar': {
        const { [f.plu]: _fuera, ...resto } = pres;
        return { ...p, presentaciones: resto };
      }
      case 'asignar-receta':
        if (p.tipo === 'envasado') throw new Error('Envasado no tiene receta: su receta es el granel (pestaña Granel)');
        return conPres(f.plu, conValidado(validarComo(p, id, f.plu, { ...pr, recetaId: ctx.recetaId }, datos)));
      case 'asignar-envase': {
        const lista = insumosDe(pr);
        const previo = lista.find(x => x.rol === 'envase');
        const sinEnvase = lista.filter(x => x.rol !== 'envase' && x.plu !== ctx.envasePlu);
        const insumos = [...sinEnvase, { plu: ctx.envasePlu, cantidad: previo ? previo.cantidad : 1, rol: 'envase' }];
        return conPres(f.plu, conValidado(validarComo(p, id, f.plu, { ...pr, insumos }, datos)));
      }
      case 'duplicar': {
        if (!PLU.test(f.nuevoPlu)) throw new Error('nuevoPlu: debe ser un código de SIGA (numérico)');
        if (!ctx.nombres.has(f.nuevoPlu)) throw new Error(`nuevoPlu: el PLU ${f.nuevoPlu} no existe en SIGA`);
        if (Object.hasOwn(pres, f.nuevoPlu)) throw new Error(`nuevoPlu: ${f.nuevoPlu} ya es un código de "${produccion.nombreProducto(p)}"`);
        const { validado: _v, nombre: _n, ...copia } = pr;
        return conPres(f.nuevoPlu, validarComo(p, id, f.nuevoPlu, { ...copia, insumos: insumosDe(pr) }, datos));
      }
      case 'validar': {
        const costeado = ctx.costeados[id];
        if (!costeado || !costeado.presentaciones[f.plu]) throw new Error(`código ${f.plu}: sin costeo (recargá)`);
        return aplicarValidacion(p, costeado, { tipo: 'presentacion', id: f.plu }, ctx.fecha).producto;
      }
      default: throw new Error('accion desconocida');
    }
  }

  // Presentación limpia en la forma guardada de su clase (mismos validadores que la ruta de Códigos).
  function validarComo(p, id, plu, pr, datos) {
    const insumos = insumosDe(pr).map(({ rol, ...x }) => (rol ? { ...x, rol } : x));
    const opc = pr.minutosPorUnidad == null ? {} : { minutosPorUnidad: pr.minutosPorUnidad };
    if (p.tipo === 'envasado') {
      return produccion.validarEnvasado({ ...p, presentaciones: { [plu]: { kgPorUnidad: pr.kgPorUnidad, componentes: insumos, ...opc } } }, datos.productos, { productoId: id }).presentaciones[plu];
    }
    const nombre = pr.nombre ? { nombre: pr.nombre } : {};
    return produccion.validarPresentacion({ recetaId: pr.recetaId, kgPorUnidad: pr.kgPorUnidad, insumos, ...opc, ...nombre }, p, datos.productos, { plu, productoId: id });
  }

  return router;
};

const sinNuevo = ({ fila, productoId, plu }) => ({ fila, productoId, plu });

// Filas de la grilla global de un producto. receta: nombre de la variedad (Con receta) o PLU granel (Envasado); null = sin asignar.
function filasDe(id, p) {
  const envasado = p.tipo === 'envasado';
  const comun = { productoId: id, clase: envasado ? 'envasado' : 'receta', producto: envasado ? (p.familia || '') : p.nombre, actualizado: p.actualizado || '' };
  const fila = (plu, pr, recetaId) => {
    const r = recetaId && (p.recetas || {})[recetaId];
    const insumos = pr ? insumosDe(pr) : [];
    return {
      ...comun, recetaId: envasado ? null : recetaId || null,
      variante: envasado ? p.nombre : (r ? r.nombre : ''),
      receta: envasado ? (p.granelPlu || null) : (r && r.varianteDe ? r.nombre : null),
      plu, sinSiga: plu != null && produccion.CLAVE_PROVISORIA.test(plu), nombre: (pr && pr.nombre) || null,
      kgPorUnidad: pr ? pr.kgPorUnidad : null, envase: (insumos.find(x => x.rol === 'envase') || {}).plu || null, insumos,
      minutosPorUnidad: pr ? pr.minutosPorUnidad ?? null : null, validado: !!(pr && pr.validado),
    };
  };
  const pres = Object.entries(p.presentaciones || {});
  const conCodigo = pres.map(([plu, pr]) => fila(plu, pr, pr.recetaId));
  if (envasado) return conCodigo.length ? conCodigo : [fila(null, null, null)];
  const usadas = new Set(pres.map(([, pr]) => pr.recetaId));
  const vacias = Object.entries(p.recetas || {}).filter(([rid, r]) => r && r.varianteDe && !usadas.has(rid)).map(([rid]) => fila(null, null, rid));
  return [...conCodigo, ...vacias];
}

module.exports.filasDe = filasDe;
