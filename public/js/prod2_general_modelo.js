// Producción v2 · vista general: lógica pura (formato, estado, motivos legibles, precio en vivo, filtros y orden).
// Sin DOM: se prueba en un vm (test/prod2_front.test.js). Usa fmtMoney() de precios_comun.js. Todo inmutable.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const AVISO_VALIDAR = 'Ojo: editar un código o aplicarle insumos masivos borra su validación y hay que volver a validarlo.';
  const ESTADOS = {
    'a-revisar': { texto: 'A revisar', clase: 'bg-warn/10 text-warn', orden: 0 },
    'sin-margen': { texto: 'Sin margen', clase: 'bg-borde/60 text-gris', orden: 1 },
    ok: { texto: 'OK', clase: 'bg-ok/10 text-ok', orden: 2 },
  };
  const MARGEN_MIN = -100;

  const r2 = n => Math.round(n * 100) / 100;
  const num = n => (n == null ? '—' : new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(n));
  const pct = n => (n == null ? '—' : `${num(n)} %`);
  const dinero = n => (n == null ? '—' : `$ ${fmtMoney(n)}`);
  const plus = lista => (lista || []).map(x => (x && typeof x === 'object' ? x.plu : x)).join(', ');
  const sube = v => (v >= 0 ? 'subió' : 'bajó');

  // ── motivos legibles ───────────────────────────────────────────────────────────────────────────
  const TEXTO_MOTIVO = {
    'sin-validar': () => 'Sin validar: nadie confirmó todavía el costo y el precio de este código.',
    'falta-costo': m => `Falta costo de ${plus(m.plus)}`,
    componentes: m => `Cambiaron los componentes${m.nuevos && m.nuevos.length ? `; nuevos: ${plus(m.nuevos)}` : ''}${m.quitados && m.quitados.length ? `; quitados: ${plus(m.quitados)}` : ''}`,
    'costo-plu': m => `Costo de ${m.plu} ${sube(m.variacionPct)} ${pct(Math.abs(m.variacionPct))} (de ${num(m.antes)} a ${num(m.ahora)})`,
    fuente: m => `Cambió la fuente de ${m.plu} (de ${m.antes} a ${m.ahora})`,
    'por-actualizar': m => `El costo de ${m.plu} está por actualizar`,
    costo: m => `El costo del código ${sube(m.variacionPct)} ${pct(Math.abs(m.variacionPct))} (de ${num(m.antes)} a ${num(m.ahora)})`,
  };
  const textoMotivo = m => (TEXTO_MOTIVO[m.tipo] ? TEXTO_MOTIVO[m.tipo](m) : `Cambio: ${m.tipo}`);
  const estadoInfo = e => ESTADOS[e] || ESTADOS['sin-margen'];

  // ── presentación de una fila ───────────────────────────────────────────────────────────────────
  const tipoClave = c => (c.variante ? c.variante.tipo : c.tipo);
  function tipoTexto(c) {
    if (c.variante) return `${c.variante.tipo === 'bulto' ? 'bulto' : 'pack'} · de ${c.variante.deMinorista}`;
    return c.tipo === 'mayorista' ? 'Mayorista exclusivo' : 'Minorista';
  }
  const FUENTES = { receta: 'Receta', familia: 'Familia', mp: 'Materia prima', manual: 'Manual' };
  function fuenteTexto(f) {
    if (!f) return '';
    if (typeof f === 'string') return f;
    if (f.tipo === 'minorista') return `Minorista ${f.plu}`;
    return FUENTES[f.tipo] || f.tipo || '';
  }
  const ventaClave = c => (c.venta === 'kg' ? 'kg' : 'presentacion');
  const ventaTexto = c => (ventaClave(c) === 'kg' ? 'Por kg' : 'Por presentación');
  const duenoClave = c => (c.dueno ? `${c.dueno.tipo}:${c.dueno.id}` : '');
  const duenoTexto = c => (c.dueno ? `${c.dueno.tipo === 'familia' ? 'Familia' : 'Receta'} · ${c.dueno.nombre || c.dueno.id}` : '—');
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
  // Misma fórmula que el backend: costoVenta (por kg si se vende por kg) × (1 + m/100) × (1 + IVA/100 si lleva IVA), redondeado al múltiplo más cercano de `paso`
  // (0 o sin dato = solo centavos). El valor de verdad lo da el servidor al guardar.
  function precioVivo(c, txt, ivaPct, paso) {
    const m = parsearMargen(txt);
    if (!m.ok || m.valor == null || c.costoVenta == null) return null;
    const n = c.costoVenta * (1 + m.valor / 100) * (c.conIva ? 1 + ivaPct / 100 : 1);
    return paso > 0 ? Math.round(n / paso) * paso : r2(n);
  }

  // ── margen de producción (tab Márgenes): márgenes SUMADOS, sin redondeo (el servidor da el valor final) ──────────────────────
  // precio = costoVenta × (1 + mp/100 + ml/100) × (1 + IVA/100 si lleva IVA). null si falta costo o el margen tipeado no es válido/vacío.
  function precioProduccionVivo(c, txt, margenLocales, ivaPct) {
    const m = parsearMargen(txt);
    if (!m.ok || m.valor == null || c.costoVenta == null) return null;
    return r2(c.costoVenta * (1 + m.valor / 100 + (margenLocales || 0) / 100) * (c.conIva ? 1 + (ivaPct || 0) / 100 : 1));
  }
  // Bloquea guardar si el precio calculado supera el de SIGA, o el margen supera el máximo que informa el servidor. Sin precio de SIGA se permite.
  function chequearSigaProduccion(c, txt, margenLocales, ivaPct) {
    const m = parsearMargen(txt);
    if (!m.ok || m.valor == null || c.precioSiga == null) return { supera: false };
    const precio = precioProduccionVivo(c, txt, margenLocales, ivaPct);
    const max = c.margenProduccionMax;
    if ((precio != null && precio > r2(c.precioSiga)) || (max != null && m.valor > max)) {
      return { supera: true, max, texto: `Supera el precio de SIGA${max == null ? '' : ` · máx. ${pct(max)}`}` };
    }
    return { supera: false };
  }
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
      && (!f.tipo || tipoClave(c) === f.tipo) && (!f.dueno || duenoClave(c) === f.dueno) && (!f.estado || c.estado === f.estado) && (!f.venta || ventaClave(c) === f.venta));
  }
  const VALOR = {
    plu: c => c.plu, nombre: c => String(c.nombre || '').toLowerCase(), dueno: c => (c.dueno ? String(c.dueno.nombre || c.dueno.id).toLowerCase() : null),
    tipo: c => tipoTexto(c), venta: c => ventaTexto(c), costo: c => c.costoVenta, margen: c => c.margenPct, precio: c => c.precioVenta, siga: c => c.precioSiga,
    dif: c => { const d = diferencia(c.precioVenta, c.precioSiga); return d && d.abs; },
    estado: c => estadoInfo(c.estado).orden, validado: c => (c.validado ? c.validado.fecha : null),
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
  const contar = lista => ({
    total: lista.length,
    aRevisar: lista.filter(c => c.estado === 'a-revisar').length,
    sinMargen: lista.filter(c => c.estado === 'sin-margen').length,
    ok: lista.filter(c => c.estado === 'ok').length,
  });

  P.genModelo = {
    AVISO_VALIDAR, ESTADOS, num, pct, dinero, textoMotivo, estadoInfo, tipoClave, tipoTexto, ventaClave, ventaTexto, fuenteTexto, duenoTexto, diferencia, textoDif,
    parsearMargen, parsearTolerancia, parsearRedondeo, parsearMargenLocales, precioVivo, precioProduccionVivo, chequearSigaProduccion, filtrarPorDueno, filtrar, ordenar, opcionesDueno, contar,
  };
})();
