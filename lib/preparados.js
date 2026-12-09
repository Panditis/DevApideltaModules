'use strict';
// Preparados de reparto (spec docs/superpowers/specs/2026-12-08-control-repartos-design.md, E1).
// Store data/preparados.json = { eventos: [...] } append-only: los eventos no se borran; se anulan
// (deshacer), se marcan cotizados (cotizadoAt) o vencidos. Todas las funciones puras devuelven
// arrays/objetos nuevos y no mutan la entrada.
const fs = require('fs');


// 'YYYY-MM-DDTHH:MM:SS' en hora local: misma base que las fechas de Siga (CONVERT 120, sin zona).
function ahoraLocal(ms = Date.now()) {
  const d = new Date(ms);
  return new Date(ms - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}
const norm = s => String(s || '').replace(' ', 'T');   // Siga trae espacio, el store usa 'T'
// Clave comparable para fechas con y sin milisegundos (Siga CONVERT 121 = '.mmm'; ahoraLocal y lo
// guardado antes de E3 no los tienen): sin '.mmm' cuenta como '.000', así 'ss' < 'ss.123' y 'ss' == 'ss.000'.
const claveFecha = s => { const t = norm(s); return t.length === 19 ? t + '.000' : t; };
const despues = (a, b) => claveFecha(a) > claveFecha(b);
const r3 = x => Math.round(x * 1000) / 1000;

// ── Código escaneado ──────────────────────────────────────────────────────────
// ponytail: SUPUESTO sin verificar (pregunta 2): etiqueta de balanza EAN-13 = "20" + PLU(5) +
// peso en gramos(5) + dígito verificador. Si la balanza real usa otro formato, ajustar SOLO esto.
const BALANZA_RE = /^20(\d{5})(\d{5})(\d)$/;
function digitoEan13(doce) {
  let s = 0;
  for (let i = 0; i < 12; i++) s += Number(doce[i]) * (i % 2 ? 3 : 1);
  return (10 - (s % 10)) % 10;
}
// ponytail: SUPUESTO: un código de 14 dígitos (DUN/ITF-14) encontrado en Siga es una caja → suma
// cajaPorPlu. Ajustar cuando el usuario pase ejemplos reales de cajas.
function parsearCodigo(codigo) {
  const c = String(codigo || '').trim();
  const m = BALANZA_RE.exec(c);
  if (m && digitoEan13(c) === Number(m[3])) return { tipo: 'balanza', plu: Number(m[1]), cant: Number(m[2]) / 1000 };
  return { tipo: 'barras', codigo: c, caja: /^\d{14}$/.test(c) };
}

// ── Estado ────────────────────────────────────────────────────────────────────
// Vigente = cuenta para la flag. Se limpia (deja de ser vigente) cuando el corte de la sucursal es
// >= su cotización. recByKey = cortePorSuc() (E3): hasta del último encargo procesado; REC-SUC solo
// para sucursales sin encargos. >= porque hasta = fecha de la última cotización incluida.
function esVigente(e, recByKey) {
  if (e.anulado || e.vencido) return false;
  return !(e.cotizadoAt && recByKey && recByKey[e.suc] && !despues(e.cotizadoAt, recByKey[e.suc]));
}
function vigentes(eventos, recByKey) { return eventos.filter(e => esVigente(e, recByKey)); }
const pendiente = e => !e.anulado && !e.vencido && !e.cotizadoAt;

// Total por suc+plu: { [suc]: { [plu]: { cant, meta, extra, estado } } }. meta/extra = los del primer
// evento vigente (meta se congela al primer escaneo). Total <= 0 (ajuste a cero) = sin preparado.
function totales(eventos, recByKey) {
  const out = {};
  for (const e of vigentes(eventos, recByKey)) {
    const s = (out[e.suc] = out[e.suc] || {});
    const g = s[e.plu] || (s[e.plu] = { cant: 0, meta: e.meta ?? null, extra: !!e.extra, todoCotizado: true });
    g.cant += Number(e.cant) || 0;
    if (!e.cotizadoAt) g.todoCotizado = false;
  }
  const res = {};
  for (const [suc, porPlu] of Object.entries(out)) {
    for (const [plu, g] of Object.entries(porPlu)) {
      const cant = r3(g.cant);
      if (cant <= 0) continue;
      // Parcial gana: un preparado marcado cotizado al escanear (cotizado sin preparar) sigue mostrando lo que falta.
      const estado = g.meta != null && cant < g.meta ? 'parcial' : (g.todoCotizado ? 'cotizado' : 'completo');
      (res[suc] = res[suc] || {})[plu] = { cant, meta: g.meta, extra: g.extra, estado };
    }
  }
  return res;
}

// Resta de stock Central por plu: solo lo preparado SIN cotizar (cotizado ya descontó Central en
// Siga; restarlo sería doble). Piso 0 por sucursal (un ajuste negativo no regala stock).
function restoPorPlu(eventos, recByKey) {
  const porSuc = {};
  for (const e of vigentes(eventos, recByKey)) {
    if (e.cotizadoAt) continue;
    const k = e.suc + '|' + e.plu;
    porSuc[k] = (porSuc[k] || 0) + (Number(e.cant) || 0);
  }
  const out = {};
  for (const [k, v] of Object.entries(porSuc)) {
    const plu = k.split('|')[1];
    if (v > 0) out[plu] = r3((out[plu] || 0) + v);
  }
  return out;
}

// Vencidos de una sucursal desde `desdeMs`, para avisar; se omiten los plu con preparado vigente.
function vencidos(eventos, suc, recByKey, desdeMs) {
  const vig = totales(eventos, recByKey)[suc] || {};
  const g = {};
  for (const e of eventos) {
    if (e.suc !== suc || e.anulado || !e.vencido || vig[e.plu]) continue;
    const x = g[e.plu] || (g[e.plu] = { plu: e.plu, cant: 0, ultimo: e.ts });
    x.cant = r3(x.cant + (Number(e.cant) || 0));
    if (despues(e.ts, x.ultimo)) x.ultimo = e.ts;
  }
  return Object.values(g).filter(x => x.cant > 0 && new Date(norm(x.ultimo)).getTime() >= desdeMs);
}

// Desde cuándo buscar cotizaciones: ts más viejo de lo pendiente por sucursal ({ suc: ts }).
function desdePendientes(eventos) {
  const out = {};
  for (const e of eventos) if (pendiente(e) && (!out[e.suc] || despues(out[e.suc], e.ts))) out[e.suc] = e.ts;
  return out;
}

// cot = { [suc]: { [plu]: { primera, ultima, cant? } } } (cotizadoDesde; neto <= 0 no vincula). Vínculo: misma suc+plu, cotización
// con Fecha > ts del evento. ponytail: solo se conocen primera y última cotización desde el pendiente
// más viejo; si la primera es anterior al evento se usa la última (aproximado; alcanza para la flag).
function aplicarCotizado(eventos, cot) {
  let cambio = false;
  const nuevos = eventos.map(e => {
    if (!pendiente(e)) return e;
    const c = cot && cot[e.suc] && cot[e.suc][e.plu];
    const f = c && !(c.cant <= 0) && [c.primera, c.ultima].find(x => x && despues(x, e.ts));
    if (!f) return e;
    cambio = true;
    return { ...e, cotizadoAt: norm(f) };
  });
  return cambio ? nuevos : eventos;
}

// Pendiente (sin cotizar) liberado: después de prepararlo hubo una facturación a la sucursal y después
// una recepción, y este producto no se facturó → vencido (deja de marcar Prep y de restar Central).
// factAntesRec = { suc: fecha de la última COTIZACION anterior al último REC-SUC } (ultimaCotizacionEntre).
function marcarVencidos(eventos, factAntesRec) {
  let cambio = false;
  const nuevos = eventos.map(e => {
    const f = factAntesRec && factAntesRec[e.suc];
    if (!pendiente(e) || !f || !despues(f, e.ts)) return e;
    cambio = true;
    return { ...e, vencido: true };
  });
  return cambio ? nuevos : eventos;
}

// cotizadoAt: solo al escanear algo ya cotizado sin preparar (la cotización es anterior a la marca y
// ya descontó Central en Siga; sin esto el preparado restaría doble).
function agregarEvento(eventos, { suc, plu, cant, meta = null, extra = false, tipo, usuario = null, ts = ahoraLocal(), cotizadoAt = null }) {
  const id = eventos.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1;
  const ev = { id, suc, plu: Number(plu), cant: r3(Number(cant)), meta: meta == null ? null : Number(meta),
    extra: !!extra, tipo, usuario, ts, anulado: false, cotizadoAt: cotizadoAt ? norm(cotizadoAt) : null };
  return [...eventos, ev];
}

// cotizadoAt para un evento nuevo de suc+plu. cot = cotización desde el último REC-SUC ({ ultima }) o
// null. Si ya hay cotización y el grupo vigente no tiene nada pendiente (no hay grupo, o todo ya
// vinculado), el evento nace cotizado: esa cotización ya descontó Central. Con pendientes se deja
// que aplicarCotizado vincule. ponytail: sin comparar cantidades (unidades de Siga vs kg sin verificar).
function cotizadoAlAgregar(eventos, recByKey, suc, plu, cot) {
  if (!cot || !cot.ultima) return null;
  const hayPendiente = vigentes(eventos, recByKey).some(e => e.suc === suc && e.plu === Number(plu) && !e.cotizadoAt);
  return hayPendiente ? null : norm(cot.ultima);
}

// Anula el último evento vigente del usuario en la sucursal (cotizado incluido: el cotizado sin
// preparar nace cotizado). null si no hay nada para deshacer.
function deshacer(eventos, suc, usuario, recByKey) {
  for (let i = eventos.length - 1; i >= 0; i--) {
    const e = eventos[i];
    if (e.suc === suc && e.usuario === usuario && esVigente(e, recByKey)) {
      return { eventos: eventos.map((x, j) => (j === i ? { ...x, anulado: true } : x)), evento: e };
    }
  }
  return null;
}

// ── Persistencia ──────────────────────────────────────────────────────────────
// Sync a propósito: la ruta hace todos los await (Siga) ANTES y después lee-modifica-escribe sin
// ceder el event loop, así dos escaneos simultáneos no se pisan.
function leer(ruta) {
  let txt;
  try { txt = fs.readFileSync(ruta, 'utf8'); }
  catch (err) { if (err.code === 'ENOENT') return { eventos: [] }; throw err; }
  const d = JSON.parse(txt);   // corrupto → error explícito; nunca se sobrescribe con vacío
  if (!d || !Array.isArray(d.eventos)) throw new Error(`${ruta}: sin array "eventos"`);
  return d;
}
// ponytail: tmp + rename sin reintentos; si Windows bloquea el rename (antivirus) el request da 500 y no se pierde nada.
function escribir(ruta, store) {
  const tmp = `${ruta}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, ruta);
}

module.exports = { ahoraLocal, claveFecha, parsearCodigo, esVigente, vigentes, totales, restoPorPlu, vencidos,
  desdePendientes, aplicarCotizado, marcarVencidos, agregarEvento, cotizadoAlAgregar, deshacer, leer, escribir };
