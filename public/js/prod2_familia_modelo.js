// Producción v2 · modelo puro de una familia (solo envasado), sin DOM: borrador del formulario, validaciones de
// cliente, payload de POST/PUT y costo local = costo base (misma cuenta que costoFamilia de lib/prod2_costeo.js). Todo inmutable; el backend revalida y es quien valúa PLU nuevos.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const FUENTE = { manual: 'manual', reventa: 'reventa', fraccionado: 'fraccionado', siga: 'SIGA' };
  const num = v => P.costeo.num(v);
  const s = v => (v == null ? '' : String(v));
  const vacio = v => s(v).trim() === '';
  const r2 = n => Math.round(n * 100) / 100;
  const esPlu = v => /^\d+$/.test(s(v).trim());
  const esCosto = v => vacio(v) || (num(v) != null && num(v) >= 0);

  // Entidad del backend (o {} para una nueva) → borrador con todo en strings.
  function aBorrador(f = {}) {
    return {
      id: f.id ?? null,
      actualizado: f.actualizado ?? null,
      nombre: s(f.nombre),
      pluBase: s(f.pluBase),
      costoBaseManual: s(f.costoBaseManual),
      costosEnvasado: P.ui.conceptos.aLista(f.costosEnvasado),
      ...P.ui.tiempos.aBorrador(f),
    };
  }

  // Errores de cliente (nombre, PLU numérico, costos >= 0). El backend revalida (PLU en SIGA, PLU v2).
  function validar(b) {
    const errores = [];
    if (!b.nombre.trim()) errores.push('La familia necesita un nombre.');
    if (!esPlu(b.pluBase)) errores.push('El PLU base debe ser un número (solo dígitos).');
    if (!esCosto(b.costoBaseManual)) errores.push('El costo base manual debe ser un número mayor o igual a 0.');
    return [...errores, ...P.ui.conceptos.validar(b.costosEnvasado, 'Costos de envasado'), ...P.ui.tiempos.validar(b)];
  }

  // Borrador → cuerpo de POST (sin `actualizado`) o PUT (con `actualizado`, obligatorio en el backend).
  function aPayload(b) {
    return {
      nombre: b.nombre.trim(),
      pluBase: b.pluBase.trim(),
      costoBaseManual: vacio(b.costoBaseManual) ? null : num(b.costoBaseManual),
      costosEnvasado: P.ui.conceptos.aPayload(b.costosEnvasado),
      ...P.ui.tiempos.aPayload(b),
      ...(b.actualizado ? { actualizado: b.actualizado } : {}),
    };
  }

  // Un input del formulario → borrador nuevo (data-fcampo).
  function aplicarCambio(b, el) {
    const d = el.dataset;
    if (d.fcampo) return { ...b, [d.fcampo]: el.value };
    return b;
  }

  // GET /familias/:id → { costo, fuente } del PLU base según las fuentes (sin el manual), o null.
  // Solo vale si el PLU del borrador sigue siendo el guardado: con otro PLU el costo se valúa al guardar.
  function fuenteBase(detalle, pluBase) {
    if (!detalle || s(detalle.pluBase) !== pluBase.trim()) return null;
    const f = (detalle.fuentes || {})[detalle.pluBase];
    if (f && typeof f.costo === 'number') return { costo: f.costo, fuente: f.fuente };
    // Sin `fuentes` (la lista no las trae): sirve el costo base guardado si no era el manual.
    const c = detalle.costeo;
    return !f && c && c.costoBaseKg != null && c.fuenteBase !== 'manual' ? { costo: c.costoBaseKg, fuente: c.fuenteBase } : null;
  }

  // Costo local: base manual (si hay) pisa a la de fuentes; costoKg = null si falta la base.
  function calcular(b, fuente) {
    const manual = vacio(b.costoBaseManual) ? null : num(b.costoBaseManual);
    const base = manual != null && manual >= 0 ? { costo: manual, fuente: 'manual' } : fuente;
    const costoBaseKg = base ? base.costo : null;
    const envasadoKg = P.ui.conceptos.subtotal(b.costosEnvasado);
    const tiempos = P.ui.tiempos.calcular(b, P.ui.tiempos.KG_FAMILIA); // horas cada 100 kg
    return {
      costoBaseKg, envasadoKg, tiempos, fuenteBase: base ? base.fuente : null,
      costoKg: costoBaseKg == null || tiempos.sinCatalogo ? null : r2(costoBaseKg + tiempos.crudoKg + envasadoKg),
      faltantes: costoBaseKg == null ? [b.pluBase.trim() || 'sin PLU'] : [],
    };
  }

  // Nombre del PLU base según SIGA (nombres[plu] o fuentes[plu].nombre) o null; solo si el PLU sigue siendo el guardado.
  function nombreBase(detalle, pluBase) {
    if (!detalle || s(detalle.pluBase) !== s(pluBase).trim()) return null;
    const p = detalle.pluBase;
    return (detalle.nombres || {})[p] || ((detalle.fuentes || {})[p] || {}).nombre || null;
  }

  P.famModelo = { FUENTE, esPlu, aBorrador, validar, aPayload, aplicarCambio, fuenteBase, calcular, nombreBase };
})();
