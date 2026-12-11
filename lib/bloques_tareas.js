'use strict';

/**
 * Bloques de tareas de la agenda de producción: plantillas, duración, encadenado y solapes.
 *
 * Módulo puro (sin fs, sin SQL, sin DOM) y a la vez cargable en el navegador: la misma cuenta
 * la hace planificacion.html mientras se edita y server.js al validar lo que se guarda. Si el
 * cálculo viviera sólo en el server, cada tecleo de minutos sería un viaje de red; si viviera
 * sólo en el front, el archivo aceptaría cualquier cosa que mande un cliente viejo.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BloquesTareas = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  const CONSUMOS = ['envase', 'tapa', 'etiqueta', 'insumos'];
  const ETIQUETA_CONSUMO = { envase: 'Envase', tapa: 'Tapa', etiqueta: 'Etiqueta', insumos: 'Otros insumos' };
  const HORA_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;
  const FIN_DIA = 24 * 60 - 1;   // 23:59

  // "HH:MM" → minutos desde medianoche. null si no es una hora válida del día.
  // Se repite el helper de productividad.js a propósito: son seis líneas y ese módulo no se
  // puede cargar en el navegador (arrastra todo el tablero de productividad).
  function minutosDeHora(h) {
    const m = HORA_RE.exec(String(h == null ? '' : h).trim());
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }

  // Minutos → "HH:MM". Una cadena que se pasa de la medianoche se topa en 23:59 en vez de dar
  // la vuelta al reloj: un bloque que aparece a las 00:30 se lee como "arranca temprano" y es
  // exactamente lo contrario. El que llama marca el exceso aparte.
  function horaDeMinutos(min) {
    if (!Number.isFinite(min) || min < 0) return null;
    const t = Math.min(Math.round(min), FIN_DIA);
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  }

  // Cantidad contra la que se multiplica la parte variable de la tarea.
  function cantidadBase(tarea, item) {
    const base = (tarea && tarea.base) === 'kg' ? 'kg' : 'unidad';
    const n = Number(base === 'kg' ? (item && item.granelNecesario) : (item && item.cantConfirmada));
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  // Duración de reloj de la tarea. Que la hagan tres personas en vez de una no la acorta: eso
  // se ajusta a mano en el bloque cuando de verdad rinde más.
  function duracionTarea(tarea, item) {
    const fijos = Number(tarea && tarea.minFijos) || 0;
    const varia = Number(tarea && tarea.minVar)   || 0;
    return Math.max(0, Math.round(fijos + varia * cantidadBase(tarea, item)));
  }

  // Los procesos asociados al producto (lista de productos del catálogo) ganan; después la
  // plantilla vieja de un producto puntual y por último la del rubro.
  function resolverPlantilla(plantillas, item) {
    const lista  = Array.isArray(plantillas) ? plantillas : [];
    const idProd = item && item.idProducto != null ? String(item.idProducto).trim() : '';
    const rubro  = String((item && item.rubro) || '').trim().toLowerCase();
    if (idProd) {
      const p = lista.find(x => x && x.alcance === 'productos' && Array.isArray(x.productos)
        && x.productos.some(pr => pr && String(pr.plu) === idProd));
      if (p) return p;
    }
    if (idProd) {
      const p = lista.find(x => x && x.alcance === 'producto' && String(x.clave).trim() === idProd);
      if (p) return p;
    }
    if (rubro) {
      const p = lista.find(x => x && x.alcance === 'rubro' && String(x.clave).trim().toLowerCase() === rubro);
      if (p) return p;
    }
    return null;
  }

  // Instancia la plantilla sobre un item del plan. Los bloques salen sin horario: el horario
  // lo pone recalcularHorarios, que es el único que sabe de la cadena entera del día.
  function generarBloques(item, plantilla, ts) {
    if (!item || !plantilla || !Array.isArray(plantilla.tareas)) return [];
    const base = Number(ts) || 0;
    return plantilla.tareas.map((t, i) => ({
      id: base + i,
      itemId: item.id,
      producto: item.producto || '',
      tarea: String((t && t.nombre) || '').trim() || 'Tarea',
      responsables: Array.isArray(t && t.responsables) ? t.responsables.slice() : [],
      minutos: duracionTarea(t, item),
      inicio: '', fin: '', orden: i + 1, manual: false,
      // Contra qué cantidad se calculó. Si después cambian cantConfirmada en el plan, la agenda
      // avisa que ese producto quedó viejo en vez de mentir un horario que ya no cierra.
      cantGenerada: cantidadBase(t, item),
    }));
  }

  // Encadena los bloques de cada producto: el primero arranca con la jornada, cada uno sigue al
  // anterior. Un bloque con `manual` fijado por el usuario manda sobre la cadena y los que le
  // siguen arrancan desde él. Devuelve copias: no muta lo que le pasan.
  function recalcularHorarios(bloques, jornadaInicio) {
    const arranque  = minutosDeHora(jornadaInicio);
    const inicioDia = arranque == null ? 8 * 60 : arranque;
    const porItem = new Map();
    for (const b of (bloques || [])) {
      if (!b) continue;
      const k = String(b.itemId);
      if (!porItem.has(k)) porItem.set(k, []);
      porItem.get(k).push(b);
    }
    const salida = [];
    for (const lista of porItem.values()) {
      lista.sort((a, b) => (Number(a.orden) || 0) - (Number(b.orden) || 0));
      let cursor = inicioDia;
      for (const b of lista) {
        const ancla = b.manual === true ? minutosDeHora(b.inicio) : null;
        const ini   = ancla == null ? cursor : ancla;
        const dur   = Math.max(0, Math.round(Number(b.minutos) || 0));
        const fin   = ini + dur;
        salida.push({ ...b, inicio: horaDeMinutos(ini), fin: horaDeMinutos(fin), excedeDia: fin > FIN_DIA });
        cursor = fin;
      }
    }
    return salida;
  }

  // Ids de los bloques que pisan a otro de la misma persona. Avisa, no bloquea: dos tareas a la
  // misma hora a veces son reales (el tambor calienta solo mientras se etiqueta otra cosa).
  function detectarSolapes(bloques) {
    const lista = (bloques || []).filter(b => b && Array.isArray(b.responsables) && b.responsables.length);
    const ids = new Set();
    for (let i = 0; i < lista.length; i++) {
      for (let j = i + 1; j < lista.length; j++) {
        const a = lista[i], b = lista[j];
        if (!a.responsables.some(r => b.responsables.includes(r))) continue;
        const ai = minutosDeHora(a.inicio), af = minutosDeHora(a.fin);
        const bi = minutosDeHora(b.inicio), bf = minutosDeHora(b.fin);
        if (ai == null || af == null || bi == null || bf == null) continue;
        if (ai < bf && bi < af) { ids.add(a.id); ids.add(b.id); }
      }
    }
    return [...ids];
  }

  // Filas del Gantt: una por persona con bloques, ordenadas alfabéticamente, y al final la de
  // los bloques que todavía no tienen a nadie asignado.
  function carrilesPorResponsable(bloques) {
    const mapa = new Map();
    for (const b of (bloques || [])) {
      if (!b) continue;
      const resps = Array.isArray(b.responsables) && b.responsables.length ? b.responsables : [''];
      for (const r of resps) {
        if (!mapa.has(r)) mapa.set(r, []);
        mapa.get(r).push(b);
      }
    }
    const conNombre = [...mapa.keys()].filter(Boolean).sort();
    const orden = mapa.has('') ? [...conNombre, ''] : conNombre;
    return orden.map(r => ({ responsable: r, bloques: mapa.get(r) }));
  }

  // Topes de cordura: la agenda de un día real tiene decenas de bloques, no miles, y ninguna
  // tarea dura más que el día entero. Sin tope, un bug del front deja planes.json inutilizable.
  const MAX_BLOQUES    = 500;
  const MAX_MINUTOS    = 24 * 60;
  const MAX_PLANTILLAS = 300;
  const MAX_TAREAS     = 40;
  const MAX_PRODUCTOS  = 200;

  function validarBloquesBody(body) {
    const errores = [];
    const jornada = body && body.jornadaInicio;
    if (jornada != null && jornada !== '' && minutosDeHora(jornada) == null) {
      errores.push('jornadaInicio inválida: se espera HH:MM');
    }
    const bloques = body && body.bloques;
    if (!Array.isArray(bloques)) { errores.push('bloques debe ser un array'); return errores; }
    if (bloques.length > MAX_BLOQUES) { errores.push(`máximo ${MAX_BLOQUES} bloques por día`); return errores; }
    bloques.forEach((b, i) => {
      if (!b || typeof b !== 'object') return errores.push(`bloque ${i}: inválido`);
      if (b.inicio && minutosDeHora(b.inicio) == null) errores.push(`bloque ${i}: inicio inválido`);
      const min = Number(b.minutos);
      if (!Number.isFinite(min) || min < 0 || min > MAX_MINUTOS) errores.push(`bloque ${i}: minutos inválidos`);
      if (b.responsables != null && !Array.isArray(b.responsables)) errores.push(`bloque ${i}: responsables debe ser un array`);
    });
    return errores;
  }

  function textoCorto(v, max) {
    return String(v == null ? '' : v).trim().slice(0, max || 120);
  }

  function listaResponsables(v) {
    if (!Array.isArray(v)) return [];
    return [...new Set(v.map(r => textoCorto(r, 40)).filter(Boolean))];
  }

  // Se guarda sólo lo conocido: el archivo del plan no es un depósito de lo que mande el front.
  function normalizarBloques(bloques) {
    return (Array.isArray(bloques) ? bloques : []).filter(Boolean).map(b => {
      const itemIdNum = Number(b.itemId);
      const itemIdEsNumero = Number.isFinite(itemIdNum) && String(itemIdNum) === String(b.itemId).trim();
      return {
        id: Number(b.id) || 0,
        itemId: itemIdEsNumero ? itemIdNum : textoCorto(b.itemId, 40),
        producto: textoCorto(b.producto, 120),
        tarea: textoCorto(b.tarea, 80),
        responsables: listaResponsables(b.responsables),
        minutos: Math.max(0, Math.min(MAX_MINUTOS, Math.round(Number(b.minutos) || 0))),
        inicio: minutosDeHora(b.inicio) == null ? '' : String(b.inicio).trim(),
        fin: minutosDeHora(b.fin) == null ? '' : String(b.fin).trim(),
        orden: Math.max(0, Math.round(Number(b.orden) || 0)),
        manual: b.manual === true || b.manual === 'true',
        cantGenerada: Number(b.cantGenerada) || 0,
      };
    });
  }

  function validarPlantillas(lista) {
    const errores = [];
    if (!Array.isArray(lista)) { errores.push('las plantillas deben venir en un array'); return errores; }
    if (lista.length > MAX_PLANTILLAS) { errores.push(`máximo ${MAX_PLANTILLAS} plantillas`); return errores; }
    lista.forEach((p, i) => {
      if (!p || typeof p !== 'object') return errores.push(`proceso ${i + 1}: inválido`);
      const nom = textoCorto(p.nombre, 120) || textoCorto(p.clave, 120) || `proceso ${i + 1}`;
      if (!['producto', 'rubro', 'productos'].includes(p.alcance)) errores.push(`${nom}: alcance inválido`);
      if (p.alcance === 'productos') {
        if (!plusDe(p).length) errores.push(`${nom}: elegí al menos un producto del catálogo`);
      } else if (!textoCorto(p.clave, 120)) errores.push(`${nom}: falta la clave`);
      if (!Array.isArray(p.tareas)) return errores.push(`${nom}: los ítems deben venir en un array`);
      if (p.tareas.length > MAX_TAREAS) return errores.push(`${nom}: máximo ${MAX_TAREAS} ítems`);
      p.tareas.forEach((t, j) => {
        if (!t || typeof t !== 'object') return errores.push(`${nom}, ítem ${j + 1}: inválida`);
        if (!textoCorto(t.nombre, 80)) errores.push(`${nom}, ítem ${j + 1}: falta el nombre`);
        const fijos = Number(t.minFijos) || 0, varia = Number(t.minVar) || 0;
        if (fijos < 0 || fijos > MAX_MINUTOS) errores.push(`${nom}, ítem ${j + 1}: minFijos inválido`);
        if (varia < 0 || varia > MAX_MINUTOS) errores.push(`${nom}, ítem ${j + 1}: minVar inválido`);
      });
      // Cada consumo lo hace UN solo ítem: dos ítems con envase descontarían el envase dos veces.
      CONSUMOS.forEach(c => {
        const n = p.tareas.filter(t => t && consumosDe(t).includes(c)).length;
        if (n > 1) errores.push(`${nom}: "${ETIQUETA_CONSUMO[c]}" está marcado en ${n} ítems, va en uno solo`);
      });
    });
    // Un producto en dos procesos: Producción no sabría cuál mostrar.
    const visto = new Map();
    lista.forEach((p, i) => {
      if (!p || p.alcance !== 'productos') return;
      plusDe(p).forEach(plu => {
        if (visto.has(plu) && visto.get(plu) !== i) errores.push(`el producto ${plu} está en más de un proceso`);
        visto.set(plu, i);
      });
    });
    return errores;
  }

  function normalizarPlantillas(lista) {
    return (Array.isArray(lista) ? lista : []).filter(Boolean).map(p => ({
      id: Number(p.id) || 0,
      alcance: ['producto', 'productos'].includes(p.alcance) ? p.alcance : 'rubro',
      clave: textoCorto(p.clave, 120),
      ...(p.alcance === 'productos' ? { productos: productosDe(p) } : {}),
      nombre: textoCorto(p.nombre, 120),
      tareas: (Array.isArray(p.tareas) ? p.tareas : []).filter(Boolean).map(t => ({
        nombre: textoCorto(t.nombre, 80),
        minFijos: Math.max(0, Math.min(MAX_MINUTOS, Number(t.minFijos) || 0)),
        minVar: Math.max(0, Math.min(MAX_MINUTOS, Number(t.minVar) || 0)),
        base: t.base === 'kg' ? 'kg' : 'unidad',
        responsables: listaResponsables(t.responsables),
        consume: consumosDe(t),
      })),
    }));
  }

  // PLU del catálogo (sólo dígitos) sin repetir, con el nombre para mostrarlo sin releer el catálogo.
  function productosDe(p) {
    const vistos = new Set();
    return (Array.isArray(p && p.productos) ? p.productos : []).map(pr => ({
      plu: String((pr && pr.plu) ?? '').replace(/\D/g, ''), nombre: textoCorto(pr && pr.nombre, 120),
    })).filter(pr => pr.plu && !vistos.has(pr.plu) && vistos.add(pr.plu)).slice(0, MAX_PRODUCTOS);
  }
  const plusDe = p => productosDe(p).map(pr => pr.plu);

  // Qué descuenta la carga de producción cuando hay alguien en esa tarea (ver
  // lib/produccion_packaging.js): envase, tapa, etiqueta e insumos (graneles y demás componentes).
  function consumosDe(t) {
    const lista = Array.isArray(t && t.consume) ? t.consume : [];
    return CONSUMOS.filter(c => lista.includes(c));
  }

  return {
    MAX_BLOQUES, MAX_PLANTILLAS, MAX_TAREAS, CONSUMOS, ETIQUETA_CONSUMO, consumosDe,
    minutosDeHora, horaDeMinutos, cantidadBase, duracionTarea, resolverPlantilla,
    generarBloques, recalcularHorarios, detectarSolapes, carrilesPorResponsable,
    validarBloquesBody, normalizarBloques, validarPlantillas, normalizarPlantillas,
  };
});
