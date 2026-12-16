// Producción v2 · modelo puro de los códigos (sin DOM): borrador del formulario, validaciones en cliente,
// armado de payloads (alta, edición, variante, insumos masivo) y agrupado de variantes bajo su minorista.
// Todo inmutable. El margen NO se edita acá: el borrador lo preserva y el PUT lo reenvía tal cual.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const ROLES = ['envase', 'tapa', 'bolsa', 'etiqueta', 'otro'];
  const TIPOS_VARIANTE = ['bulto', 'pack'];
  const num = v => P.costeo.num(v);
  const esPlu = v => /^\d+$/.test(String(v ?? '').trim());
  const s = v => (v == null ? '' : String(v));
  const porPlu = (a, b) => Number(a.plu) - Number(b.plu);

  const filaInsumo = () => ({ plu: '', cantidad: '1', rol: 'envase' });
  const aFilas = insumos => (insumos || []).map(i => ({ plu: s(i.plu), cantidad: s(i.cantidad), rol: i.rol || 'otro' }));
  const aInsumos = filas => filas.map(i => ({ plu: i.plu.trim(), cantidad: num(i.cantidad), rol: i.rol }));

  // Primer error de una lista de filas de insumos (PLU numérico, cantidad > 0) o null.
  function errorFilas(filas) {
    for (const [n, f] of filas.entries()) {
      if (!esPlu(f.plu)) return `Insumo ${n + 1}: el PLU debe ser un número.`;
      if (!(num(f.cantidad) > 0)) return `Insumo ${n + 1}: la cantidad debe ser mayor a 0.`;
    }
    return null;
  }

  // Cómo se vende un código: 'kg' (fraccionado) o 'presentacion' (producto final, default si falta).
  const VENTAS = [['presentacion', 'Producto final', 'Se vende por presentación.'], ['kg', 'Fraccionado', 'Se vende por peso: el precio es por kg.']];
  const ventaDe = v => (v === 'kg' ? 'kg' : 'presentacion');

  // Dueño "Solo etiquetado": sin kg de MP, sin fraccionado, venta fija; suma costo manual y mano de obra por unidad.
  const esEtiquetado = d => Boolean(d) && d.tipo === 'etiquetado';
  // Fuente del costo del producto etiquetado: null = automático (sistema; última compra si hay compra hoy).
  const FUENTES_COSTO = ['sistema', 'ultimaCompra'];
  const fuenteCostoDe = v => (FUENTES_COSTO.includes(v) ? v : null);
  // 'dd/mm' de una fecha ISO ('2026-06-12' o con hora); '' si no se puede leer.
  function fechaCorta(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s(iso));
    if (m) return `${m[3]}/${m[2]}`;
    const d = new Date(iso);
    return iso == null || Number.isNaN(d.getTime()) ? '' : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  const opcional = v => (s(v).trim() === '' ? null : num(v));

  // Código del backend (o {} para un alta) → borrador del formulario.
  function aBorrador(c = {}) {
    return {
      plu: s(c.plu), actualizado: c.actualizado ?? null, tipo: c.tipo || 'minorista', kgMP: s(c.kgMP),
      margenPct: c.margenPct ?? null, costoManual: s(c.costoManual), fuenteCosto: fuenteCostoDe(c.fuenteCosto), manoObraMin: s(c.manoObraMin), venta: ventaDe(c.venta), fraccionado: P.codFraccionado.aBorrador(c.fraccionado), variante: c.variante || null, dueno: c.dueno || null, insumos: aFilas(c.insumos),
    };
  }

  // Errores de cliente del formulario de alta/edición (el backend revalida todo).
  function validar(b, dueno) {
    const errores = [];
    const etiq = esEtiquetado(dueno || b.dueno);
    if (!esPlu(b.plu)) errores.push('El PLU debe ser un número (solo dígitos).');
    if (etiq && !b.variante) {
      if (b.fuenteCosto != null && !FUENTES_COSTO.includes(b.fuenteCosto)) errores.push('La fuente del costo debe ser automática, sistema o última compra.');
      for (const [v, t] of [[b.costoManual, 'El costo manual'], [b.manoObraMin, 'Los minutos de mano de obra']]) {
        if (opcional(v) == null && s(v).trim() !== '') errores.push(`${t} debe ser un número.`);
        else if (opcional(v) != null && opcional(v) < 0) errores.push(`${t} no puede ser negativo.`);
      }
    } else if (!b.variante) {
      if (!(num(b.kgMP) > 0)) errores.push('Los kg de receta usados deben ser mayores a 0.');
      errores.push(...P.codFraccionado.validar(b.fraccionado));
    }
    const e = errorFilas(b.insumos);
    return e ? [...errores, e] : errores;
  }

  // Borrador → cuerpo de POST (sin actualizado) o PUT (con actualizado). El dueño de un alta es el que se pasa ({tipo, id}).
  function aPayload(b, dueno) {
    const comun = { plu: b.plu.trim(), insumos: aInsumos(b.insumos), margenPct: b.margenPct, venta: ventaDe(b.venta), ...(b.actualizado ? { actualizado: b.actualizado } : {}) };
    if (b.variante) { const { insumos, ...sin } = comun; return { ...sin, tipo: 'mayorista', variante: b.variante }; } // la variante no tiene insumos propios
    if (esEtiquetado(b.dueno || dueno)) { // sin kg, sin fraccionado, venta siempre por presentación
      return { ...comun, venta: 'presentacion', tipo: b.tipo, dueno: b.dueno || { tipo: dueno.tipo, id: dueno.id }, kgMP: null, costoManual: opcional(b.costoManual), fuenteCosto: fuenteCostoDe(b.fuenteCosto), manoObraMin: opcional(b.manoObraMin) };
    }
    const fraccionado = P.codFraccionado.aPayload(b.fraccionado);
    return { ...comun, tipo: b.tipo, dueno: b.dueno || { tipo: dueno.tipo, id: dueno.id }, kgMP: num(b.kgMP), ...(fraccionado ? { fraccionado } : {}) };
  }

  const validarVariante = ({ plu }) => (esPlu(plu) ? null : 'El PLU debe ser un número (solo dígitos).');

  const payloadVariante = ({ plu, tipo, deMinorista, venta }) =>
    ({ plu: String(plu).trim(), tipo: 'mayorista', venta: ventaDe(venta), variante: { deMinorista, tipo } });

  // PUT de una variante ya creada con otra `venta`: el resto del código viaja tal cual (incluye `actualizado` y margen).
  const payloadEdicionVariante = (c, venta) => aPayload({ ...aBorrador(c), venta });

  // Filas planas [{ c, nivel }]: cada minorista/exclusivo seguido de sus variantes (nivel 1). Una variante cuyo
  // minorista no está en la lista queda suelta en nivel 0.
  function agrupar(codigos) {
    const base = codigos.filter(c => !c.variante).sort(porPlu);
    const vars = codigos.filter(c => c.variante).sort(porPlu);
    const plus = new Set(base.map(c => c.plu));
    const hijas = c => vars.filter(v => v.variante.deMinorista === c.plu).map(v => ({ c: v, nivel: 1 }));
    return [...base.flatMap(c => [{ c, nivel: 0 }, ...hijas(c)]), ...vars.filter(v => !plus.has(v.variante.deMinorista)).map(c => ({ c, nivel: 0 }))];
  }

  // plu del minorista → { total, sinCosto } de sus variantes (solo los minoristas que tienen alguna).
  function resumenVariantes(codigos) {
    const out = {};
    for (const v of codigos.filter(c => c.variante)) {
      const r = out[v.variante.deMinorista] || { total: 0, sinCosto: 0 };
      out[v.variante.deMinorista] = { total: r.total + 1, sinCosto: r.sinCosto + (v.costeo && v.costeo.costo == null ? 1 : 0) };
    }
    return out;
  }

  // Lista de minoristas abiertos con el que se alterna (sin mutar), todos los que tienen variantes, o ninguno.
  const alternarAbierto = (abiertos, plu) => (abiertos.includes(plu) ? abiertos.filter(x => x !== plu) : [...abiertos, plu]);
  const abrirTodos = codigos => Object.keys(resumenVariantes(codigos));
  const textoVariantes = n => `${n} ${n === 1 ? 'variante' : 'variantes'}`;
  // Una variante está visible si su minorista está abierto o si quedó suelta (nivel 0).
  const estaVisible = (fila, abiertos) => !fila.nivel || abiertos.includes(fila.c.variante.deMinorista);

  // Cuerpo de POST /codigos/insumos-masivo con las versiones de los códigos seleccionados.
  const payloadMasivo = (codigos, filas, modo) => ({
    plus: codigos.map(c => c.plu), insumos: aInsumos(filas), modo,
    expectedActualizados: Object.fromEntries(codigos.map(c => [c.plu, c.actualizado])),
  });

  const etiquetaTipo = c => (c.variante ? c.variante.tipo : c.tipo === 'minorista' ? 'minorista' : 'mayorista exclusivo');

  // plu → { nombre, costoUnit } de los insumos de un código (para mostrar nombre y costo por línea).
  function infoInsumos(c) {
    const lineas = (c && c.costeo && c.costeo.lineas) || [];
    return new Map(lineas.map(l => [String(l.plu), {
      nombre: ((c.nombres || {})[l.plu]) || ((c.fuentes || {})[l.plu] || {}).nombre || null, costoUnit: l.costoUnit,
    }]));
  }

  P.codModelo = {
    ROLES, TIPOS_VARIANTE, FUENTES_COSTO, fuenteCostoDe, fechaCorta, esEtiquetado, VENTAS, ventaDe, esPlu, filaInsumo, aFilas, errorFilas, aBorrador, validar, aPayload,
    validarVariante, payloadVariante, payloadEdicionVariante, agrupar, resumenVariantes, alternarAbierto, abrirTodos, textoVariantes, estaVisible, payloadMasivo, etiquetaTipo, infoInsumos,
  };
})();
