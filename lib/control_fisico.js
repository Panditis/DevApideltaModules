'use strict';
// ── Control físico sucursales: lógica pura (sin I/O) ──────────────────────────
// Spec: docs/specs/control_fisico_sucursales.md. Calendario global, armado de la lista única del día,
// estado de cada fila, validación de cantidades y del cierre. Todo devuelve objetos nuevos.

const HORA_CIERRE = 13;  // fin de carga, cierre automático y tope para enviar la lista
const CANTIDAD_DEFAULT = 8;
const CANTIDAD_MAX = 100;
const TODOS_LOS_DIAS = [0, 1, 2, 3, 4, 5, 6];
const PREGUNTAS_DEFAULT = [
  { id: 'p1', texto: '¿Se volvió a contar el producto?' },
  { id: 'p2', texto: '¿Se revisó depósito y góndola?' },
  { id: 'p3', texto: '¿Se revisaron ingresos y ventas pendientes de carga?' },
];
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const EXCLUIR_RE = /savona|bulto/i;
const DIAS_BUSCAR_PROXIMO = 60;

const { fechaLocalISO: fechaLocal } = require('./siga_compras/fechas');
const diaSemana = fecha => new Date(`${fecha}T12:00:00`).getDay();
const sumarDias = (fecha, n) => { const d = new Date(`${fecha}T12:00:00`); d.setDate(d.getDate() + n); return fechaLocal(d); };

function fechaValida(f) {
  if (!FECHA_RE.test(String(f || ''))) return false;
  return fechaLocal(new Date(`${f}T12:00:00`)) === f;
}

// ── Config (global) ────────────────────────────────────────────────────────────
const cantidadOk = n => Number.isInteger(n) && n >= 1 && n <= CANTIDAD_MAX;

function normalizarConfig(c) {
  const cfg = c && typeof c === 'object' ? c : {};
  return {
    cantidad: cantidadOk(cfg.cantidad) ? cfg.cantidad : CANTIDAD_DEFAULT,
    diasSemana: Array.isArray(cfg.diasSemana) ? cfg.diasSemana : TODOS_LOS_DIAS,
    sinControl: Array.isArray(cfg.sinControl) ? cfg.sinControl : [],
    preguntas: Array.isArray(cfg.preguntas) && cfg.preguntas.length ? cfg.preguntas : PREGUNTAS_DEFAULT,
  };
}

// Valida el body de POST /config; tira Error con status 400 y mensaje para el usuario.
function validarConfig(body) {
  const b = body && typeof body === 'object' ? body : {};
  const err = m => { throw Object.assign(new Error(m), { status: 400 }); };
  const cantidad = b.cantidad === undefined ? CANTIDAD_DEFAULT : b.cantidad;
  if (!cantidadOk(cantidad)) err(`La cantidad tiene que ser un entero entre 1 y ${CANTIDAD_MAX}.`);
  const dias = b.diasSemana === undefined ? TODOS_LOS_DIAS : b.diasSemana;
  if (!Array.isArray(dias) || dias.some(d => !Number.isInteger(d) || d < 0 || d > 6)) err('Los días de control tienen que ser números de 0 (domingo) a 6.');
  const diasSemana = [...new Set(dias)].sort((x, y) => x - y);
  const sinControl = (Array.isArray(b.sinControl) ? b.sinControl : []).map(s => {
    if (!s || !fechaValida(s.fecha)) err('Cada día sin control necesita una fecha AAAA-MM-DD válida.');
    const vacia = s.sucursal == null || s.sucursal === '';
    if (!vacia && (!/^\d+$/.test(String(s.sucursal)) || Number(s.sucursal) <= 0)) err('La sucursal de un día sin control tiene que ser un entero o vacía.');
    return { fecha: s.fecha, sucursal: vacia ? null : Number(s.sucursal) };
  });
  const preguntas = b.preguntas === undefined ? PREGUNTAS_DEFAULT : b.preguntas;
  if (!Array.isArray(preguntas) || !preguntas.length) err('Tiene que haber al menos una pregunta de checklist.');
  const ids = new Set();
  const preguntasOk = preguntas.map(p => {
    const id = String((p && p.id) || '').trim(), texto = String((p && p.texto) || '').trim();
    if (!/^[\w-]{1,30}$/.test(id) || ids.has(id)) err('Cada pregunta necesita un id único (letras, números, - o _).');
    if (!texto || texto.length > 200) err('Cada pregunta necesita un texto de hasta 200 caracteres.');
    ids.add(id);
    return { id, texto };
  });
  return { cantidad, diasSemana, sinControl, preguntas: preguntasOk };
}

// ── Calendario ─────────────────────────────────────────────────────────────────
const esDiaControl = (cfg, fecha) => cfg.diasSemana.includes(diaSemana(fecha));
const sinControlGlobal = (cfg, fecha) => cfg.sinControl.some(s => s.fecha === fecha && s.sucursal == null);
const esSinControl = (cfg, idSuc, fecha) => cfg.sinControl.some(s => s.fecha === fecha && (s.sucursal == null || Number(s.sucursal) === Number(idSuc)));
const hayControl = (cfg, fecha) => esDiaControl(cfg, fecha) && !sinControlGlobal(cfg, fecha);
const tocaControl = (cfg, idSuc, fecha) => esDiaControl(cfg, fecha) && !esSinControl(cfg, idSuc, fecha);

function proximoDiaControl(cfg, idSuc, fecha) {
  for (let i = 1; i <= DIAS_BUSCAR_PROXIMO; i++) {
    const f = sumarDias(fecha, i);
    if (tocaControl(cfg, idSuc, f)) return f;
  }
  return null;
}

// Hoy y antes de las 13:00.
const enHorario = (fecha, ahora) => fecha === fechaLocal(ahora) && ahora.getHours() < HORA_CIERRE;
const pasoCierre = (fecha, ahora) => fecha < fechaLocal(ahora) || (fecha === fechaLocal(ahora) && ahora.getHours() >= HORA_CIERRE);

// null = se puede enviar; si no, el motivo para el usuario.
function motivoNoEnvio(cfg, fecha, lista, ahora) {
  if (!lista) return 'No hay lista para este día.';
  if (lista.estado === 'enviada') return 'La lista ya fue enviada.';
  if (fecha !== fechaLocal(ahora)) return 'Solo se puede enviar la lista de hoy.';
  if (ahora.getHours() >= HORA_CIERRE) return `Pasadas las ${HORA_CIERRE}:00 ya no se puede enviar.`;
  if (!hayControl(cfg, fecha)) return 'Hoy no es día de control.';
  if (!lista.productos.length) return 'La lista está vacía.';
  return null;
}

// ── Armado de la lista única ───────────────────────────────────────────────────
const excluido = nombre => EXCLUIR_RE.test(String(nombre || ''));
const redondear3 = n => Math.round(n * 1000) / 1000;

function negativosDe(stocks) {
  const negs = Object.values(stocks || {}).filter(s => s < 0);
  return { sucursalesNegativas: negs.length, negativoTotal: redondear3(negs.reduce((a, s) => a + s, 0)) };
}

// p: {idProducto, nombre, pesable, stocks: {[idSucursal]: stock}}.
const itemLista = (p, origen) => ({
  idProducto: String(p.idProducto), plu: String(p.idProducto), nombre: p.nombre, pesable: !!p.pesable, origen, ...negativosDe(p.stocks),
});

// Fila de una sucursal al enviar (stock de esa sucursal en ese momento).
const filaNueva = (p, origen) => ({
  idProducto: String(p.idProducto), plu: String(p.idProducto), nombre: p.nombre, pesable: !!p.pesable,
  stockSistema: p.stock == null ? null : Number(p.stock), contada: null, origen,
  checklist: {}, mensajes: [], actualizadoEn: null, actualizadoPor: null,
});

// asignados: items de lista puestos a mano (van primero, aunque superen la cantidad).
// productos: [{idProducto, nombre, pesable, stocks}] con el stock de todas las sucursales controladas.
// vistos: idProducto ya salidos al azar en la vuelta actual (global). rnd: () => [0,1).
// Devuelve { productos, vuelta: {reiniciar, ids} }: los vistos se aplican recién al enviar (aplicarVuelta),
// así regenerar o descartar un borrador no gasta productos.
function armarLista({ asignados = [], productos = [], vistos = [], cantidad = CANTIDAD_DEFAULT, rnd = Math.random }) {
  const porId = new Map(productos.map(p => [String(p.idProducto), p]));
  const lista = asignados.map(a => (porId.has(a.idProducto) ? itemLista(porId.get(a.idProducto), 'asignado') : { ...a, origen: 'asignado' }));
  const usados = new Set(lista.map(f => f.idProducto));
  const elegibles = productos.filter(p => !excluido(p.nombre) && !usados.has(String(p.idProducto)));

  // Más sucursales en negativo primero; desempate: suma de negativos más negativa.
  const negativos = elegibles.map(p => ({ p, n: negativosDe(p.stocks) })).filter(x => x.n.sucursalesNegativas > 0)
    .sort((a, b) => b.n.sucursalesNegativas - a.n.sucursalesNegativas || a.n.negativoTotal - b.n.negativoTotal);
  for (const { p } of negativos) {
    if (lista.length >= cantidad) break;
    lista.push(itemLista(p, 'negativo'));
    usados.add(String(p.idProducto));
  }

  const vistosSet = new Set(vistos.map(String));
  const conStock = elegibles.filter(p => Object.values(p.stocks || {}).some(s => s > 0) && !usados.has(String(p.idProducto)));
  let ids = [], reiniciar = false;
  const tomarAzar = pool => {
    const resto = [...pool];
    while (lista.length < cantidad && resto.length) {
      const [p] = resto.splice(Math.floor(rnd() * resto.length), 1);
      lista.push(itemLista(p, 'azar'));
      usados.add(String(p.idProducto));
      ids.push(String(p.idProducto));
    }
  };
  const sinVer = conStock.filter(p => !vistosSet.has(String(p.idProducto)));
  tomarAzar(sinVer);
  if (lista.length < cantidad && sinVer.length < conStock.length) {
    // Se recorrió todo: nueva vuelta, que arranca con lo que se elija ahora.
    reiniciar = true;
    ids = [];
    tomarAzar(conStock.filter(p => !usados.has(String(p.idProducto))));
  }
  return { productos: lista, vuelta: { reiniciar, ids } };
}

// Vistos tras enviar: los del azar que siguen en la lista (quitar en borrador no cuenta).
// ponytail: un borrador futuro se arma con los vistos del día en que se generó; regenerar lo refresca.
function aplicarVuelta(vistos, vuelta, idsLista) {
  const v = vuelta || { reiniciar: false, ids: [] };
  return [...new Set([...(v.reiniciar ? [] : vistos.map(String)), ...v.ids.filter(id => idsLista.includes(id))])];
}
// ── Cantidades y estado de fila ────────────────────────────────────────────────
// Pesable: kg con hasta 3 decimales. Resto: entero. Acepta coma decimal. null = borrar conteo.
function parsearContada(valor, pesable) {
  if (valor === null || valor === '') return null;
  const texto = String(valor).trim().replace(',', '.');
  const n = Number(texto);
  if (texto === '' || !Number.isFinite(n) || n < 0 || n > 1e6) throw Object.assign(new Error('La cantidad contada tiene que ser un número mayor o igual a 0.'), { status: 400 });
  if (pesable) {
    if (!/^\d+(\.\d{1,3})?$/.test(texto)) throw Object.assign(new Error('En pesables la cantidad va en kg con hasta 3 decimales.'), { status: 400 });
  } else if (!Number.isInteger(n)) {
    throw Object.assign(new Error('La cantidad contada tiene que ser un número entero.'), { status: 400 });
  }
  return n;
}

const diferencia = f => (f.contada == null || f.stockSistema == null ? null : redondear3(f.contada - f.stockSistema));
const checklistCompleto = (f, preguntas) => preguntas.every(p => f.checklist && f.checklist[p.id]);

function estadoFila(f, preguntas, estadoDia) {
  if (f.contada == null) return estadoDia === 'error_operativo' ? 'sin_control' : 'sin_contar';
  const dif = diferencia(f);
  if (dif === 0) return 'ok';
  return checklistCompleto(f, preguntas) ? 'revisada' : 'pendiente';
}

// Filas que impiden el cierre manual: diferencia ≠ 0 sin checklist completo.
const faltantesCierre = (filas, preguntas) => filas
  .filter(f => { const d = diferencia(f); return d != null && d !== 0 && !checklistCompleto(f, preguntas); })
  .map(f => f.idProducto);

// Fila tal como la ve la API (checklist con todas las preguntas, null si no está tildada).
// Chat de la fila. Las filas guardadas antes del chat traen observacion/respuesta sueltas: se muestran como mensajes.
function mensajesDe(f) {
  if (Array.isArray(f.mensajes)) return f.mensajes;
  const viejos = [];
  if (f.observacion) viejos.push({ texto: f.observacion, usuario: f.actualizadoPor || 'sucursal', lado: 'sucursal', fecha: f.actualizadoEn || null });
  if (f.respuesta && f.respuesta.texto) viejos.push({ ...f.respuesta, lado: 'central' });
  return viejos;
}

function vistaFila(f, preguntas, estadoDia) {
  return {
    idProducto: f.idProducto, plu: f.plu, nombre: f.nombre, pesable: !!f.pesable,
    stockSistema: f.stockSistema, contada: f.contada, diferencia: diferencia(f),
    estado: estadoFila(f, preguntas, estadoDia), origen: f.origen,
    checklist: Object.fromEntries(preguntas.map(p => [p.id, (f.checklist && f.checklist[p.id]) || null])),
    actualizadoEn: f.actualizadoEn, actualizadoPor: f.actualizadoPor,
    mensajes: mensajesDe(f), // chat por producto: [{texto, usuario, lado:'sucursal'|'central', fecha}]
  };
}

function resumenFilas(filas, preguntas, estadoDia) {
  const est = filas.map(f => estadoFila(f, preguntas, estadoDia));
  const n = e => est.filter(x => x === e).length;
  return { total: filas.length, contados: filas.filter(f => f.contada != null).length, ok: n('ok'), pendientes: n('pendiente'), revisadas: n('revisada') };
}

module.exports = {
  mensajesDe,
  HORA_CIERRE, CANTIDAD_DEFAULT, PREGUNTAS_DEFAULT,
  fechaLocal, fechaValida, sumarDias, normalizarConfig, validarConfig,
  esDiaControl, sinControlGlobal, esSinControl, hayControl, tocaControl, proximoDiaControl, enHorario, pasoCierre, motivoNoEnvio,
  excluido, negativosDe, itemLista, filaNueva, armarLista, aplicarVuelta,
  parsearContada, diferencia, checklistCompleto, estadoFila, faltantesCierre, vistaFila, resumenFilas,
};
