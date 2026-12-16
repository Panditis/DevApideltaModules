// Producción v2 · vista general: lógica pura (formato, estado del precio, márgenes de producción, filtros y orden).
// Sin DOM: se prueba en un vm (test/prod2_front.test.js). Usa fmtMoney() de precios_comun.js. Todo inmutable.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  // Estado de cada código en la vista general (solo lectura; sale de Márgenes). Mismos colores que la columna de precio de Márgenes.
  const ESTADOS = {
    baja: { texto: 'Baja', clase: 'bg-crit/10 text-crit', orden: 0 },
    sube: { texto: 'Sube', clase: 'bg-warn/10 text-warn', orden: 1 },
    'sin-validar': { texto: 'Sin validar', clase: 'bg-borde/60 text-gris', orden: 2 },
    'sin-margen': { texto: 'Sin margen', clase: 'bg-borde/60 text-gris', orden: 3 },
    'sin-base': { texto: 'Sin precio minorista', clase: 'bg-borde/60 text-gris', orden: 3 },
    'sin-descuento': { texto: 'Sin descuento', clase: 'bg-borde/60 text-gris', orden: 4 },
    'sin-costo': { texto: 'Sin costo', clase: 'bg-borde/60 text-gris', orden: 5 },
    validado: { texto: 'Validado', clase: 'bg-ok/10 text-ok', orden: 6 },
  };
  const TOLERANCIA_SIGA = 0.005;
  // Solo la variante (pack/bulto) lleva descuento, sobre el precio final del minorista (sin IVA). El mayorista exclusivo va directo con su margen, sin descuento.
  const esVariante = c => !!c.variante;
  const esMayorista = c => esVariante(c) || c.tipo === 'mayorista';
  const esExclusivo = c => !esVariante(c) && c.tipo === 'mayorista';
  // Falta la base del precio: precio SIGA del minorista (variante) o margen de producción (resto).
  const sinBase = c => (esVariante(c) ? c.precioSinDescuento == null : margenEfectivo(c) == null);
  const margenEfectivo = c => (c.margenProduccionEfectivo !== undefined ? c.margenProduccionEfectivo : c.margenProduccion);
  const MARGEN_MIN = -100;

  const r2 = n => Math.round(n * 100) / 100;
  const num = n => (n == null ? '—' : new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(n));
  const pct = n => (n == null ? '—' : `${num(n)} %`);
  const dinero = n => (n == null ? '—' : `$ ${fmtMoney(n)}`);
  // ── presentación de una fila ───────────────────────────────────────────────────────────────────
  const tipoClave = c => (c.variante ? c.variante.tipo : c.tipo);
  function tipoTexto(c) {
    if (c.variante) return `${c.variante.tipo === 'bulto' ? 'bulto' : 'pack'} · de ${c.variante.deMinorista}`;
    return c.tipo === 'mayorista' ? 'Mayorista exclusivo' : 'Minorista';
  }
  const ventaClave = c => (c.venta === 'kg' ? 'kg' : 'presentacion');
  const duenoClave = c => (c.dueno ? `${c.dueno.tipo}:${c.dueno.id}` : '');
  const duenoTipoTexto = d => ({ familia: 'Familia', etiquetado: 'Solo etiquetado' }[d.tipo] || 'Receta');
  const duenoTexto = c => (c.dueno ? `${duenoTipoTexto(c.dueno)} · ${c.dueno.nombre || c.dueno.id}` : '—');
  const diferencia = (precio, siga) => (precio == null || siga == null ? null : { abs: r2(precio - siga), pct: siga ? r2(((precio - siga) / siga) * 100) : null });
  const conSigno = n => `${n > 0 ? '+' : ''}${num(n)}`;
  const textoDif = d => (d ? `${conSigno(d.abs)}${d.pct == null ? '' : ` (${conSigno(d.pct)} %)`}` : '—');

  // ── números tipeados ───────────────────────────────────────────────────────────────────────────
  function leerNumero(txt) {
    const t = String(txt ?? '').trim().replace(',', '.');
    if (t === '') return { vacio: true };
    const n = Number(t);
    return Number.isFinite(n) ? { n } : { malo: true };
  }
  function parsearMargen(txt) {
    const r = leerNumero(txt);
    if (r.vacio) return { ok: true, valor: null };
    if (r.malo || !(r.n > MARGEN_MIN)) return { ok: false, error: 'El margen tiene que ser un número mayor a -100, o quedar vacío.' };
    return { ok: true, valor: r.n };
  }
  // Descuento de mayoristas: 0 ≤ d < 100, o vacío (sin definir).
  function parsearDescuento(txt) {
    const r = leerNumero(txt);
    if (r.vacio) return { ok: true, valor: null };
    if (r.malo || r.n < 0 || r.n >= 100) return { ok: false, error: 'El descuento tiene que ser un número de 0 a menos de 100, o quedar vacío.' };
    return { ok: true, valor: r.n };
  }
  function parsearTolerancia(txt) {
    const r = leerNumero(txt);
    if (r.vacio || r.malo || r.n < 0 || r.n > 100) return { ok: false, error: 'La tolerancia tiene que ser un número entre 0 y 100.' };
    return { ok: true, valor: r.n };
  }
  function parsearRedondeo(txt) {
    const r = leerNumero(txt);
    if (r.vacio || r.malo || r.n < 0 || r.n > 100000) return { ok: false, error: 'El redondeo tiene que ser un número entre 0 y 100000.' };
    return { ok: true, valor: r.n };
  }
  // ── margen de producción (tab Márgenes): márgenes SUMADOS, sin redondeo (el servidor da el valor final) ──────────────────────
  // Minorista: costoVenta × (1 + mp/100 + ml/100), SIN IVA (Producción no usa IVA). null si falta costo o el margen tipeado no es válido/vacío.
  // Variante pack/bulto: c.precioSinDescuento (precio final del minorista sin IVA, lo calcula el servidor) × (1 − d/100); sin margenes ni costo.
  // Mayorista exclusivo: costoVenta × (1 + mp/100), sin margen de locales ni descuento.
  // txtDesc undefined = el descuento guardado en el código.
  // baseVar (opcional, solo variantes): base de descuento viva (ver baseVarianteViva); undefined = c.precioSinDescuento, null = sin base.
  // ivaPct: parámetro heredado, se ignora (Producción no tiene IVA).
  function precioProduccionVivo(c, txt, margenLocales, ivaPct, txtDesc, baseVar) {
    if (esVariante(c)) {
      const d = txtDesc === undefined ? { ok: true, valor: c.descuentoPct == null ? null : c.descuentoPct } : parsearDescuento(txtDesc);
      if (!d.ok || d.valor == null) return null;
      const desc = 1 - d.valor / 100;
      const base = baseVar === undefined ? c.precioSinDescuento : baseVar;
      return base == null ? null : r2(base * desc);
    }
    if (c.costoVenta == null) return null;
    const m = parsearMargen(txt);
    if (!m.ok || m.valor == null) return null;
    const ml = esExclusivo(c) ? 0 : (margenLocales || 0);
    return r2(c.costoVenta * (1 + m.valor / 100 + ml / 100));
  }
  // Base de descuento viva de una variante. Con base 'precio-minorista' (minorista validado) sigue el margen tipeado del minorista:
  // r2(r2(costoVenta) × (1 + m/100 + ml/100) × f), sin IVA, igual que el servidor. ivaPct se ignora. null si el margen no parsea; si no, el precioSinDescuento del servidor.
  function baseVarianteViva(variante, minorista, txtMargenMin, ml, ivaPct) {
    if (variante.baseDescuento !== 'precio-minorista') return variante.precioSinDescuento;
    const m = parsearMargen(txtMargenMin);
    if (!m.ok || m.valor == null || minorista.costoVenta == null) return null;
    const f = factorUnidad(variante, minorista);
    if (f == null) return null;
    return r2(r2(minorista.costoVenta) * (1 + m.valor / 100 + (ml || 0) / 100) * f);
  }
  // Venta ausente = 'presentacion'. Idéntica a la del servidor.
  const ventaDe = c => (c && c.venta === 'kg' ? 'kg' : 'presentacion');
  // Factor para pasar la base del minorista a la unidad de la variante (idéntica a la del servidor): kg del paquete si el minorista vende
  // por kg y la variante no; 1/kg en el caso inverso; 1 si venden igual; null si hacen falta los kg y no son válidos.
  function factorUnidad(variante, minorista) {
    const vv = ventaDe(variante), vm = ventaDe(minorista);
    if (vv === vm) return 1;
    const k = Number(minorista && minorista.kgMP);
    if (!(k > 0) || !Number.isFinite(k)) return null;
    return vm === 'kg' ? k : 1 / k;
  }
  // Precio expresado en la unidad del minorista (referencia): precio / factorUnidad. null si falta precio o factor, o si el factor no convierte nada.
  const precioEquivalenteMinorista = (precio, f) => (precio == null || f == null || !(f > 0) || f === 1 ? null : r2(precio / f));
  // Advierte (no bloquea) si el precio calculado supera el de SIGA, o el margen supera el máximo que informa el servidor. Sin precio de SIGA no hay aviso.
  // Variantes: se valida el precio contra SIGA + 0,005 y el aviso informa el descuento mínimo (descuentoMin del servidor). El exclusivo se chequea como minorista (sin margen de locales).
  function chequearSigaProduccion(c, txt, margenLocales, ivaPct, txtDesc) {
    if (c.precioSiga == null) return { supera: false };
    if (esVariante(c)) {
      const precio = precioProduccionVivo(c, txt, margenLocales, ivaPct, txtDesc);
      if (precio == null || precio <= c.precioSiga + TOLERANCIA_SIGA) return { supera: false };
      const min = c.descuentoMin;
      return { supera: true, min, texto: `Supera el precio de SIGA${min == null ? '' : ` · descuento mín. ${pct(min)}`}` };
    }
    const m = parsearMargen(txt);
    if (!m.ok || m.valor == null) return { supera: false };
    const precio = precioProduccionVivo(c, txt, margenLocales, ivaPct);
    const max = c.margenProduccionMax;
    if ((precio != null && precio > r2(c.precioSiga)) || (max != null && m.valor > max)) {
      return { supera: true, max, texto: `Supera el precio de SIGA${max == null ? '' : ` · máx. ${pct(max)}`}` };
    }
    return { supera: false };
  }
  // Estado del precio de venta calculado (tab Márgenes). Referencia: el precio validado si existe, si no el de SIGA.
  // 'validado' (igual al validado) | 'baja' | 'sube' | 'igual' (igual a SIGA sin validar) | null (sin precio o sin referencia).
  function estadoPrecioProduccion(precio, c) {
    if (precio == null) return null;
    // Snapshot viejo de mayorista (sin descuentoPct): no sirve de referencia hasta revalidar; se compara contra SIGA.
    const snap = c.validadoProduccion;
    const v = snap && snap.precio != null && !(esVariante(c) && snap.descuentoPct == null) ? snap.precio : null;
    const ref = v != null ? v : c.precioSiga;
    if (ref == null) return null;
    const d = precio - ref;
    if (Math.abs(d) < 0.005) return v != null ? 'validado' : 'igual';
    return d < 0 ? 'baja' : 'sube';
  }
  // Estado de la fila en la vista general: sin costo > sin base/margen > baja/sube/validado (vs validado, o SIGA) > sin validar.
  function estadoVista(c) {
    if (c.costoVenta == null) return 'sin-costo';
    if (sinBase(c)) return esVariante(c) ? 'sin-base' : 'sin-margen';
    if (esVariante(c) && c.descuentoPct == null) return 'sin-descuento';
    const e = estadoPrecioProduccion(c.precioProduccion, c);
    return e == null || e === 'igual' ? 'sin-validar' : e;
  }
  const duenoNombre = c => (c.dueno ? String(c.dueno.nombre || c.dueno.id) : '—');
  const filtrarPorDueno = (lista, d) => lista.filter(c => c.dueno && c.dueno.tipo === d.tipo && String(c.dueno.id) === String(d.id));
  function parsearMargenLocales(txt) {
    const r = leerNumero(txt);
    if (r.vacio || r.malo || r.n < 0 || r.n > 1000) return { ok: false, error: 'El margen de locales tiene que ser un número entre 0 y 1000.' };
    return { ok: true, valor: r.n };
  }

  // ── filtros, orden y conteos ───────────────────────────────────────────────────────────────────
  function filtrar(lista, f) {
    const q = String(f.texto || '').trim().toLowerCase();
    return lista.filter(c => (!q || c.plu.toLowerCase().includes(q) || String(c.nombre || '').toLowerCase().includes(q))
      && (!f.tipo || tipoClave(c) === f.tipo) && (!f.dueno || duenoClave(c) === f.dueno) && (!f.estado || estadoVista(c) === f.estado) && (!f.venta || ventaClave(c) === f.venta));
  }
  const VALOR = {
    plu: c => c.plu, nombre: c => String(c.nombre || '').toLowerCase(), dueno: c => (c.dueno ? String(c.dueno.nombre || c.dueno.id).toLowerCase() : null),
    tipo: c => tipoTexto(c), costo: c => c.costoVenta, precio: c => c.precioProduccion, siga: c => c.precioSiga,
    estado: c => ESTADOS[estadoVista(c)].orden, validado: c => (c.validadoProduccion ? c.validadoProduccion.fecha : null),
  };
  const comparar = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'es', { numeric: true }));
  function ordenar(lista, { col, dir }) {
    const valor = VALOR[col] || VALOR.plu;
    const signo = dir === 'desc' ? -1 : 1;
    return [...lista].sort((x, y) => {
      const a = valor(x), b = valor(y);
      if (a == null || b == null) return a == null && b == null ? comparar(x.plu, y.plu) : (a == null ? 1 : -1); // vacíos siempre al final
      return comparar(a, b) * signo || comparar(x.plu, y.plu);
    });
  }
  function opcionesDueno(lista) {
    const mapa = new Map(lista.filter(c => c.dueno).map(c => [duenoClave(c), duenoTexto(c)]));
    return [...mapa].map(([clave, texto]) => ({ clave, texto })).sort((a, b) => a.texto.localeCompare(b.texto, 'es'));
  }
  const contar = lista => {
    const n = e => lista.filter(c => estadoVista(c) === e).length;
    return { total: lista.length, baja: n('baja'), sube: n('sube'), sinValidar: n('sin-validar'), sinMargen: n('sin-margen'), sinBase: n('sin-base'), sinDescuento: n('sin-descuento'), sinCosto: n('sin-costo'), validado: n('validado') };
  };

  // ── export de cambios (mismo formato que "Exportar decididos" de Reventa: Codigo, Nombre, Costo, Venta) ──────────────────────
  const ENCABEZADO_EXPORT = ['Codigo', 'Nombre', 'Costo', 'Venta'];
  // Precio de venta mostrado y exportado: redondeado al múltiplo `redondeo` (misma regla que lib/precios_esquema.js redondearMultiplo; 0 = r2).
  const aMultiplo = (n, redondeo) => (n == null ? null : (redondeo > 0 ? Math.round(n / redondeo) * redondeo : r2(n)));
  const precioRedondeado = (c, redondeo) => aMultiplo(c.precioProduccion, redondeo);
  const costoRedondeado = (c, redondeo) => aMultiplo(c.costoVenta, redondeo); // costo mostrado y exportado: mismo múltiplo que el precio
  const hayCambio = (c, redondeo) => { const p = precioRedondeado(c, redondeo); return p != null && (c.precioSiga == null || Math.abs(p - c.precioSiga) >= TOLERANCIA_SIGA); };
  const filaExport = (c, redondeo) => [/^\d+$/.test(c.plu) ? Number(c.plu) : c.plu, c.nombre || '', costoRedondeado(c, redondeo), precioRedondeado(c, redondeo)];
  function listasExportCambios(lista, redondeo) {
    const filas = lista.filter(c => hayCambio(c, redondeo));
    const de = tipo => [ENCABEZADO_EXPORT, ...filas.filter(c => tipoClave(c) === tipo).map(c => filaExport(c, redondeo))];
    return { minorista: de('minorista'), mayorista: de('mayorista'), pack: de('pack'), bulto: de('bulto'), todo: [ENCABEZADO_EXPORT, ...filas.map(c => filaExport(c, redondeo))] };
  }

  P.genModelo = {
    listasExportCambios, hayCambio, precioRedondeado, costoRedondeado, ESTADOS, esVariante, esMayorista, esExclusivo, margenEfectivo, sinBase, parsearDescuento, num, pct, dinero, tipoClave, tipoTexto, ventaClave, duenoTexto, duenoTipoTexto, duenoNombre, diferencia, textoDif,
    parsearMargen, parsearTolerancia, parsearRedondeo, parsearMargenLocales, precioProduccionVivo, baseVarianteViva, factorUnidad, precioEquivalenteMinorista, ventaDe, chequearSigaProduccion, estadoPrecioProduccion, estadoVista, filtrarPorDueno, filtrar, ordenar, opcionesDueno, contar,
  };
})();
