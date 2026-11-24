// ── Precios · Producción › Recetas/Envasado: pestaña Códigos (grilla editable por variedad) ─────────────────────────
// Script clásico después de precios_prod_receta_editor.js, precios_prod_codigos_insumos.js (tildes, puro), _pack.js y _estado.js.
// Contrato (back):
//   GET  productos/:id/codigos?recetaId=  → { actualizado, catalogo:[{plu,cantidad,rol,nombre,origen}], minutos, codigos:[{plu,sinSiga,kgPorUnidad,insumos:[{plu,cantidad,rol}]}] }
//   GET  plu/:plu/chequeo?productoId=&recetaId= → { existe, nombre, duenio }   (503 = SIGA caído)
//   PUT  productos/:id/codigos {actualizado, recetaId, codigos}  → todo o nada; { error, errores:[{fila,plu,error}] } | 409 | 503
//   GET  siga/formula/:plu → { componentes:[{plu,nombre,cantidad,unidad}] } · GET/PUT productos/:id/insumos[/variedad] (extras del autocompletado)
// Los códigos "Sin SIGA" (clave n-… vieja) no entran al PUT: sólo se vinculan o se eliminan con las rutas de presentación.
// Los minutos son de la variedad (pestaña Insumos): acá sólo se muestran. Pack/Bulto y Validar vienen de _pack.js / _estado.js.

if (typeof module === 'object' && module.exports) Object.assign(globalThis, require('./precios_prod_codigos_insumos.js'));

// ── Puros ───────────────────────────────────────────────────────────────────────
const PRC_PLU = /^\d{1,12}$/;
let prcSeq = 0;

const prcNuevaFila = (extra = {}) => ({ rid: 'f' + ++prcSeq, plu: '', nombre: null, kg: '', ins: [], sinSiga: false, validado: false,
  estado: { t: 'ok', m: '' }, err: {}, costo: null, editada: false, ...extra });
// Código de la API → fila de la grilla; los insumos quedan tal cual (las tildes se calculan contra el catálogo al pintar).
function prcFilaDeCodigo(c, nombreSiga = null, costo = null) {
  return prcNuevaFila({ plu: c.plu, nombre: nombreSiga || c.nombre || null, kg: prrTxt(c.kgPorUnidad), ins: (c.insumos || []).map(prciInsumo),
    sinSiga: !!c.sinSiga, validado: !!c.validado, costo, estado: c.sinSiga ? { t: 'sin', m: 'Sin SIGA' } : { t: 'ok', m: nombreSiga ? 'En SIGA' : '' } });
}
// Filas editables → body del PUT + errores de cliente [{ i, campo, error }] (i = índice en `filas`). Las "Sin SIGA" no se mandan.
function prcArmarLote(filas) {
  const errores = [], codigos = [], indices = [], vistos = new Map();
  filas.forEach((f, i) => {
    if (f.sinSiga) return;
    const err = (campo, error) => errores.push({ i, campo, error });
    const plu = f.plu.trim();
    if (!PRC_PLU.test(plu)) err('plu', plu ? 'Código numérico de SIGA' : 'Falta el código');
    else if (vistos.has(plu)) err('plu', `Repetido en la grilla (fila ${vistos.get(plu) + 1})`);
    else vistos.set(plu, i);
    const kg = prrNum(f.kg);
    if (!(kg > 0)) err('kg', 'Peso en kg mayor a 0');
    const insumos = (f.ins || []).map(prciInsumo);
    codigos.push({ plu, kgPorUnidad: kg, ...(insumos.length ? { insumos } : {}) });
    indices.push(i);
  });
  return { codigos, indices, errores };
}
// Pegado de Excel (TSV): Código, Peso (kg); lo que venga después se ignora. Devuelve filas válidas y rechazos con su línea y motivo.
function prcParsearPegado(texto) {
  const filas = [], rechazos = [];
  String(texto || '').split(/\r?\n/).forEach((linea, n) => {
    if (!linea.trim()) return;
    const [plu = '', kg = ''] = linea.split('\t').map(s => s.trim());
    const motivo = !PRC_PLU.test(plu) ? 'el código tiene que ser numérico' : !(prrNum(kg) > 0) ? 'peso inválido (kg mayor a 0)' : '';
    if (motivo) rechazos.push({ linea: n + 1, motivo }); else filas.push({ plu, kg });
  });
  return { filas, rechazos };
}
// Mensaje del server (“plu: …”, “kgPorUnidad: …”, “insumos[0].plu: …”) → columna de la grilla.
function prcCampoDeError(msg) {
  const m = String(msg || '');
  if (m.startsWith('plu')) return 'plu';
  if (m.startsWith('kgPorUnidad')) return 'kg';
  return m.startsWith('insumos') || m.startsWith('componentes') ? 'ins' : 'plu';
}
// Envasado: peso del granel desde la fórmula de SIGA para una fila nueva (los insumos los resuelve el autocompletado).
function prcDesdePrecarga(pre, granelPlu, plu) {
  const otros = (pre.componentes || []).filter(c => String(c.plu) !== String(granelPlu) && String(c.plu) !== String(plu)).map(c => (c.cantidad === 1 ? String(c.plu) : `${c.plu}×${String(c.cantidad).replace('.', ',')}`));
  return { kg: pre.kgPorUnidad > 0 ? prrTxt(pre.kgPorUnidad) : '', otros: otros.join(', '), aviso: pre.avisoGranel || pre.mensaje || '' };
}

// ── Estado ──────────────────────────────────────────────────────────────────────
const prcGrid = id => prr.grids[id];
const prcCache = new Map(); // `${plu}|${recetaId}` → { t, r }  (el server cachea 60 s; acá igual)
const PRC_CACHE_MS = 60 * 1000;
const PRC_DEBOUNCE_MS = 400;
const PRC_MSG_SIGA = 'No se pudo verificar en SIGA, reintentá';
// Envasado comparte esta grilla: sin recetaId (una variedad = un producto) y con peso precargado desde la fórmula de SIGA.
const prcEsEnv = () => prr.clase === 'envasado';
const prcQsReceta = (id, sep) => (prcEsEnv() ? '' : `${sep}recetaId=${encodeURIComponent(id)}`);
const filaDe = (g, rid) => g.filas.find(f => f.rid === rid);
const prcGridNueva = id => ({ id, filas: null, actualizado: '', sucio: false, caido: false, error: null, pegar: false, foco: null,
  catalogo: [], minutos: null, pend: [], notas: [], cola: Promise.resolve(), auto: 0 });
// Costo vivo: sale del detalle del producto (se refresca tras validar o asignar pack); una fila editada no tiene costo hasta guardar.
const prcCosto = f => { const p = ((prr.det && prr.det.presentaciones) || {})[f.plu]; return f.editada || f.sinSiga ? null : (p && p.costoUnidad != null ? p.costoUnidad : f.costo); };
// Recarga del producto que piden Pack/Bulto y Validar: si el re-GET falla lo avisan ellos.
async function prcRecargarDet() { await prrRecargarProducto(); if (prr.errorDet) throw new Error(prr.errorDet); }

async function prcCargar(id) {
  const g = prr.grids[id] = prcGridNueva(id);
  const r = await prrPedir('GET', urlProd(prr.id, '/codigos' + prcQsReceta(id, '?')));
  if (!r.ok) g.error = r.datos.error || 'No se pudo cargar los códigos';
  else prcAplicar(g, r.datos);
  if (prr.tab === id && prr.sub === 'codigos') prcRepintar(id, null, true);
}
function prcAplicar(g, datos) {
  const pres = (prr.det && prr.det.presentaciones) || {};
  g.actualizado = datos.actualizado || '';
  g.catalogo = datos.catalogo || []; g.minutos = datos.minutos ?? null; g.pend = []; g.notas = [];
  g.filas = (datos.codigos || []).map(c => prcFilaDeCodigo(c, (pres[c.plu] || {}).nombre, (pres[c.plu] || {}).costoUnidad ?? null));
  g.sucio = false; g.error = null;
}

// ── Render ──────────────────────────────────────────────────────────────────────
const prcInput = (f, col, { cls = '', ph = '', modo = 'numeric', etiqueta }) => `<input class="prr-in ${cls}" data-c="${col}" data-rid="${f.rid}" inputmode="${modo}" autocomplete="off" value="${esc(f[col])}" placeholder="${ph}" aria-label="${etiqueta}"${f.err[col] ? ` aria-invalid="true" aria-describedby="e-${f.rid}-${col}"` : ''}>`;
const prcErr = (f, col) => `<div class="prr-err" id="e-${f.rid}-${col}" data-e="${col}">${f.err[col] ? esc(f.err[col]) : ''}</div>`;
function htmlEstadoFila(f) {
  const t = f.estado.t, ico = { ok: 'ok', err: 'err', chk: 'chk', sin: 'sin', caido: 'err' }[t];
  return f.estado.m ? `<span class="prr-est ${t === 'caido' ? 'err' : t}">${prrIcono(ico)}${esc(f.estado.m)}</span>` : '';
}
// Estado de la celda: lo de SIGA mientras se tipea/verifica, "Sin guardar" si hay cambios, y si no el estado de validación del costo.
const prcEstadoValidacion = f => prceEstado({ plu: f.plu, sinSiga: f.sinSiga, validado: f.validado }, prr.det);
function prcEstadoCelda(f) {
  if (f.sinSiga) return prceHtmlEstado(prcEstadoValidacion(f));
  if (['err', 'chk', 'caido'].includes(f.estado.t)) return htmlEstadoFila(f);
  if (f.editada) return '<span class="text-gris text-sm">Sin guardar</span>';
  return prceHtmlEstado(prcEstadoValidacion(f));
}
function htmlFilaCodigo(f, n, cols) {
  const lab = c => `${c}, fila ${n}`;
  const quitar = `<button type="button" class="prr-lk peligro" data-a="quitar" data-rid="${f.rid}" aria-label="Quitar fila ${n}" title="Quitar fila">${prrIcono('err')}</button>`;
  if (f.sinSiga) {
    return `<tr data-rid="${f.rid}" data-sin="1"><td colspan="${3 + cols.length}"><span class="font-semibold tabular-nums">${esc(f.plu)}</span> <span class="text-gris text-xs">${esc(f.nombre || 'código viejo, no existe en SIGA')} · ${esc(f.kg)} kg · solo lectura hasta vincular</span></td>
      <td class="num">—</td><td>—</td><td>—</td><td data-e="estado">${prcEstadoCelda(f)}</td>
      <td class="acc"><button type="button" class="prr-lk" data-a="vincular" data-rid="${f.rid}" aria-label="Vincular ${esc(f.plu)} a un código SIGA">Vincular</button>
      <button type="button" class="prr-lk peligro" data-a="eliminar" data-rid="${f.rid}" aria-label="Eliminar ${esc(f.plu)}">Eliminar</button></td></tr>`;
  }
  const tilde = c => `<td class="text-center"><input type="checkbox" style="width:16px;height:16px;margin-top:7px;accent-color:#0e700e" data-c="t:${esc(c.plu)}" data-t="${esc(c.plu)}" data-rid="${f.rid}" aria-label="${esc(lab(`${c.nombre || c.plu} ${prciDetalle(c)}`))}"${prciTiene(f.ins, c.plu) ? ' checked' : ''}></td>`;
  const pk = tipo => prcpHtmlCelda(f.plu, prr.id, prcpFilas(prr.det, f.plu), tipo);
  const c = prcCosto(f), est = prcEstadoValidacion(f);
  return `<tr data-rid="${f.rid}"><td>${prcInput(f, 'plu', { cls: 'font-semibold', etiqueta: lab('Código SIGA') })}${prcErr(f, 'plu')}</td>
    <td><div class="prr-nom" data-e="nom">${f.nombre ? esc(f.nombre) : ''}${f.aviso ? ` · ${esc(f.aviso)}` : ''}</div>${prcErr(f, 'ins')}</td>
    <td>${prcInput(f, 'kg', { cls: 'num', modo: 'decimal', etiqueta: lab('Peso en kg') })}${prcErr(f, 'kg')}</td>
    ${cols.map(tilde).join('')}
    <td class="num" data-c="costo">${c != null ? '$ ' + fmtMoney(c) : '—'}</td>
    <td>${pk('pack')}</td><td>${pk('bulto')}</td>
    <td data-e="estado">${prcEstadoCelda(f)}</td>
    <td class="acc">${f.editada ? '' : prceHtmlValidar(f.plu, est)}${quitar}</td></tr>`;
}
function htmlEncabezadoCodigos(cols) {
  const rs = cols.length ? ' rowspan="2"' : '';
  const th = (txt, extra = '') => `<th${rs}${extra}>${txt}</th>`;
  const ins = cols.length ? `<th colspan="${cols.length}" class="text-center">Insumos</th>` : '';
  const sub = cols.length ? `<tr>${cols.map(c => `<th style="text-align:center" title="${esc(`${c.nombre || c.plu} (${c.plu}) ${prciDetalle(c)}`)}"><span>${esc(prciCorto(c.nombre, c.plu))}</span><small style="display:block;font-weight:400;letter-spacing:0;text-transform:none">${esc(prciDetalle(c))}</small></th>`).join('')}</tr>` : '';
  return `<thead><tr>${th('Código', ' style="width:9rem"')}${th('Nombre')}${th('Peso (kg)', ' class="num" style="width:6rem"')}${ins}${th('Costo/u', ' class="num"')}${th('Pack')}${th('Bulto')}${th('Estado', ' style="width:9rem"')}${th('<span class="sr-only">Acciones</span>')}</tr>${sub}</thead>`;
}
function htmlGrillaCodigos(id) {
  let g = prcGrid(id);
  if (!g) { prcCargar(id); g = prcGrid(id); }
  if (g.error) return `<div class="prr-caja prr-vacio"><p class="text-crit mb-2">${esc(g.error)}</p><button type="button" class="${btnCls}" id="prcReint">Reintentar</button></div>`;
  if (!g.filas) return '<div class="prr-caja prr-vacio"><span class="spin"></span> Cargando códigos…</div>';
  const nombreVar = ((prr.det.definicion.recetas || {})[id] || {}).nombre || prr.det.definicion.nombre || '';
  const cols = prciColumnas(g.catalogo, g.pend, g.filas);
  const vacio = !g.filas.length ? `<tr><td colspan="${8 + cols.length}" class="prr-vacio">Todavía no hay códigos cargados. Agregá una fila o pegá desde Excel.</td></tr>` : '';
  const nVal = prceParaValidar(g.filas.filter(f => !f.editada && !f.sinSiga), prr.det).length;
  const sinCat = !cols.length ? '<div class="prr-aviso" role="status">Definí los insumos en la pestaña <button type="button" class="prr-lk" data-a="irinsumos">Insumos</button> para tildarlos en cada código.</div>' : '';
  const notas = g.notas.map(t => `<div class="prr-aviso" role="status">${esc(t)}</div>`).join('');
  return `<div class="prr-caja" data-grilla="${esc(id)}">
    <div class="prr-barra">
      <button type="button" class="${btnCls}" id="prcMas">+ Fila</button>
      <button type="button" class="${btnCls}" id="prcDup" title="Copia la fila donde estás, sin código">Duplicar fila</button>
      <button type="button" class="${btnCls}" id="prcPegar" aria-expanded="${g.pegar}">Pegar de Excel</button>
      <span id="prcTodos">${prceHtmlValidarTodos(nVal)}</span>
      <span class="ml-auto flex gap-2"><button type="button" class="${btnCls}" id="prcDescartar"${g.sucio ? '' : ' disabled'}>Descartar cambios</button>
        <button type="button" class="${btnPrim}" id="prcGuardar">Guardar códigos</button></span></div>
    <div class="px-3 py-2 text-sm" id="prcMO">Mano de obra: <b class="tabular-nums text-ink">${esc(prciMinutosTxt(g.minutos))}</b> <span class="text-gris">(de la variedad)</span> · <button type="button" class="prr-lk" data-a="irinsumos">Cambiar en Insumos</button></div>
    <div id="prcAviso" role="status"></div>${sinCat}${notas}
    <div id="prcPegado" class="${g.pegar ? '' : 'hidden'} prr-aviso" style="background:#f5f8f1;color:#242423;border-color:rgba(26,28,24,.16)">
      <label class="block text-xs mb-1" for="prcTxt">Pegá columnas de Excel: Código y Peso (kg). Una fila por línea; los insumos se tildan solos desde la fórmula de SIGA.</label>
      <textarea id="prcTxt" class="prr-in" style="height:90px;padding:6px" spellcheck="false"></textarea>
      <div class="flex gap-2 mt-2"><button type="button" class="${btnPrim}" id="prcPegarOk">Agregar filas</button><button type="button" class="${btnCls}" id="prcPegarX">Cancelar</button></div>
      <div id="prcRechazos" role="alert" class="prr-err mt-1"></div></div>
    <table class="prr-t"><caption class="sr-only">Códigos de ${esc(nombreVar)}</caption>
      ${htmlEncabezadoCodigos(cols)}
      <tbody id="prcFilas">${g.filas.map((f, i) => htmlFilaCodigo(f, i + 1, cols)).join('')}${vacio}</tbody></table>
    <div class="prr-pie" id="prcPie">${htmlPieCodigos(g)}</div></div>`;
}
function htmlPieCodigos(g) {
  const cs = g.filas.map(prcCosto).filter(c => c != null);
  const rango = cs.length ? ` · costo por unidad de $ ${fmtMoney(Math.min(...cs))} a $ ${fmtMoney(Math.max(...cs))}` : '';
  return `<span><b class="tabular-nums text-ink">${g.filas.length}</b> código${g.filas.length === 1 ? '' : 's'}${rango}</span>
    <span class="ml-auto">Enter baja de fila · Tab avanza · ↑↓ entre filas · Espacio tilda · Esc deshace la celda</span>`;
}
// Repinta la grilla conservando el foco (la usan los eventos, Pack/Bulto, Validar y el autocompletado).
function prcRepintar(id, foco = null, forzar = false) {
  const g = prcGrid(id), panel = $prr('prrPanel');
  if (!g || !panel || (!forzar && !panel.querySelector(`[data-grilla="${CSS.escape(id)}"]`))) return;
  const a = document.activeElement;
  const sel = foco || (a && a.dataset && a.dataset.c && panel.contains(a) ? `tr[data-rid="${a.dataset.rid}"] [data-c="${a.dataset.c}"]` : null);
  panel.innerHTML = htmlGrillaCodigos(id);
  conectarGrillaCodigos(id);
  prrMarcarSucio(); prcActualizarContador(g);
  const e = sel && panel.querySelector(sel);
  if (e) e.focus();
}

// ── Chequeo por celda ───────────────────────────────────────────────────────────
function prcPintarFilaEstado(g, f) {
  const tr = document.querySelector(`#prcFilas tr[data-rid="${f.rid}"]`);
  if (!tr) return;
  tr.querySelectorAll('[data-e]').forEach(e => {
    const k = e.dataset.e;
    if (k === 'estado') e.innerHTML = prcEstadoCelda(f);
    else if (k === 'nom') e.textContent = (f.nombre || '') + (f.aviso ? ` · ${f.aviso}` : '');
    else e.textContent = f.err[k] || '';
  });
  tr.querySelectorAll('input[data-c]').forEach(i => {
    if (f.err[i.dataset.c]) { i.setAttribute('aria-invalid', 'true'); i.setAttribute('aria-describedby', `e-${f.rid}-${i.dataset.c}`); }
    else { i.removeAttribute('aria-invalid'); i.removeAttribute('aria-describedby'); }
  });
  const c = tr.querySelector('td[data-c=costo]'), costo = prcCosto(f);
  if (c) c.textContent = costo != null ? '$ ' + fmtMoney(costo) : '—';
  prcAvisoGlobal(g);
}
function prcAvisoGlobal(g) {
  const a = $prr('prcAviso');
  if (a) a.innerHTML = g.caido ? `<div class="prr-aviso crit">${prrIcono('err')} ${esc(PRC_MSG_SIGA)}. No se puede guardar hasta que SIGA responda. <button type="button" class="prr-lk" id="prcReint2">Reintentar</button></div>` : '';
  const re = $prr('prcReint2');
  if (re) re.onclick = () => { g.caido = false; g.filas.filter(f => f.estado.t === 'caido').forEach(f => prcChequear(g, f)); prcAvisoGlobal(g); };
  const b = $prr('prcGuardar');
  if (b) b.disabled = g.caido || g.guardando || g.filas.some(f => f.estado.t === 'chk');
  $prr('prcDescartar') && ($prr('prcDescartar').disabled = !g.sucio);
  const pie = $prr('prcPie');
  if (pie) pie.innerHTML = htmlPieCodigos(g);
  prrMarcarSucio();
}
async function prcChequear(g, f) {
  const plu = f.plu.trim(), token = f._tok = (f._tok || 0) + 1;
  f.err = { ...f.err, plu: '' }; f.nombre = null;
  if (!plu) { f.estado = { t: 'ok', m: '' }; prcPintarFilaEstado(g, f); return; }
  if (!PRC_PLU.test(plu)) { f.estado = { t: 'err', m: 'Código inválido' }; f.err.plu = 'Código numérico de SIGA'; prcPintarFilaEstado(g, f); return; }
  const clave = `${plu}|${g.id}`, previo = prcCache.get(clave);
  let r;
  if (previo && Date.now() - previo.t < PRC_CACHE_MS) r = previo.r;
  else {
    f.estado = { t: 'chk', m: 'Verificando…' }; prcPintarFilaEstado(g, f);
    r = await prrPedir('GET', `${API_PROD}/plu/${plu}/chequeo?productoId=${encodeURIComponent(prr.id)}${prcQsReceta(g.id, '&')}`); // no lanza: sin red → status 0
    if (token !== f._tok) return; // el usuario siguió tipeando: manda la última consulta
    if (r.ok) prcCache.set(clave, { t: Date.now(), r });
  }
  if (r.status === 0 || r.status === 503 || (!r.ok && r.status >= 500)) { g.caido = true; f.estado = { t: 'caido', m: PRC_MSG_SIGA }; }
  else if (!r.ok) { f.estado = { t: 'err', m: 'No se pudo verificar' }; f.err.plu = r.datos.error || 'No se pudo verificar el código'; }
  else {
    g.caido = false;
    const d = r.datos, otra = g.filas.find(x => x !== f && !x.sinSiga && x.plu.trim() === plu);
    if (!d.existe) { f.estado = { t: 'err', m: 'No existe en SIGA' }; f.err.plu = `El código ${plu} no existe en SIGA`; }
    else if (d.duenio) { f.estado = { t: 'err', m: 'Ya tiene dueño' }; f.err.plu = `Ya es de “${d.duenio.producto}”`; f.nombre = d.nombre; }
    else if (otra) { f.estado = { t: 'err', m: 'Repetido' }; f.err.plu = 'Repetido en la grilla'; f.nombre = d.nombre; }
    else { f.estado = { t: 'ok', m: 'En SIGA' }; f.nombre = d.nombre; }
  }
  prcPintarFilaEstado(g, f);
  if (f.estado.t === 'ok' && f.estado.m) { prcPrecargar(g, f); prcAutocompletar(g, f); }
}
// Envasado: fila nueva con código válido y sin peso → peso del granel según la fórmula de SIGA.
async function prcPrecargar(g, f) {
  if (!prcEsEnv() || !f.editada || f.kg.trim()) return;
  const plu = f.plu.trim(), granel = prr.det.definicion.granelPlu;
  const r = await prrPedir('GET', `${API_PROD}/envasado/precarga/${encodeURIComponent(plu)}?granel=${encodeURIComponent(granel)}`);
  if (!r.ok || f.plu.trim() !== plu || f.kg.trim()) return; // sin fórmula o el usuario ya siguió: nada
  const pre = prcDesdePrecarga(r.datos, granel, plu);
  Object.assign(f, { kg: pre.kg, aviso: pre.aviso });
  const tr = document.querySelector(`#prcFilas tr[data-rid="${f.rid}"]`);
  if (tr) tr.querySelector('[data-c=kg]').value = f.kg;
  prcPintarFilaEstado(g, f);
}

// ── Autocompletado de insumos desde la fórmula de SIGA ──────────────────────────
// Una fila a la vez (cola por grilla). Los 'u' de la fórmula se tildan; los que faltan en el catálogo quedan como columnas
// "nuevo" y se suman a la variedad (extras) recién al guardar, junto con los códigos.
function prcAutocompletar(g, f) {
  const plu = f.plu.trim();
  if (!f.editada || f._auto === plu) return;
  f._auto = plu;
  g.cola = g.cola.then(() => prcAutoUno(g, f, plu));
}
const prcVigente = (g, f, plu) => g.filas.includes(f) && f.plu.trim() === plu;
async function prcAutoUno(g, f, plu) {
  try {
    if (!prcVigente(g, f, plu)) return;
    g.auto++; prcAvisoGlobal(g);
    const r = await prrPedir('GET', `${API_PROD}/siga/formula/${encodeURIComponent(plu)}`);
    g.auto--;
    if (!prcVigente(g, f, plu)) return;
    if (!r.ok) g.notas.push(`${plu}: no se pudieron traer los insumos de SIGA (${r.datos.error || 'sin respuesta'}). Tildalos a mano.`);
    else {
      const prop = prciPropuesta(r.datos.componentes, prciColumnas(g.catalogo, g.pend, []), f.ins);
      f.ins = [...f.ins, ...prop.tildar];
      g.pend = [...g.pend, ...prop.sumar.filter(s => !g.pend.some(p => p.plu === s.plu))];
      g.notas.push(...prciTextoAvisos(prop, plu));
      g.sucio = true;
    }
  } catch (e) {
    g.auto = Math.max(0, g.auto - 1);
    g.notas.push(`${plu}: falló el autocompletado de insumos (${e && e.message ? e.message : 'error desconocido'}). Tildalos a mano.`);
  }
  prcRepintar(g.id);
}

// ── Eventos ─────────────────────────────────────────────────────────────────────
function conectarGrillaCodigos(id) {
  const raiz = document.querySelector(`[data-grilla="${CSS.escape(id)}"]`), g = prcGrid(id);
  if (!raiz) { const re = $prr('prcReint'); if (re) re.onclick = () => { delete prr.grids[id]; prrPintarPanel(); }; return; }
  const repintar = foco => prcRepintar(id, foco);
  const marcar = () => { g.sucio = true; prrMarcarSucio(); const d = $prr('prcDescartar'); if (d) d.disabled = false; };
  prcpConectar(raiz, { repintar: () => prcRepintar(id), alGuardar: prcRecargarDet });
  prceConectar(raiz, { productoId: prr.id, pedidoTodos: prcePedidoTodos(prcEsEnv() ? null : id), repintar: () => prcRepintar(id), alValidar: res => prcTrasValidar(g, res) });
  let valorAlEntrar = '';
  raiz.addEventListener('focusin', e => { if (e.target.dataset.c) { valorAlEntrar = e.target.value; g.foco = e.target.dataset.rid; } });
  raiz.addEventListener('input', e => {
    const col = e.target.dataset.c, f = filaDe(g, e.target.dataset.rid);
    if (!col || !f || e.target.type === 'checkbox') return;
    f[col] = e.target.value; f.editada = true; f.err = { ...f.err, [col]: '' };
    e.target.removeAttribute('aria-invalid');
    const msg = raiz.querySelector(`#e-${f.rid}-${col}`); if (msg) msg.textContent = '';
    marcar();
    if (col === 'plu') { clearTimeout(f._t); f._t = setTimeout(() => prcChequear(g, f), PRC_DEBOUNCE_MS); }
    prcPintarFilaEstado(g, f);
  });
  raiz.addEventListener('change', e => { // tilde de un insumo: copia cantidad y rol de la columna al código
    const t = e.target, f = filaDe(g, t.dataset.rid);
    if (!t.dataset.t || !f) return;
    const col = prciColumnas(g.catalogo, g.pend, g.filas).find(c => c.plu === t.dataset.t);
    if (!col) return;
    f.ins = prciTildar(f.ins, col, t.checked); f.editada = true; f.err = { ...f.err, ins: '' };
    marcar(); prcPintarFilaEstado(g, f);
  });
  raiz.addEventListener('keydown', e => prcTeclas(e, g, id, valorAlEntrar, repintar, marcar));
  raiz.addEventListener('click', e => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const f = filaDe(g, b.dataset.rid);
    if (b.dataset.a === 'quitar') { g.filas = g.filas.filter(x => x !== f); marcar(); repintar(); }
    else if (b.dataset.a === 'vincular') prcVincular(id, f);
    else if (b.dataset.a === 'eliminar') prcEliminar(id, f);
    else if (b.dataset.a === 'irinsumos') prcIrAInsumos();
  });
  $prr('prcMas').onclick = () => { g.filas.push(prcNuevaFila()); marcar(); repintar(`tr:last-child [data-c=plu]`); };
  $prr('prcDup').onclick = () => {
    const f = filaDe(g, g.foco) || g.filas[g.filas.length - 1];
    if (!f || f.sinSiga) { avisar('Poné el foco en la fila que querés duplicar.'); return; }
    g.filas.splice(g.filas.indexOf(f) + 1, 0, prcNuevaFila({ kg: f.kg, ins: f.ins.map(prciInsumo), editada: true }));
    marcar(); repintar(`tr[data-rid="${g.filas[g.filas.indexOf(f) + 1].rid}"] [data-c=plu]`);
  };
  $prr('prcPegar').onclick = () => { g.pegar = !g.pegar; $prr('prcPegado').classList.toggle('hidden', !g.pegar); $prr('prcPegar').setAttribute('aria-expanded', String(g.pegar)); if (g.pegar) $prr('prcTxt').focus(); };
  $prr('prcPegarX').onclick = () => { g.pegar = false; $prr('prcPegado').classList.add('hidden'); $prr('prcPegar').focus(); };
  $prr('prcPegarOk').onclick = () => {
    const { filas, rechazos } = prcParsearPegado($prr('prcTxt').value);
    $prr('prcRechazos').innerHTML = rechazos.map(r => `Línea ${r.linea}: ${esc(r.motivo)}`).join('<br>');
    if (!filas.length) { if (!rechazos.length) $prr('prcRechazos').textContent = 'No hay nada para agregar.'; return; }
    const nuevas = filas.map(x => prcNuevaFila({ ...x, editada: true }));
    g.filas.push(...nuevas); g.pegar = !!rechazos.length; marcar();
    repintar();
    if (rechazos.length) { $prr('prcPegado').classList.remove('hidden'); $prr('prcRechazos').innerHTML = `Se agregaron ${filas.length}; rechazadas:<br>` + rechazos.map(r => `Línea ${r.linea}: ${esc(r.motivo)}`).join('<br>'); }
    nuevas.forEach(f => prcChequear(g, f));
  };
  $prr('prcDescartar').onclick = () => { delete prr.grids[id]; prrPintarPanel(); prrMarcarSucio(); };
  $prr('prcGuardar').onclick = () => prcGuardar(id);
  prcAvisoGlobal(g);
}
function prcActualizarContador(g) { const n = $prr('prrNCod'); if (n && g.filas) n.textContent = g.filas.length; }
// Los minutos se editan en la pestaña Insumos (id prrS-insumos, la crea el módulo de insumos).
function prcIrAInsumos() {
  const b = document.getElementById('prrS-insumos');
  if (b) b.click(); else avisar('La pestaña Insumos todavía no está disponible.');
}
// Tras "Validar": recargar el costo y avisar los códigos omitidos por faltantes.
async function prcTrasValidar(g, res) {
  const t = prceTextoOmitidos(res.omitidos);
  g.notas = t ? [t] : [];
  await prcRecargarDet();
}
// Enter baja de fila (en la última agrega una), ↑↓ entre filas de la misma columna, Esc deshace la celda.
function prcTeclas(e, g, id, valorAlEntrar, repintar, marcar) {
  const col = e.target.dataset.c;
  if (!col) return;
  const filas = [...document.querySelectorAll('#prcFilas tr[data-rid]:not([data-sin])')], i = filas.findIndex(tr => tr.dataset.rid === e.target.dataset.rid);
  const ir = k => { const tr = filas[k]; const inp = tr && tr.querySelector(`[data-c="${col}"]`); if (inp) { inp.focus(); inp.select(); return true; } return false; };
  if (e.key === 'Escape') {
    if (e.target.type === 'checkbox') return;
    e.preventDefault(); e.stopPropagation();
    if (e.target.value !== valorAlEntrar) { e.target.value = valorAlEntrar; e.target.dispatchEvent(new Event('input', { bubbles: true })); }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (!ir(i + 1)) { g.filas.push(prcNuevaFila()); marcar(); repintar(`tr:last-child [data-c="${col}"]`); }
  } else if (e.key === 'ArrowDown') { e.preventDefault(); ir(i + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); ir(i - 1); }
}

// ── Guardado ────────────────────────────────────────────────────────────────────
// 1) Si hay insumos nuevos tildados: PUT insumos/variedad (delta actual + extras) → nuevo `actualizado`. 2) PUT codigos con ese sello.
// Si la 2ª falla, el catálogo ya quedó guardado y se avisa.
async function prcGuardarCatalogo(g, extras) {
  const a = await prrPedir('GET', urlProd(prr.id, '/insumos' + prcQsReceta(g.id, '?')));
  if (!a.ok) return { r: a, msg: a.datos.error || 'No se pudo leer el catálogo de insumos de la variedad' };
  const delta = prciDelta(a.datos.delta, extras);
  const r = await prrPedir('PUT', urlProd(prr.id, '/insumos/variedad'), { ...(prcEsEnv() ? {} : { recetaId: g.id }), actualizado: g.actualizado, delta });
  if (!r.ok) return { r, msg: r.datos.error || 'No se pudieron agregar los insumos al catálogo' };
  g.actualizado = r.datos.actualizado || g.actualizado;
  g.catalogo = (r.datos.efectivo || {}).catalogo || g.catalogo;
  g.pend = [];
  return null;
}
async function prcGuardar(id) {
  const g = prcGrid(id);
  g.guardando = true; prcAvisoGlobal(g);
  await g.cola; // el autocompletado en curso termina de tildar antes de armar el lote
  const { codigos, indices, errores } = prcArmarLote(g.filas);
  g.filas.forEach(f => { f.err = {}; });
  errores.forEach(x => { g.filas[x.i].err[x.campo] = x.error; g.filas[x.i].estado = { t: 'err', m: x.error }; });
  if (errores.length) { g.guardando = false; g.filas.forEach(f => prcPintarFilaEstado(g, f)); const p = document.querySelector('#prcFilas [aria-invalid=true]'); if (p) p.focus(); return; }
  const extras = prciExtrasAGuardar(g.filas, g.pend);
  let prefijo = '';
  if (extras.length) {
    const falla = await prcGuardarCatalogo(g, extras);
    if (falla) { g.guardando = false; await prcFallo(g, id, falla.r, falla.msg, indices, ''); return; }
    prefijo = 'Los insumos nuevos ya se agregaron al catálogo de la variedad, pero los códigos no se guardaron. ';
  }
  const r = await prrPedir('PUT', urlProd(prr.id, '/codigos'), { actualizado: g.actualizado, ...(prcEsEnv() ? {} : { recetaId: id }), codigos });
  g.guardando = false;
  if (r.ok) {
    const quitados = r.datos.quitados || [];
    await prrRecargarProducto(); // costos nuevos y contadores; la grilla se rearma con la respuesta
    prcAplicar(prr.grids[id] || (prr.grids[id] = prcGridNueva(id)), r.datos);
    prrPintarPanel();
    avisoExito(quitados.length ? `Códigos guardados (${quitados.length} quitado${quitados.length === 1 ? '' : 's'})` : 'Códigos guardados');
    return;
  }
  await prcFallo(g, id, r, r.datos.error || 'No se pudo guardar', indices, prefijo, r.datos.errores);
}
// Fallo de cualquiera de los dos PUT: 503 bloquea hasta que SIGA responda, 409 recarga, errores de fila van a su celda.
async function prcFallo(g, id, r, msg, indices, prefijo, errores) {
  prcAvisoGlobal(g);
  if (r.status === 503) { g.caido = true; prcAvisoGlobal(g); if (prefijo) prcMostrarError(g, prefijo + msg); return; }
  if (r.status === 409) {
    await avisar(`${prefijo}Otro usuario cambió este producto mientras editabas. Se recargan los códigos; tus cambios sin guardar se descartan.`);
    delete prr.grids[id]; await prrRecargarProducto(); return;
  }
  if (Array.isArray(errores)) {
    errores.forEach(x => {
      const f = g.filas[indices[x.fila]];
      if (!f) return;
      f.err[prcCampoDeError(x.error)] = x.error; f.estado = { t: 'err', m: x.error };
    });
    g.filas.forEach(f => prcPintarFilaEstado(g, f));
    const p = document.querySelector('#prcFilas [aria-invalid=true]'); if (p) p.focus();
  }
  if (!g.caido) prcMostrarError(g, prefijo + msg);
  prcAvisoGlobal(g);
}
function prcMostrarError(g, msg) {
  const a = $prr('prcAviso');
  if (a) a.innerHTML = `<div class="prr-aviso crit" role="alert">${esc(msg)}</div>`;
}

// ── Sin SIGA: vincular a un código real o eliminar ──────────────────────────────
async function prcVincular(id, f) {
  const v = await pedirCampos(`Vincular ${f.plu} a un código SIGA`, [{ name: 'plu', label: 'Código SIGA (numérico)', required: true }], 'Vincular');
  if (!v) return;
  const r = await prrPedir('POST', urlProd(prr.id, `/presentaciones/${encodeURIComponent(f.plu)}/vincular`), { plu: v.plu });
  if (!r.ok) { await avisar(r.datos.error || 'No se pudo vincular'); return; }
  delete prr.grids[id];
  await prrRecargarProducto();
  avisoExito('Código vinculado');
}
async function prcEliminar(id, f) {
  if (!(await confirmar(`¿Eliminar el código “${f.plu}” (sin SIGA)? No se puede deshacer.`, { textoOk: 'Eliminar' }))) return;
  const r = await prrPedir('DELETE', urlProd(prr.id, `/presentaciones/${encodeURIComponent(f.plu)}`));
  if (!r.ok) { await avisar(r.datos.error || 'No se pudo eliminar'); return; }
  delete prr.grids[id];
  await prrRecargarProducto();
  avisoExito('Código eliminado');
}

if (typeof module === 'object' && module.exports) {
  module.exports = { prcDesdePrecarga, prcFilaDeCodigo, prcArmarLote, prcParsearPegado, prcCampoDeError, prcNuevaFila };
}
