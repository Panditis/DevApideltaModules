// ── Precios · Producción › Recetas/Envasado: pestaña Códigos (grilla editable por variedad) ─────────────────────────
// Script clásico después de precios_prod_receta_editor.js, precios_prod_codigos_insumos.js (tildes, puro), _pack.js y _estado.js.
// Contrato (back):
//   GET  productos/:id/codigos?recetaId=  → { actualizado, catalogo:[{plu,cantidad,rol,nombre,origen}], minutos, codigos:[{plu,sinSiga,kgPorUnidad,mayorista:'pack'|'bulto'|null,insumos:[{plu,cantidad,rol}]}] }
//   (el PUT manda mayorista:'pack'|'bulto' solo si está marcado; ausente = no mayorista. Duplicar no copia la marca.)
//   GET  plu/:plu/chequeo?productoId=&recetaId= → { existe, nombre, duenio }   (503 = SIGA caído)
//   PUT  productos/:id/codigos {actualizado, recetaId, codigos}  → todo o nada; { error, errores:[{fila,plu,error}] } | 409 | 503
//   GET  siga/formula/:plu → { componentes:[{plu,nombre,cantidad,unidad}] } · GET/PUT productos/:id/insumos[/variedad] (extras del autocompletado)
// Los códigos "Sin SIGA" (clave n-… vieja) no entran al PUT: sólo se vinculan o se eliminan con las rutas de presentación.
// Los minutos son de la variedad (pestaña Insumos): acá sólo se muestran. Pack/Bulto y Validar vienen de _pack.js / _estado.js.
// Cada código es una TARJETA de tres líneas (sin tabla ni scroll horizontal). Envasado (prcEsEnv) usa las mismas tarjetas con otra
// composición: lo propio (tarjeta, lote, pegado, errores, propuesta de SIGA) está en precios_prod_codigos_env.js (cargar después) y las
// reglas puras de copiar/Enter/guardar→validar en precios_prod_codigos_flujo.js. Su contrato difiere: ver el encabezado de env.

if (typeof module === 'object' && module.exports) Object.assign(globalThis, require('./precios_prod_codigos_insumos.js'));

// ── Puros ───────────────────────────────────────────────────────────────────────
const PRC_PLU = /^\d{1,12}$/;
let prcSeq = 0;

const prcNuevaFila = (extra = {}) => ({ rid: 'f' + ++prcSeq, plu: '', nombre: null, kg: '', ins: [], sinSiga: false, validado: false,
  estado: { t: 'ok', m: '' }, err: {}, costo: null, editada: false, granel: null, envase: null, tapa: null, extras: [], min: '', prop: {}, mayorista: '', ...extra });
// Código mayorista (spec 2026-11-24): '' = no; 'pack' | 'bulto' = vende como presentación mayorista de ese tipo. Cualquier otro valor cuenta como no.
const prcMayoristaTipo = v => (v === 'pack' || v === 'bulto' ? v : '');
const PRC_TXT_MAYORISTA_SIN_PACK = 'Un código mayorista no usa Pack/Bulto';
const prcTxtInsigniaMayorista = v => (prcMayoristaTipo(v) ? `Mayorista · ${v === 'pack' ? 'Pack' : 'Bulto'}` : '');
// Interruptor de la tarjeta → valor nuevo: activar = Bulto por defecto (o el tipo que ya tenía), desactivar = ''.
const prcMayoristaAlternar = (actual, activo) => (activo ? prcMayoristaTipo(actual) || 'bulto' : '');
// Campo del PUT codigos: ausente = no mayorista.
const prcMayoristaCuerpo = f => (prcMayoristaTipo(f.mayorista) ? { mayorista: f.mayorista } : {});
// Código de la API → fila de la grilla; los insumos quedan tal cual (las tildes se calculan contra el catálogo al pintar).
function prcFilaDeCodigo(c, nombreSiga = null, costo = null) {
  return prcNuevaFila({ plu: c.plu, nombre: nombreSiga || c.nombre || null, kg: prrTxt(c.kgPorUnidad), ins: (c.insumos || []).map(prciInsumo),
    sinSiga: !!c.sinSiga, validado: !!c.validado, mayorista: prcMayoristaTipo(c.mayorista), costo, estado: c.sinSiga ? { t: 'sin', m: 'Sin SIGA' } : { t: 'ok', m: nombreSiga ? 'En SIGA' : '' } });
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
    codigos.push({ plu, kgPorUnidad: kg, ...(insumos.length ? { insumos } : {}), ...prcMayoristaCuerpo(f) });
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
// ── Estado ──────────────────────────────────────────────────────────────────────
const prcGrid = id => prr.grids[id];
const prcCache = new Map(); // `${plu}|${recetaId}` → { t, r }  (el server cachea 60 s; acá igual)
const PRC_CACHE_MS = 60 * 1000;
const PRC_DEBOUNCE_MS = 400;
const PRC_MSG_SIGA = 'No se pudo verificar en SIGA, reintentá';
// Envasado comparte esta grilla: sin recetaId (una variedad = un producto) y con columnas propias (precios_prod_codigos_env.js).
const prcEsEnv = () => prr.clase === 'envasado';
const prcQsReceta = (id, sep) => (prcEsEnv() ? '' : `${sep}recetaId=${encodeURIComponent(id)}`);
const filaDe = (g, rid) => g.filas.find(f => f.rid === rid);
const prcGridNueva = id => ({ id, filas: null, actualizado: '', sucio: false, caido: false, error: null, pegar: false, gyv: false, valFallo: '',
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
  g.catalogo = datos.catalogo || []; g.minutos = datos.minutos ?? null; g.pend = []; g.notas = []; g.valFallo = '';
  const aFila = prcEsEnv() ? prcEnvFilaDeCodigo : prcFilaDeCodigo;
  g.filas = (datos.codigos || []).map(c => aFila(c, (pres[c.plu] || {}).nombre, (pres[c.plu] || {}).costoUnidad ?? null));
  g.sucio = false; g.error = null;
}

// ── Render ──────────────────────────────────────────────────────────────────────
// Cada código es una tarjeta (<article class="prct">): línea 1 = código, nombre, kg, costo, estado (y a la derecha Validar y el menú ⋯);
// línea 2 = composición (Envasado: materia prima / envase / tapa; Con receta: tildes de insumos); línea 3 = extras + MO (Envasado) y Pack/Bulto.
// El DOM va en orden de Tab (acciones al final); el CSS (.prct en CSS_PRR) las ubica arriba a la derecha.
const prcInput = (f, col, { cls = '', ph = '', modo = 'numeric', etiqueta }) => `<input class="prr-in ${cls}" data-c="${col}" data-rid="${f.rid}" inputmode="${modo}" autocomplete="off" value="${esc(f[col])}" placeholder="${ph}" aria-label="${etiqueta}"${f.err[col] ? ` aria-invalid="true" aria-describedby="e-${f.rid}-${col}"` : ''}>`;
// Peso: obligatorio; vacío = borde de aviso + "falta" (se actualiza al tipear, ver conectarGrillaCodigos).
const prcInputKg = (f, etiqueta, extra = '') => `${prcInput(f, 'kg', { cls: 'num' + extra + (String(f.kg).trim() ? '' : ' vacio-req'), modo: 'decimal', etiqueta })}<span class="prr-falta" data-falta="kg"${String(f.kg).trim() ? ' hidden' : ''}>falta</span>`;
const prcErr = (f, col) => `<div class="prr-err" id="e-${f.rid}-${col}" data-e="${col}">${f.err[col] ? esc(f.err[col]) : ''}</div>`;
const prcRot = t => `<span class="prct-rot" aria-hidden="true">${t}</span>`;
function htmlEstadoFila(f) {
  const t = f.estado.t, ico = { ok: 'ok', err: 'err', chk: 'chk', sin: 'sin', caido: 'err' }[t];
  return f.estado.m ? `<span class="prr-est ${t === 'caido' ? 'err' : t}">${prrIcono(ico)}${esc(f.estado.m)}</span>` : '';
}
// Estado de la tarjeta: lo de SIGA mientras se tipea/verifica, "Sin guardar" si hay cambios, y si no el estado de validación del costo.
const prcEstadoValidacion = f => prceEstado({ plu: f.plu, sinSiga: f.sinSiga, validado: f.validado }, prr.det);
function prcEstadoCelda(f) {
  if (f.sinSiga) return prceHtmlEstado(prcEstadoValidacion(f), f.plu, prr.det);
  if (['err', 'chk', 'caido'].includes(f.estado.t)) return htmlEstadoFila(f);
  if (f.editada) return '<span class="text-gris text-sm">Sin guardar</span>';
  return prceHtmlEstado(prcEstadoValidacion(f), f.plu, prr.det);
}
// Borde de la tarjeta según su estado (ver prcfNivelTarjeta).
const prcNivel = f => prcfNivelTarjeta(f, prcEstadoValidacion(f).t);
// Costo/u de la tarjeta; sin costo muestra "—" con el motivo en el title.
function prcCostoHtml(f) {
  const c = prcCosto(f);
  if (c != null) return '$ ' + fmtMoney(c);
  const falta = f.editada || f.sinSiga ? '' : prceFaltantes(f.plu, prr.det).completo;
  return `<span title="${esc(f.sinSiga ? 'Sin SIGA: no tiene costo' : f.editada ? 'Sin costo hasta guardar' : falta ? 'Sin costo: ' + falta.replace(/^Falta /, 'falta ') : 'Sin costo calculado')}">—</span>`;
}
// Densidad (Cómoda por defecto): se recuerda en sessionStorage y se aplica como data-dens en .prr (tokens en precios_prod_recetas.js).
const CLAVE_DENS_CODIGOS = 'prr.densidad';
function prcDensidad() { try { return prrDensidadValida(sessionStorage.getItem(CLAVE_DENS_CODIGOS)); } catch { return 'comoda'; } }
function prcFijarDensidad(d) {
  try { sessionStorage.setItem(CLAVE_DENS_CODIGOS, d); } catch { /* sin storage: vale solo para esta vista */ }
  document.querySelectorAll('.prr').forEach(r => { r.dataset.dens = d; });
  document.querySelectorAll('.prr-dens button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.dens === d)));
}
const PRC_ROL_PARTE = { envase: 'envase', tapa: 'tapa', etiqueta: 'extra' }; // color de cada tilde según su rol (sin rol: neutro)
// Línea 1: código, nombre (una línea, completo en el title), kg, costo/u y estado.
function prcHtmlLinea1(f, n) {
  const lab = c => `${c}, tarjeta ${n}`, p = f.prop || {};
  return `<div class="prct-l1">
    <div class="prct-c prct-c-plu">${prcRot('Código')}${prcInput(f, 'plu', { cls: 'font-semibold', etiqueta: lab('Código SIGA') })}${prcErr(f, 'plu')}</div>
    <div class="prct-c prct-c-nom">${prcRot('Nombre')}<div class="prct-nom" data-e="nom" title="${esc(f.nombre || '')}">${f.nombre ? esc(f.nombre) : ''}${f.aviso ? ` · ${esc(f.aviso)}` : ''}</div></div>
    <div class="prct-c prct-c-kg">${prcRot('kg')}${prcInputKg(f, lab('Peso en kg'), p.kg ? ' prop' : '')}${prcErr(f, 'kg')}${p.kg ? '<span class="prce-prop">propuesto</span>' : ''}</div>
    <div class="prct-c prct-c-costo">${prcRot('Costo/u')}<span class="prct-costo" data-costo>${prcCostoHtml(f)}</span></div>
    <div class="prct-c prct-c-est">${prcRot('Estado')}<span class="prct-est" data-e="estado">${prcEstadoCelda(f)}</span>${prcHtmlInsigniaMayorista(f)}</div></div>`;
}
// Validar (si se puede) y menú ⋯ con Duplicar y Quitar.
function prcHtmlAcciones(f, n) {
  return `<div class="prct-acc">${f.editada ? '' : prceHtmlValidar(f.plu, prcEstadoValidacion(f))}
    <details class="prct-menu"><summary aria-label="Más acciones de la tarjeta ${n}" title="Más acciones">⋯</summary>
      <div class="prct-menu-lista"><button type="button" data-a="dup" data-rid="${f.rid}">Duplicar</button><button type="button" class="peligro" data-a="quitar" data-rid="${f.rid}">Quitar</button></div></details></div>`;
}
// Con receta, línea 2: una fila de tildes con el insumo del catálogo efectivo (nombre corto, detalle completo en el title).
function prcHtmlInsumos(f, n, cols) {
  if (!cols.length) return prcErr(f, 'ins');
  const tilde = c => `<label class="prct-tilde${PRC_ROL_PARTE[c.rol] ? ' p-' + PRC_ROL_PARTE[c.rol] : ''}" title="${esc(`${c.nombre || c.plu} (${c.plu}) ${prciDetalle(c)}`)}"><input type="checkbox" data-c="t:${esc(c.plu)}" data-t="${esc(c.plu)}" data-rid="${f.rid}" aria-label="${esc(`${c.nombre || c.plu} ${prciDetalle(c)}, tarjeta ${n}`)}"${prciTiene(f.ins, c.plu) ? ' checked' : ''}><span>${esc(prciCorto(c.nombre, c.plu))}</span><small>${esc(prciDetalle(c))}</small></label>`;
  return `<div class="prct-l2 prct-ins" role="group" aria-label="Insumos de la tarjeta ${n}">${cols.map(tilde).join('')}</div>${prcErr(f, 'ins')}`;
}
// Insignia "Mayorista · Bulto" junto al estado (línea 1); se actualiza al alternar el interruptor (repinta la tarjeta).
const prcHtmlInsigniaMayorista = f => (prcMayoristaTipo(f.mayorista) ? `<span class="prct-may-ins" data-e="may-ins">${esc(prcTxtInsigniaMayorista(f.mayorista))}</span>` : '');
// Interruptor "Mayorista" (checkbox con rol switch) + tipo Pack | Bulto cuando está activo. Va en la línea 3, antes de Pack/Bulto.
function prcHtmlMayorista(f, n) {
  const t = prcMayoristaTipo(f.mayorista), op = v => `<option value="${v}"${t === v ? ' selected' : ''}>${v === 'pack' ? 'Pack' : 'Bulto'}</option>`;
  return `<div class="prct-may"><label class="prct-may-sw"><input type="checkbox" role="switch" data-my="on" data-rid="${f.rid}" aria-label="Mayorista, tarjeta ${n}"${t ? ' checked' : ''}><span>Mayorista</span></label>`
    + (t ? `<select class="prr-in prct-may-tipo" data-my="tipo" data-rid="${f.rid}" aria-label="Tipo de mayorista, tarjeta ${n}">${op('pack')}${op('bulto')}</select>` : '') + '</div>';
}
// Pack y Bulto vinculados; en un código mayorista no se usan (el server los ignora y no se borran): un solo bloque deshabilitado con la leyenda.
const prcHtmlPackBloque = f => (prcMayoristaTipo(f.mayorista)
  ? `<div class="prct-pk prct-pk-off" aria-disabled="true">${prcRot('Pack')}${prcRot('Bulto')}<span class="text-gris text-xs">${PRC_TXT_MAYORISTA_SIN_PACK}</span></div>`
  : prcHtmlPack(f, 'pack') + prcHtmlPack(f, 'bulto'));
// Pack / Bulto: texto chico con su rótulo; "+ asignar" o el editor inline salen de precios_prod_codigos_pack.js.
const prcHtmlPack = (f, tipo) => `<div class="prct-pk">${prcRot(tipo === 'pack' ? 'Pack' : 'Bulto')}${prcpHtmlCelda(f.plu, prr.id, prcpFilas(prr.det, f.plu), tipo)}</div>`;
// "Sin SIGA" (clave vieja): una sola línea, solo lectura hasta vincular.
function prcHtmlSinSiga(f, n) {
  return `<article class="prct" data-rid="${f.rid}" data-sin="1" data-est="" aria-label="Código ${esc(f.plu)} sin SIGA">
    <div class="prct-l1"><div class="prct-c prct-c-plu"><b class="tabular-nums">${esc(f.plu)}</b></div>
      <div class="prct-c prct-c-nom"><div class="prct-nom" title="${esc(f.nombre || '')}">${esc(f.nombre || 'código viejo, no existe en SIGA')}</div></div>
      <div class="prct-c text-gris text-sm">${esc(f.kg)} kg · solo lectura hasta vincular</div>
      <div class="prct-c prct-c-est"><span class="prct-est" data-e="estado">${prcEstadoCelda(f)}</span></div></div>
    <div class="prct-acc"><button type="button" class="prr-lk" data-a="vincular" data-rid="${f.rid}" aria-label="Vincular ${esc(f.plu)} a un código SIGA">Vincular</button>
      <button type="button" class="prr-lk peligro" data-a="eliminar" data-rid="${f.rid}" aria-label="Eliminar ${esc(f.plu)}">Eliminar</button></div></article>`;
}
// ant = tarjeta anterior (para los botones "↑ copiar", sólo Envasado).
function htmlFilaCodigo(f, n, cols, ant = null) {
  if (f.sinSiga) return prcHtmlSinSiga(f, n);
  const resto = prcEsEnv() ? prcEnvHtmlLineas(f, n, ant) : `${prcHtmlInsumos(f, n, cols)}<div class="prct-l3">${prcHtmlMayorista(f, n)}${prcHtmlPackBloque(f)}</div>`;
  return `<article class="prct" data-rid="${f.rid}" data-est="${prcNivel(f)}" aria-label="Código ${esc(f.plu || 'nuevo')}, tarjeta ${n}">${prcHtmlLinea1(f, n)}${prcHtmlAcciones(f, n)}${resto}</article>`;
}
const prcTxtPegado = () => (prcEsEnv() ? PRC_ENV_TXT_PEGADO : 'Pegá la columna de códigos de Excel y, si querés, el peso (kg) al lado. Una fila por línea; los insumos se tildan solos desde la fórmula de SIGA.');
function htmlGrillaCodigos(id) {
  let g = prcGrid(id);
  if (!g) { prcCargar(id); g = prcGrid(id); }
  if (g.error) return `<div class="prr-caja prr-vacio"><p class="text-crit mb-2">${esc(g.error)}</p><button type="button" class="${btnCls}" id="prcReint">Reintentar</button></div>`;
  if (!g.filas) return '<div class="prr-caja prr-vacio"><span class="spin"></span> Cargando códigos…</div>';
  const nombreVar = ((prr.det.definicion.recetas || {})[id] || {}).nombre || prr.det.definicion.nombre || '';
  const cols = prciColumnas(g.catalogo, g.pend, g.filas);
  const vacio = !g.filas.length ? `<div class="prr-vacio"><span class="prr-vacio-acc">Esta variedad no tiene códigos todavía <button type="button" class="${btnPrim}" data-a="vacio-mas">+ Agregar código</button></span></div>` : '';
  const nVal = prceParaValidar(g.filas.filter(f => !f.editada && !f.sinSiga), prr.det).length;
  const sinCat = !cols.length && !prcEsEnv() ? '<div class="prr-aviso" role="status">Sin catálogo de insumos · <button type="button" class="prr-btn2" data-a="irinsumos">Definir insumos</button> para tildarlos en cada código.</div>' : '';
  const notas = g.notas.map(t => (typeof t === 'object' // nota con reintento (precios_prod_codigos_env.js)
    ? `<div class="prr-aviso" role="status">${esc(t.t)} <button type="button" class="prr-lk" data-a="env-reintentar" data-rid="${esc(t.rid)}">Reintentar propuesta</button></div>`
    : `<div class="prr-aviso" role="status">${esc(t)}</div>`)).join('');
  return `<div class="prr-caja" data-grilla="${esc(id)}">
    <div class="prct-top">
      <div class="prr-barra">
        <button type="button" class="${btnCls}" id="prcMas">+ Código</button>
        <button type="button" class="${btnCls}" id="prcPegar" aria-expanded="${g.pegar}" title="Pega la columna de códigos desde Excel">Pegar códigos</button>
        <span class="prr-dens" role="group" aria-label="Densidad de las tarjetas">${['comoda', 'compacta'].map(d => `<button type="button" data-dens="${d}" aria-pressed="${prcDensidad() === d}">${d === 'comoda' ? 'Cómoda' : 'Compacta'}</button>`).join('')}</span>
        <span id="prcTodos">${prceHtmlValidarTodos(nVal)}</span>
        <span class="ml-auto flex gap-2 flex-wrap"><button type="button" class="${btnCls}" id="prcDescartar"${g.sucio ? '' : ' disabled'}>Descartar</button>
          <button type="button" class="${btnCls}" id="prcGuardar">Guardar códigos</button>
          <button type="button" class="${btnPrim}" id="prcGuardarValidar" title="Guarda los códigos y, si se guardaron bien, valida el costo de los que se puedan validar">Guardar y validar</button></span></div>
      <div class="prr-resumen" id="prcResumen" role="status" aria-label="Resumen de códigos por estado">${htmlResumenCodigos(g)}</div></div>
    ${prcEsEnv() ? '' : `<div class="px-3 py-2 text-sm" id="prcMO">Mano de obra: <b class="tabular-nums text-ink">${esc(prciMinutosTxt(g.minutos))}</b> <span class="text-gris">(de la variedad)</span> · <button type="button" class="prr-lk" data-a="irinsumos">Cambiar en Insumos</button></div>`}
    <div id="prcAviso" role="status"></div><div id="prcValFallo">${htmlValFallo(g)}</div>${sinCat}${notas}
    <div id="prcPegado" class="${g.pegar ? '' : 'hidden'} prr-aviso" style="background:var(--prr-fondo-cab);color:var(--prr-ink);border-color:var(--prr-borde-fuerte)">
      <label class="block text-xs mb-1" for="prcTxt">${prcTxtPegado()}</label>
      <textarea id="prcTxt" class="prr-in" style="height:220px;padding:8px 10px" spellcheck="false"></textarea>
      <div class="flex gap-2 mt-2"><button type="button" class="${btnPrim}" id="prcPegarOk">Agregar códigos</button><button type="button" class="${btnCls}" id="prcPegarX">Cancelar</button></div>
      <div id="prcRechazos" role="alert" class="prr-err mt-1"></div></div>
    <div class="prct-lista" id="prcFilas" aria-label="Códigos de ${esc(nombreVar)}">${g.filas.map((f, i) => htmlFilaCodigo(f, i + 1, cols, prcfAnterior(g.filas, f))).join('')}${vacio}</div>
    <div class="prr-pie" id="prcPie">${htmlPieCodigos(g)}</div></div>`;
}
// Aviso persistente cuando el guardado salió bien pero la validación no: se reintenta sólo la validación.
const htmlValFallo = g => (g.valFallo ? `<div class="prr-aviso crit" role="alert">${esc(g.valFallo)} <button type="button" class="prr-btn2" data-a="reintentar-validar">Reintentar validar</button></div>` : '');
// Barra de resumen: conteos por estado; cada uno salta a la primera tarjeta de ese estado.
function htmlResumenCodigos(g) {
  const clase = { sinValidar: 'sin-validar', faltantes: 'falta', error: 'falta' };
  return prceTextoResumen(prceResumen(g.filas, prr.det)).map((p, i) => (i ? '<span class="sep" aria-hidden="true">·</span>' : '') + (p.k === 'total' ? `<b class="tabular-nums">${esc(p.txt)}</b>`
    : `<button type="button" data-a="salto" data-k="${p.k}" class="${clase[p.k] || ''}"${p.n ? ' title="Ir al primero"' : ' disabled'}>${esc(p.txt)}</button>`)).join('');
}
// Salto a la primera tarjeta de un estado: la centra y enfoca el campo con error, el código o la acción de la tarjeta.
function prcSaltar(g, k) {
  const i = prceResumen(g.filas, prr.det).primero[k], f = i === undefined ? null : g.filas[i];
  const tarjeta = f && document.querySelector(`#prcFilas .prct[data-rid="${f.rid}"]`);
  if (!tarjeta) return;
  tarjeta.scrollIntoView({ block: 'center' });
  const e = tarjeta.querySelector('[aria-invalid=true]') || tarjeta.querySelector('[data-c=plu]') || tarjeta.querySelector('button');
  if (e) e.focus();
}
function htmlPieCodigos(g) {
  const cs = g.filas.map(prcCosto).filter(c => c != null);
  const rango = cs.length ? ` · costo por unidad de $ ${fmtMoney(Math.min(...cs))} a $ ${fmtMoney(Math.max(...cs))}` : '';
  return `<span><b class="tabular-nums text-ink">${g.filas.length}</b> código${g.filas.length === 1 ? '' : 's'}${rango}</span>
    <span class="ml-auto">Tab avanza · Enter pasa al campo siguiente${prcEsEnv() ? ' · Ctrl+↑ copia de la tarjeta anterior' : ''} · ↑↓ entre tarjetas · Esc deshace el campo</span>`;
}
// Repinta la grilla conservando el foco (la usan los eventos, Pack/Bulto, Validar y el autocompletado).
function prcRepintar(id, foco = null, forzar = false) {
  const g = prcGrid(id), panel = $prr('prrPanel');
  if (!g || !panel || (!forzar && !panel.querySelector(`[data-grilla="${CSS.escape(id)}"]`))) return;
  const a = document.activeElement;
  const sel = foco || (a && panel.contains(a) ? prcfSelectorFoco(a.dataset) : null);
  panel.innerHTML = htmlGrillaCodigos(id);
  conectarGrillaCodigos(id);
  prrMarcarSucio(); prcActualizarContador(g);
  const e = sel && panel.querySelector(sel);
  if (e) e.focus();
}

// ── Chequeo por celda ───────────────────────────────────────────────────────────
function prcPintarFilaEstado(g, f) {
  const tr = document.querySelector(`#prcFilas .prct[data-rid="${f.rid}"]`);
  if (!tr) return;
  tr.dataset.est = prcNivel(f);
  tr.querySelectorAll('[data-e]').forEach(e => {
    const k = e.dataset.e;
    if (k === 'estado') e.innerHTML = prcEstadoCelda(f);
    else if (k === 'nom') { e.textContent = (f.nombre || '') + (f.aviso ? ` · ${f.aviso}` : ''); e.title = f.nombre || ''; }
    else e.textContent = f.err[k] || '';
  });
  tr.querySelectorAll('input[data-c]').forEach(i => {
    if (f.err[i.dataset.c]) { i.setAttribute('aria-invalid', 'true'); i.setAttribute('aria-describedby', `e-${f.rid}-${i.dataset.c}`); }
    else { i.removeAttribute('aria-invalid'); i.removeAttribute('aria-describedby'); }
  });
  const c = tr.querySelector('[data-costo]');
  if (c) c.innerHTML = prcCostoHtml(f);
  const fk = tr.querySelector('[data-falta=kg]'), ik = tr.querySelector('input[data-c=kg]');
  if (fk && ik) { const v = !String(f.kg).trim(); fk.hidden = !v; ik.classList.toggle('vacio-req', v); }
  prcAvisoGlobal(g);
}
function prcAvisoGlobal(g) {
  const a = $prr('prcAviso');
  if (a) a.innerHTML = g.caido ? `<div class="prr-aviso crit">${prrIcono('err')} ${esc(PRC_MSG_SIGA)}. No se puede guardar hasta que SIGA responda. <button type="button" class="prr-lk" id="prcReint2">Reintentar</button></div>` : '';
  const re = $prr('prcReint2');
  if (re) re.onclick = () => { g.caido = false; g.filas.filter(f => f.estado.t === 'caido').forEach(f => prcChequear(g, f)); prcAvisoGlobal(g); };
  const ocupado = g.caido || g.guardando || g.gyv || g.filas.some(f => f.estado.t === 'chk');
  ['prcGuardar', 'prcGuardarValidar'].forEach(k => { const b = $prr(k); if (b) b.disabled = ocupado; });
  $prr('prcDescartar') && ($prr('prcDescartar').disabled = !g.sucio);
  const pie = $prr('prcPie');
  if (pie) pie.innerHTML = htmlPieCodigos(g);
  const res = $prr('prcResumen');
  if (res) res.innerHTML = htmlResumenCodigos(g);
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
  if (f.estado.t === 'ok' && f.estado.m) { if (prcEsEnv()) prcEnvPrecargar(g, f); else prcAutocompletar(g, f); }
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
// Campo de cada clave de prcfOrden*: el primero que exista en la tarjeta (un espacio con ítem elegido no tiene buscador y se salta).
const PRC_SEL_CAMPO = { plu: '[data-c="plu"]', kg: '[data-c="kg"]', granel: 'input[data-busca="granel"]', envase: 'input[data-busca="envase"]', tapa: 'input[data-busca="tapa"]',
  extras: 'input[data-busca="extras"]', min: '[data-c="min"]', ins: 'input[data-t]' };
// Duplicar desde el menú ⋯: copia la tarjeta sin código (ni nombre) justo debajo.
function prcDuplicar(g, f, { marcar, repintar }) {
  const copia = prcNuevaFila({ kg: f.kg, ins: f.ins.map(prciInsumo), editada: true, ...(prcEsEnv() ? prcEnvCopia(f) : {}) });
  g.filas.splice(g.filas.indexOf(f) + 1, 0, copia);
  marcar(); repintar(`.prct[data-rid="${copia.rid}"] [data-c=plu]`);
}
function conectarGrillaCodigos(id) {
  const raiz = document.querySelector(`[data-grilla="${CSS.escape(id)}"]`), g = prcGrid(id);
  if (!raiz) { const re = $prr('prcReint'); if (re) re.onclick = () => { delete prr.grids[id]; prrPintarPanel(); }; return; }
  const repintar = foco => prcRepintar(id, foco);
  const marcar = () => { g.sucio = true; prrMarcarSucio(); const d = $prr('prcDescartar'); if (d) d.disabled = false; };
  prcpConectar(raiz, { repintar: () => prcRepintar(id), alGuardar: prcRecargarDet });
  prceConectar(raiz, { productoId: prr.id, pedidoTodos: prcePedidoTodos(prcEsEnv() ? null : id), repintar: () => prcRepintar(id), alValidar: res => prcTrasValidar(g, res) });
  let valorAlEntrar = '';
  raiz.addEventListener('focusin', e => { if (e.target.dataset.c) valorAlEntrar = e.target.value; });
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
  raiz.addEventListener('change', e => { // interruptor Mayorista y su tipo (sin pasos extra: se guarda con "Guardar códigos")
    const t = e.target, f = filaDe(g, t.dataset.rid);
    if (!t.dataset.my || !f) return;
    f.mayorista = t.dataset.my === 'on' ? prcMayoristaAlternar(f.mayorista, t.checked) : prcMayoristaTipo(t.value) || 'bulto';
    f.editada = true; marcar();
    repintar(`.prct[data-rid="${f.rid}"] [data-my=${t.dataset.my}]`);
  });
  if (prcEsEnv()) prcEnvConectar(raiz, g, { repintar, marcar });
  raiz.addEventListener('keydown', e => prcTeclas(e, g, valorAlEntrar));
  raiz.addEventListener('click', e => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const f = filaDe(g, b.dataset.rid);
    if (b.dataset.a === 'quitar') { g.filas = g.filas.filter(x => x !== f); marcar(); repintar(); }
    else if (b.dataset.a === 'dup') { if (f) prcDuplicar(g, f, { marcar, repintar }); }
    else if (b.dataset.a === 'vincular') prcVincular(id, f);
    else if (b.dataset.a === 'eliminar') prcEliminar(id, f);
    else if (b.dataset.a === 'irinsumos') prcIrAInsumos();
    else if (b.dataset.a === 'salto') prcSaltar(g, b.dataset.k);
    else if (b.dataset.a === 'reintentar-validar') prcReintentarValidar(id);
    else if (b.dataset.a === 'vacio-mas') $prr('prcMas').click();
  });
  if (!document._prctMenuOk) { // el menú ⋯ se cierra al hacer clic afuera
    document._prctMenuOk = true;
    document.addEventListener('click', e => document.querySelectorAll('.prct-menu[open]').forEach(d => { if (!d.contains(e.target)) d.removeAttribute('open'); }));
  }
  document.querySelectorAll('.prr').forEach(r => { r.dataset.dens = prcDensidad(); });
  document.querySelectorAll('.prr-dens button').forEach(b => { b.onclick = () => prcFijarDensidad(b.dataset.dens); });
  $prr('prcMas').onclick = () => prcAbrirModalCodigo(id); // modal: código de SIGA + fórmula (precios_prod_codigos_modal.js)
  $prr('prcPegar').onclick = () => { g.pegar = !g.pegar; $prr('prcPegado').classList.toggle('hidden', !g.pegar); $prr('prcPegar').setAttribute('aria-expanded', String(g.pegar)); if (g.pegar) $prr('prcTxt').focus(); };
  $prr('prcPegarX').onclick = () => { g.pegar = false; $prr('prcPegado').classList.add('hidden'); $prr('prcPegar').setAttribute('aria-expanded', 'false'); $prr('prcPegar').focus(); };
  $prr('prcPegarOk').onclick = () => {
    const { filas, rechazos } = (prcEsEnv() ? prcEnvParsearPegado : prcParsearPegado)($prr('prcTxt').value);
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
  $prr('prcGuardarValidar').onclick = () => prcGuardarYValidar(id);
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
// Enter: al campo siguiente de la tarjeta y, desde el último, al código de la siguiente (no crea tarjetas; para eso está "+ Código").
function prcEnter(el, tarjetas, i) {
  const tarjeta = tarjetas[i];
  if (!tarjeta) return;
  const d = prcfDestinoEnter({ orden: prcEsEnv() ? PRCF_ORDEN_ENV : PRCF_ORDEN_REC, actual: prcfClaveCampo(el.dataset.c), haySiguiente: i + 1 < tarjetas.length,
    disponibles: Object.keys(PRC_SEL_CAMPO).filter(k => tarjeta.querySelector(PRC_SEL_CAMPO[k])) });
  const destino = d && (d.tarjeta === 'misma' ? tarjeta : tarjetas[i + 1]);
  const x = destino && destino.querySelector(PRC_SEL_CAMPO[d.campo]);
  if (x) { x.focus(); if (typeof x.select === 'function') x.select(); }
}
// Enter avanza (ver prcEnter), ↑↓ entre tarjetas en el mismo campo, Esc deshace el campo.
function prcTeclas(e, g, valorAlEntrar) {
  const menu = e.target.closest && e.target.closest('.prct-menu[open]');
  if (menu && e.key === 'Escape') { e.preventDefault(); menu.removeAttribute('open'); menu.querySelector('summary').focus(); return; }
  const col = e.target.dataset.c;
  if (!col) return;
  const tarjetas = [...document.querySelectorAll('#prcFilas .prct[data-rid]:not([data-sin])')], i = tarjetas.findIndex(t => t.dataset.rid === e.target.dataset.rid);
  const ir = k => { const t = tarjetas[k]; const inp = t && t.querySelector(`[data-c="${col}"]`); if (inp) { inp.focus(); inp.select(); return true; } return false; };
  if (e.key === 'Escape') {
    if (e.target.type === 'checkbox') return;
    e.preventDefault(); e.stopPropagation();
    if (e.target.value !== valorAlEntrar) { e.target.value = valorAlEntrar; e.target.dispatchEvent(new Event('input', { bubbles: true })); }
  } else if (e.key === 'Enter') { e.preventDefault(); prcEnter(e.target, tarjetas, i); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); ir(i + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); ir(i - 1); }
}

// ── Guardado ────────────────────────────────────────────────────────────────────
// 1) Si hay insumos nuevos tildados: PUT insumos/variedad (delta actual + extras) → nuevo `actualizado`. 2) PUT codigos con ese sello.
// Si la 2ª falla, el catálogo ya quedó guardado y se avisa.
async function prcGuardarCatalogo(g, extras) {
  const a = await prrPedir('GET', urlProd(prr.id, '/insumos' + prcQsReceta(g.id, '?')));
  if (!a.ok) return { r: a, msg: a.datos.error || 'No se pudo leer el catálogo de insumos de la variedad' };
  const delta = prciDelta(a.datos.delta, extras);
  const r = await prrPedir('PUT', urlProd(prr.id, '/insumos/variedad'), { recetaId: g.id, actualizado: g.actualizado, delta });
  if (!r.ok) return { r, msg: r.datos.error || 'No se pudieron agregar los insumos al catálogo' };
  g.actualizado = r.datos.actualizado || g.actualizado;
  g.catalogo = (r.datos.efectivo || {}).catalogo || g.catalogo;
  g.pend = [];
  return null;
}
// → true si los códigos quedaron guardados (la grilla ya se rearmó con la respuesta); false si no (el motivo ya está en pantalla).
// silencioso: no avisa el éxito (lo avisa quien la llamó, p. ej. "Guardar y validar").
async function prcGuardar(id, { silencioso = false } = {}) {
  const g = prcGrid(id);
  if (g.guardando) return false;
  g.guardando = true; prcAvisoGlobal(g);
  await g.cola; // el autocompletado en curso termina de tildar antes de armar el lote
  const { codigos, indices, errores } = (prcEsEnv() ? prcEnvArmarLote : prcArmarLote)(g.filas);
  g.filas.forEach(f => { f.err = {}; });
  errores.forEach(x => { g.filas[x.i].err[x.campo] = x.error; g.filas[x.i].estado = { t: 'err', m: x.error }; });
  if (errores.length) { g.guardando = false; g.filas.forEach(f => prcPintarFilaEstado(g, f)); const p = document.querySelector('#prcFilas [aria-invalid=true]'); if (p) p.focus(); return false; }
  const extras = prcEsEnv() ? [] : prciExtrasAGuardar(g.filas, g.pend);
  let prefijo = '';
  if (extras.length) {
    const falla = await prcGuardarCatalogo(g, extras);
    if (falla) { g.guardando = false; await prcFallo(g, id, falla.r, falla.msg, indices, ''); return false; }
    prefijo = 'Los insumos nuevos ya se agregaron al catálogo de la variedad, pero los códigos no se guardaron. ';
  }
  const r = await prrPedir('PUT', urlProd(prr.id, '/codigos'), { actualizado: g.actualizado, ...(prcEsEnv() ? {} : { recetaId: id }), codigos });
  g.guardando = false;
  if (r.ok) {
    const quitados = r.datos.quitados || [];
    await prrRecargarProducto(); // costos nuevos y contadores; la grilla se rearma con la respuesta
    prcAplicar(prr.grids[id] || (prr.grids[id] = prcGridNueva(id)), r.datos);
    prrPintarPanel();
    if (!silencioso) avisoExito(quitados.length ? `Códigos guardados (${quitados.length} quitado${quitados.length === 1 ? '' : 's'})` : 'Códigos guardados');
    return true;
  }
  await prcFallo(g, id, r, r.datos.error || 'No se pudo guardar', indices, prefijo, r.datos.errores);
  return false;
}
// Fallo de cualquiera de los dos PUT: 503 bloquea hasta que SIGA responda, 409 recarga, errores de fila van a su tarjeta.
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
      f.err[(prcEsEnv() ? prcEnvCampoDeError : prcCampoDeError)(x.error)] = x.error; f.estado = { t: 'err', m: x.error };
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
// Valida todos los códigos validables (mismo pedido y mismo manejo que "Validar todos") → resultado de prceInterpretar.
// Nunca lanza ni deja la validación "ocupada": prceEst.ocupado se libera siempre.
async function prcValidarTodosYa(g) {
  if (prceEst.ocupado) return { tipo: 'error', msg: 'Ya hay una validación en curso' };
  prceEst.ocupado = 'todos'; prcRepintar(g.id);
  try {
    const x = prceInterpretar(await prrPedir('POST', urlProd(prr.id, '/validar'), prcePedidoTodos(prcEsEnv() ? null : g.id)));
    if (x.tipo !== 'ok') return x;
    try { await prcTrasValidar(g, { omitidos: x.omitidos }); }
    catch (e) { return { tipo: 'error', msg: `Se validó, pero no se pudo recargar el costo (${e && e.message ? e.message : 'error desconocido'})` }; }
    return x;
  } finally { prceEst.ocupado = null; }
}
// "Guardar y validar": guarda y, solo si guardó bien, valida; si la validación falla queda el aviso con "Reintentar validar".
async function prcGuardarYValidar(id) {
  const g0 = prcGrid(id);
  if (g0.gyv) return;
  g0.gyv = true; g0.valFallo = ''; prcAvisoGlobal(g0);
  let res = { estado: 'no-guardo' };
  try {
    res = await prcfGuardarYValidar({
      guardar: () => prcGuardar(id, { silencioso: true }),
      cuantos: () => { const h = prcGrid(id); return h ? prceParaValidar(h.filas.filter(f => !f.editada && !f.sinSiga), prr.det).length : 0; },
      validar: () => prcValidarTodosYa(prcGrid(id)),
    });
  } finally {
    g0.gyv = false;
    const h = prcGrid(id);
    if (h) { h.gyv = false; if (res.estado === 'guardo-sin-validar') h.valFallo = prcfMensaje(res); }
  }
  if (res.estado === 'listo' || res.estado === 'guardo') avisoExito(prcfMensaje(res));
  if (prcGrid(id)) prcRepintar(id);
}
async function prcReintentarValidar(id) {
  const g = prcGrid(id);
  if (!g || g.gyv) return;
  g.gyv = true; g.valFallo = '';
  try {
    const x = await prcValidarTodosYa(g);
    const h = prcGrid(id) || g;
    h.valFallo = x.tipo === 'ok' ? '' : prcfMensaje({ estado: 'guardo-sin-validar', msg: x.msg });
    if (x.tipo === 'ok') avisoExito('Códigos validados');
  } finally { g.gyv = false; const h = prcGrid(id); if (h) h.gyv = false; }
  prcRepintar(id);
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
  module.exports = { prcFilaDeCodigo, prcArmarLote, prcParsearPegado, prcCampoDeError, prcNuevaFila, prcMayoristaTipo, prcMayoristaAlternar, prcMayoristaCuerpo, prcTxtInsigniaMayorista };
}
