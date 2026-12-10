'use strict';
// Control de repartos por facturación (2026-12-09). Cada COTIZACION de Central a una sucursal se
// controla por separado: la sucursal abre un control de esa facturación, escanea o tilda cada
// producto y lo cierra. Central ve los cerrados, ajusta diferencias y baja un REC-SUC por sucursal
// con los cerrados listos; esos quedan "pendientes de cargar en Siga" (exportadoAt) hasta que Central
// los marca cerrados (estado 'procesado') a mano.
// Store data/recepciones.json = { seq, controles: [...] }. Funciones puras: devuelven objetos nuevos y
// nunca mutan la entrada. Los errores de negocio llevan .status (400/404/409) para la ruta.
const fs = require('fs');
const { ahoraLocal, escribir } = require('./preparados');

const r3 = x => Math.round(x * 1000) / 1000;
const httpError = (status, msg, extra) => Object.assign(new Error(msg), { status, extra });
// Cantidad que va al REC-SUC: la fijada por Central al ajustar, si no la recibida por la sucursal.
const cantFinal = l => (l.final != null ? l.final : l.recibido);

// ── Facturaciones ─────────────────────────────────────────────────────────────
// facturas = [{ comprobante, fecha, lineas: [{ plu, nombre, cant }] }] de Siga (facturasDesde) para una
// sucursal; controles = los del store. Devuelve las facturaciones no procesadas, cada una con su
// estado: 'sin_controlar' | 'abierto' | 'cerrado'. Un control abierto/cerrado se lista aunque su
// factura ya no venga de Siga (quedó antes del corte). Orden: fecha ascendente.
function facturacionesPendientes(facturas, controles, suc) {
  const deSuc = controles.filter(c => c.suc === suc);
  const porComp = new Map(deSuc.map(c => [c.comprobante, c]));
  const out = [];
  for (const f of facturas) {
    const c = porComp.get(f.comprobante);
    if (c && c.estado === 'procesado') continue;
    out.push(c ? resumenControl(c) : { comprobante: f.comprobante, fecha: f.fecha, productos: f.lineas.length, estado: 'sin_controlar', controlId: null });
  }
  const vistos = new Set(facturas.map(f => f.comprobante));
  for (const c of deSuc) if (c.estado !== 'procesado' && !vistos.has(c.comprobante)) out.push(resumenControl(c));
  return out.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || String(a.comprobante).localeCompare(String(b.comprobante)));
}
function resumenControl(c) {
  return { comprobante: c.comprobante, fecha: c.fecha, productos: c.lineas.length, estado: c.estado, controlId: c.id, resumen: resumen(c),
    cerradoPor: c.cerradoPor || null, cerradoAt: c.cerradoAt || null };
}

// Abre el control de una facturación. 409 si ya existe; 400 si la factura no tiene productos.
function abrir(store, { suc, idSucursal, factura, usuario = null, ts = ahoraLocal() }) {
  if (store.controles.some(c => c.suc === suc && c.comprobante === factura.comprobante))
    throw httpError(409, `La facturación ${factura.comprobante} ya tiene un control.`);
  const lineas = (factura.lineas || []).filter(l => r3(Number(l.cant) || 0) > 0)
    .map(l => ({ plu: Number(l.plu), nombre: l.nombre || '', enviado: r3(Number(l.cant)), recibido: r3(Number(l.cant)),
      escaneado: 0, revisado: false, origen: null }))
    .sort((a, b) => a.plu - b.plu);
  if (!lineas.length) throw httpError(400, 'La facturación no tiene productos para controlar.');
  const id = (Number(store.seq) || 0) + 1;
  const control = { id, suc, idSucursal, comprobante: factura.comprobante, fecha: factura.fecha, estado: 'abierto',
    creadoPor: usuario, creadoAt: ts, cerradoPor: null, cerradoAt: null, lineas };
  return { store: { ...store, seq: id, controles: [...store.controles, control] }, control };
}

// ── Renglones (sucursal) ──────────────────────────────────────────────────────
function exigirAbierto(control) {
  if (control.estado !== 'abierto') throw httpError(409, `El control ${control.id} no está abierto.`);
}
function conLinea(control, plu, cambiar) {
  exigirAbierto(control);
  const i = control.lineas.findIndex(l => l.plu === Number(plu));
  if (i < 0) throw httpError(404, `El PLU ${plu} no está en la facturación.`);
  const linea = cambiar(control.lineas[i]);
  return { control: { ...control, lineas: control.lineas.map((l, j) => (j === i ? linea : l)) }, linea };
}
// Tildar confirma el recibido actual (precargado = facturado, o lo escaneado).
// Re-tildar uno ya revisado conserva su origen (faltante/corregir/escaneo): no se pierde lo ingresado.
const tildar = (control, plu) => conLinea(control, plu, l => ({ ...l, revisado: true, origen: l.revisado ? l.origen : 'tilde' }));
// Corregir fija recibido y confirma (≠ facturado → diferencia).
const corregir = (control, plu, recibido) => conLinea(control, plu, l => ({ ...l, recibido: r3(recibido), revisado: true, origen: 'corregir' }));

// Faltante: con `cant` → recibido = facturado − cant (piso 0); sin `cant` → lo no controlado falta,
// recibido = lo controlado (corregido o escaneado; 0 si nada). Siempre confirma.
const controlado = l => (l.origen === 'corregir' ? l.recibido : l.escaneado || 0);
// Con sobrante (controlado > facturado) no hay faltante: pisarlo borraría lo que sobró → 400.
const faltante = (control, plu, cant = null) => conLinea(control, plu, l => {
  if (controlado(l) > l.enviado) throw httpError(400, `${l.nombre || 'El PLU ' + l.plu} tiene sobrante: usá Corregir.`);
  return { ...l, recibido: r3(cant == null ? controlado(l) : Math.max(0, l.enviado - cant)), revisado: true, origen: 'faltante' };
});

// Escaneo: acumula; desde el primer escaneo recibido = escaneado. Llegar a lo facturado autotilda
// (aviso 'completo'); pasarse avisa 'sobra'; plu fuera de la facturación → renglón enviado 0 ('noVenia').
function escanear(control, { plu, nombre = '', cant }) {
  exigirAbierto(control);
  const i = control.lineas.findIndex(l => l.plu === Number(plu));
  const previa = i >= 0 ? control.lineas[i]
    : { plu: Number(plu), nombre, enviado: 0, recibido: 0, escaneado: 0, revisado: false, origen: null };
  const escaneado = r3(previa.escaneado + Number(cant));
  const aviso = previa.enviado === 0 ? 'noVenia'
    : escaneado === previa.enviado ? 'completo' : escaneado > previa.enviado ? 'sobra' : null;
  const linea = { ...previa, escaneado, recibido: escaneado, revisado: escaneado >= previa.enviado, origen: 'escaneo' };
  const lineas = i >= 0 ? control.lineas.map((l, j) => (j === i ? linea : l)) : [...control.lineas, linea];
  return { control: { ...control, lineas }, linea, aviso };
}

function resumen(control) {
  const ls = control.lineas;
  return { total: ls.length, revisadas: ls.filter(l => l.revisado).length,
    difs: ls.filter(l => r3(cantFinal(l) - l.enviado) !== 0).length };
}

// Cerrar: solo abierto (409) y con todo revisado (400 {pendientes}). Es el OK de la sucursal.
function cerrar(control, { usuario = null, ts = ahoraLocal() } = {}) {
  exigirAbierto(control);
  const pendientes = control.lineas.filter(l => !l.revisado).length;
  if (pendientes) throw httpError(400, `Faltan revisar ${pendientes} producto(s).`, { pendientes });
  return { ...control, estado: 'cerrado', cerradoPor: usuario, cerradoAt: ts };
}

// Reemplaza un control por id en el store (nuevo store).
const conControl = (store, control) => ({ ...store, controles: store.controles.map(c => (c.id === control.id ? control : c)) });

// ── Central ───────────────────────────────────────────────────────────────────
// Ajuste: fija la cantidad final de un renglón (va al REC-SUC). Solo cerrado y todavía sin REC-SUC
// descargado (409); PLU de la facturación (404). final == recibido borra el ajuste.
function ajustar(control, plu, final, { usuario = null, ts = ahoraLocal() } = {}) {
  if (control.estado !== 'cerrado') throw httpError(409, `Solo se ajusta un control cerrado (el ${control.id} está ${control.estado}).`);
  if (control.exportadoAt) throw httpError(409, `${control.comprobante} ya está en un REC-SUC descargado.`);
  const i = control.lineas.findIndex(l => l.plu === Number(plu));
  if (i < 0) throw httpError(404, `El PLU ${plu} no está en la facturación.`);
  const l0 = control.lineas[i];
  const { final: _f, ajustadoPor: _p, ajustadoAt: _a, ...base } = l0;
  const linea = r3(final) === r3(l0.recibido) ? base : { ...base, final: r3(final), ajustadoPor: usuario, ajustadoAt: ts };
  return { control: { ...control, lineas: control.lineas.map((l, j) => (j === i ? linea : l)) }, linea };
}
// Cerrados de la sucursal sin REC-SUC descargado: lo que entra en su próximo REC-SUC.
const paraRecSuc = (controles, suc) => controles.filter(c => c.suc === suc && c.estado === 'cerrado' && !c.exportadoAt);
// Cerrados con REC-SUC descargado: pendientes de cargar en Siga.
const pendientesSiga = (controles, suc) => controles.filter(c => c.suc === suc && c.estado === 'cerrado' && c.exportadoAt);
// Suma por producto de las cantidades finales (orden PLU). [{ plu, nombre, cant }], sin cantidades <= 0.
function totalPorProducto(controles) {
  const m = new Map();
  for (const c of controles) for (const l of c.lineas) {
    const x = m.get(l.plu) || { plu: l.plu, nombre: l.nombre || '', cant: 0 };
    m.set(l.plu, { ...x, nombre: x.nombre || l.nombre || '', cant: r3(x.cant + cantFinal(l)) });
  }
  return [...m.values()].filter(x => x.cant > 0).sort((a, b) => a.plu - b.plu);
}
// Marca exportados (REC-SUC generado) los controles indicados (nuevos objetos).
const marcarExportados = (controles, ids, { usuario = null, ts = ahoraLocal() } = {}) =>
  controles.map(c => (ids.includes(c.id) ? { ...c, exportadoPor: usuario, exportadoAt: ts } : c));
// Marcar cargado en Siga: los pendientes de cargar de la sucursal pasan a 'procesado' (salen de la
// lista). 409 si no hay REC-SUC descargado pendiente.
function procesar(controles, suc, { usuario = null, ts = ahoraLocal() } = {}) {
  const pend = pendientesSiga(controles, suc);
  if (!pend.length) throw httpError(409, 'No hay un REC-SUC descargado pendiente de cargar en esta sucursal.');
  const ids = pend.map(c => c.id);
  return { controles: controles.map(c => (ids.includes(c.id) ? { ...c, estado: 'procesado', procesadoPor: usuario, procesadoAt: ts } : c)), ids };
}
// dif = final − facturado (lo que se ajusta en Siga); difSuc = lo que contó la sucursal − facturado.
const conDif = l => ({ ...l, dif: r3(cantFinal(l) - l.enviado), difSuc: r3(l.recibido - l.enviado) });

// ── Historial (Central) ───────────────────────────────────────────────────────
// Lo recepcionado = controles cerrados por la sucursal (cerrado o ya cargado en Siga = procesado).
// Sin q: comprobantes (más recientes primero). Con q: renglones de esos comprobantes cuyo PLU es q
// (si es número) o cuyo nombre contiene q (sin mayúsculas ni acentos). Cortado en `limite`.
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
function historial(controles, { suc = null, q = '', limite = 300 } = {}) {
  const cs = controles.filter(c => (c.estado === 'cerrado' || c.estado === 'procesado') && (!suc || c.suc === suc))
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || b.id - a.id);
  const t = norm(q);
  if (!t) {
    return { total: cs.length, comprobantes: cs.slice(0, limite).map(c => ({ ...c, lineas: c.lineas.map(conDif), resumen: resumen(c) })) };
  }
  const coincide = /^\d+$/.test(t) ? l => l.plu === Number(t) : l => norm(l.nombre).includes(t);
  const lineas = cs.flatMap(c => c.lineas.filter(coincide).map(l => ({ ...conDif(l), controlId: c.id, suc: c.suc, comprobante: c.comprobante,
    fecha: c.fecha, estado: c.estado, cerradoAt: c.cerradoAt, procesadoAt: c.procesadoAt || null })));
  return { total: lineas.length, lineas: lineas.slice(0, limite) };
}

// ── Persistencia ──────────────────────────────────────────────────────────────
// Igual que preparados: leer/escribir sync; la ruta hace los await antes del leer-modificar-escribir.
// Un store viejo (encargos por ventana, antes del 2026-12-09) no tiene `controles`: arranca vacío.
function leer(ruta) {
  let txt;
  try { txt = fs.readFileSync(ruta, 'utf8'); }
  catch (err) { if (err.code === 'ENOENT') return { seq: 0, controles: [] }; throw err; }
  const d = JSON.parse(txt);   // corrupto → error explícito; nunca se sobrescribe con vacío
  if (!d || typeof d !== 'object') throw new Error(`${ruta}: contenido inválido`);
  return { ...d, seq: Number(d.seq) || 0, controles: Array.isArray(d.controles) ? d.controles : [] };
}

module.exports = { cantFinal, facturacionesPendientes, abrir, tildar, corregir, faltante, escanear, resumen, cerrar, conControl,
  ajustar, paraRecSuc, pendientesSiga, totalPorProducto, marcarExportados, procesar, conDif, historial, leer, escribir };
