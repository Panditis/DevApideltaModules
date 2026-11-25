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

  // Código del backend (o {} para un alta) → borrador del formulario.
  function aBorrador(c = {}) {
    return {
      plu: s(c.plu), actualizado: c.actualizado ?? null, tipo: c.tipo || 'minorista', kgMP: s(c.kgMP),
      margenPct: c.margenPct ?? null, variante: c.variante || null, dueno: c.dueno || null, insumos: aFilas(c.insumos),
    };
  }

  // Errores de cliente del formulario de alta/edición (el backend revalida todo).
  function validar(b) {
    const errores = [];
    if (!esPlu(b.plu)) errores.push('El PLU debe ser un número (solo dígitos).');
    if (!b.variante && !(num(b.kgMP) > 0)) errores.push('Los kg de receta usados deben ser mayores a 0.');
    const e = errorFilas(b.insumos);
    return e ? [...errores, e] : errores;
  }

  // Borrador → cuerpo de POST (sin actualizado) o PUT (con actualizado). El dueño de un alta es el que se pasa ({tipo, id}).
  function aPayload(b, dueno) {
    const comun = { plu: b.plu.trim(), insumos: aInsumos(b.insumos), margenPct: b.margenPct, ...(b.actualizado ? { actualizado: b.actualizado } : {}) };
    if (b.variante) return { ...comun, tipo: 'mayorista', variante: b.variante };
    return { ...comun, tipo: b.tipo, dueno: b.dueno || { tipo: dueno.tipo, id: dueno.id }, kgMP: num(b.kgMP) };
  }

  function validarVariante({ plu, unidades }) {
    if (!esPlu(plu)) return 'El PLU debe ser un número (solo dígitos).';
    const n = num(unidades);
    return Number.isInteger(n) && n >= 1 ? null : 'Las unidades deben ser un entero de 1 o más.';
  }

  const payloadVariante = ({ plu, tipo, unidades, deMinorista }) =>
    ({ plu: String(plu).trim(), tipo: 'mayorista', variante: { deMinorista, tipo, unidades: num(unidades) }, insumos: [] });

  // Filas planas [{ c, nivel }]: cada minorista/exclusivo seguido de sus variantes (nivel 1). Una variante cuyo
  // minorista no está en la lista queda suelta en nivel 0.
  function agrupar(codigos) {
    const base = codigos.filter(c => !c.variante).sort(porPlu);
    const vars = codigos.filter(c => c.variante).sort(porPlu);
    const plus = new Set(base.map(c => c.plu));
    const hijas = c => vars.filter(v => v.variante.deMinorista === c.plu).map(v => ({ c: v, nivel: 1 }));
    return [...base.flatMap(c => [{ c, nivel: 0 }, ...hijas(c)]), ...vars.filter(v => !plus.has(v.variante.deMinorista)).map(c => ({ c, nivel: 0 }))];
  }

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
    ROLES, TIPOS_VARIANTE, esPlu, filaInsumo, aFilas, errorFilas, aBorrador, validar, aPayload,
    validarVariante, payloadVariante, agrupar, payloadMasivo, etiquetaTipo, infoInsumos,
  };
})();
