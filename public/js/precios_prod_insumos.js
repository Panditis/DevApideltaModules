// ── Precios · Producción › pestaña "Insumos y MO" (base/familia) e "Insumos" (variedad) ──────────────────────────
// Script clásico, después de precios_prod_insumos_puro.js (helpers puros) y de precios_prod_recetas.js (estado `prr`, prrPedir,
// prrMarcarSucio, estilos). Un solo estado de edición por pestaña en prr.eds['ins:<clave>'] (sucio / Descartar cambios, como
// el editor de recetas). Base: catálogo de insumos + minutos por defecto (PUT insumos/base). Variedad: delta sobre la base
// (PUT insumos/variedad). Con receta: el sello es el del PRODUCTO; Envasado base: el de la FAMILIA. "Aplicar" lo da
// piaAplicar (precios_prod_insumos_aplicar.js); sin esa función el botón queda deshabilitado.

// ── Contexto y carga ────────────────────────────────────────────────────────────
function piCtxActual() {
  const fam = prr.clase === 'envasado' && !prr.id ? preFamiliaDe(pre.arbol, pre.fam) : null; // precios_prod_envasado.js
  return piArmarCtx({ clase: prr.clase, id: prr.id, tab: prr.tab, baseTab: prr.det && prr.clase === 'receta' ? estructuraProducto(prr.det).baseTab : null,
    famProductoId: fam && fam.variedades[0] ? fam.variedades[0].id : null });
}
const piEd = ctx => prr.eds[ctx.key];
async function piCargar(ctx) {
  const pendiente = prr.eds[ctx.key] = { cargando: true, sucio: false };
  const r = await prrPedir('GET', urlProd(ctx.productoId, piUrlInsumos(ctx)));
  if (prr.eds[ctx.key] !== pendiente) return; // descartado o cambió de producto mientras cargaba
  if (!r.ok || (ctx.modo === 'variedad' && !r.datos.efectivo)) prr.eds[ctx.key] = { error: r.datos.error || 'No se pudo cargar los insumos', sucio: false };
  else prr.eds[ctx.key] = ctx.modo === 'base' ? piEdBase(r.datos) : piEdVariedad(r.datos);
  piRepintar(ctx);
}
// Repinta sólo si el panel sigue mostrando este editor (la carga es asíncrona).
function piRepintar(ctx, foco = null) {
  const p = $prr('prrPanel');
  if (!p || !p.querySelector(`[data-ins="${ctx.key}"]`)) return;
  p.innerHTML = htmlInsumos(ctx);
  conectarInsumos(ctx);
  prrMarcarSucio();
  if (foco) { const e = p.querySelector(foco); if (e) e.focus(); }
}
// Un guardado cambia el sello del producto: se propaga a lo que lo usa para que el próximo PUT no dé 409.
function piPropagarSello(nuevo) {
  if (!nuevo) return;
  if (prr.det && prr.det.definicion) prr.det.definicion.actualizado = nuevo;
  Object.values(prr.grids).forEach(g => { if (g) g.actualizado = nuevo; });
  Object.entries(prr.eds).forEach(([k, e]) => { if (k.startsWith('ins:') && e && e.sello !== undefined && !(e.modo === 'base' && prr.clase === 'envasado')) e.sello = nuevo; });
}

// ── Render ──────────────────────────────────────────────────────────────────────
const piCaja = (ctx, html) => `<div class="prr-caja prr-vacio" data-ins="${ctx.key}">${html}</div>`;
function piAplicarEstado(ed, guardado) {
  if (typeof piaAplicar !== 'function') return { off: true, tit: 'El diálogo de aplicar no está disponible' };
  if (ed.sucio) return { off: true, tit: 'Guardá los cambios antes de aplicar' };
  if (!guardado) return { off: true, tit: 'Guardá este insumo antes de aplicarlo' };
  return { off: false, tit: 'Copia el valor actual a los códigos que ya usan este insumo' };
}
const piBtnAplicar = (ed, guardado, que, plu, nombre) => {
  const e = piAplicarEstado(ed, guardado);
  return `<button type="button" class="prr-lk" data-a="aplicar" data-que="${que}" data-plu="${esc(plu || '')}" title="${esc(e.tit)}"${e.off ? ' disabled' : ''} aria-label="Aplicar ${esc(nombre)} a los códigos que lo usan">Aplicar a códigos</button>`;
};
const piSelectRol = (valor, attrs, etiqueta, sinOtros = false) => `<select class="prr-in" ${attrs} aria-label="${esc(etiqueta)}">${PI_ROLES.filter(r => !(sinOtros && r[0] === '')).map(([v, t]) => `<option value="${v}"${v === valor ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
const piNombre = it => (it.nombre ? `${esc(it.nombre)} <span class="text-gris tabular-nums">(${esc(it.plu)})</span>` : `<span class="tabular-nums">${esc(it.plu)}</span>`);

function htmlAvisoIns(a) {
  if (!a) return '';
  const lista = a.tipo === 'huerfanos' ? `<div style="white-space:pre-line;margin-top:4px">${esc(piTextoHuerfanos(a.huerfanos))}</div><div style="margin-top:4px">No se guardó nada. Volvé a agregar esos insumos al catálogo, o sacá la sobrescritura en cada variedad primero.</div>` : '';
  const recargar = a.tipo === 'sello' ? ' <button type="button" class="prr-lk" id="piRecargar">Recargar (descarta mis cambios)</button>' : '';
  return `<div class="prr-aviso crit" role="alert">${esc(a.mensaje)}${recargar}${lista}</div>`;
}
const piCampoMinutos = (ed, ph, nota, aplicar) => `<label>Mano de obra por defecto (min por unidad)<input class="prr-in num" style="width:9rem" data-f="minutos" inputmode="decimal" value="${esc(ed.minutos)}" placeholder="${esc(ph)}"></label>
  <span class="text-xs text-gris" style="padding-bottom:6px">${nota}</span>${aplicar}`;
const piBarraGuardar = (ed, extra = '') => `<span class="ml-auto flex gap-2">${extra}<button type="button" class="${btnCls}" id="piDescartar"${ed.sucio ? '' : ' disabled'}>Descartar cambios</button>
  <button type="button" class="${btnPrim}" id="piGuardar"${ed.sucio ? '' : ' disabled'}>Guardar</button></span>`;
const piTabla = (cab, filas, vacio, caption) => `<table class="prr-t"><caption class="sr-only">${esc(caption)}</caption><thead><tr>${cab}</tr></thead>
  <tbody id="piFilas">${filas || `<tr><td colspan="4" class="prr-vacio">${vacio}</td></tr>`}</tbody></table>`;
const PI_CAB = '<th>Insumo</th><th class="num" style="width:7.5rem">Cantidad por unidad</th><th style="width:9rem">Rol</th><th><span class="sr-only">Acciones</span></th>';

function htmlInsumos(ctx) {
  if (!ctx) return '<div class="prr-caja prr-vacio" data-ins="ins:fam">Esta familia todavía no tiene variedades: creá una para definir el catálogo de insumos.</div>';
  let ed = piEd(ctx);
  if (!ed) { piCargar(ctx); ed = piEd(ctx); }
  if (ed.cargando) return piCaja(ctx, '<span class="spin"></span> Cargando insumos…');
  if (ed.error) return piCaja(ctx, `<p class="text-crit mb-2">${esc(ed.error)}</p><button type="button" class="${btnCls}" id="piReint">Reintentar</button>`);
  return ctx.modo === 'base' ? htmlInsumosBase(ctx, ed) : htmlInsumosVariedad(ctx, ed);
}
function htmlInsumosBase(ctx, ed) {
  const guardados = new Set(((ed.datos.base || {}).catalogo || []).map(x => String(x.plu)));
  const donde = ctx.clase === 'envasado' ? 'la familia' : 'el producto';
  const filas = ed.catalogo.map((it, i) => `<tr data-i="${i}"><td>${piNombre(it)}</td>
    <td><input class="prr-in num" data-f="cant" data-i="${i}" inputmode="decimal" value="${esc(it.cant)}" aria-label="Cantidad de ${esc(it.nombre || it.plu)}"></td>
    <td>${piSelectRol(it.rol, `data-f="rol" data-i="${i}"`, 'Rol de ' + (it.nombre || it.plu))}</td>
    <td class="acc">${piBtnAplicar(ed, guardados.has(it.plu), 'insumo', it.plu, it.nombre || it.plu)}<button type="button" class="prr-lk peligro" data-a="quitar" data-i="${i}" aria-label="Quitar ${esc(it.nombre || it.plu)}">Quitar</button></td></tr>`).join('');
  const minAplicar = piBtnAplicar(ed, piNum(((ed.datos.base || {}).minutosDefault)) != null, 'minutos', null, 'los minutos');
  return `<div class="prr-caja" data-ins="${ctx.key}">
    <div class="prr-campos">${piCampoMinutos(ed, 'sin definir', 'Las variedades lo heredan salvo que tengan minutos propios.', minAplicar)}</div>
    <div id="piAviso">${htmlAvisoIns(ed.aviso)}</div>
    <div class="prr-barra">${htmlBuscadorSiga('piBusca', `Agregar insumo al catálogo de ${donde} (PLU o nombre de SIGA)…`)}
      <button type="button" class="${btnCls}" id="piPropuesta"${ed.sucio ? ' disabled title="Guardá o descartá los cambios primero"' : ''}>Armar desde los códigos actuales</button>
      ${piBarraGuardar(ed)}</div>
    ${piTabla(PI_CAB, filas, `Todavía no hay insumos: buscá uno en SIGA. Cada variedad ${ctx.clase === 'envasado' ? 'de la familia' : 'del producto'} lo hereda y puede ajustarlo.`, 'Catálogo de insumos de ' + donde)}</div>`;
}
const TAG_INS = { heredado: '<span class="prr-tag">heredado</span>', sobrescrito: '<span class="prr-tag s">sobrescrito</span>', quitado: '<span class="prr-tag">quitado</span>', propio: '<span class="prr-tag s">propio</span>' };
function htmlFilaVariedad(ed, f, guardados) {
  const edit = f.origen === 'propio' || f.origen === 'sobrescrito', nom = f.nombre || f.plu;
  const campo = f.origen === 'propio' ? `data-f="cant" data-i="${f.i}"` : `data-f="sob" data-plu="${esc(f.plu)}"`;
  const cant = edit ? `<input class="prr-in num" ${campo} inputmode="decimal" value="${esc(f.cant)}" aria-label="Cantidad de ${esc(nom)}">`
    : `<input class="prr-in num" value="${esc(f.cant)}" readonly tabindex="-1" aria-label="Cantidad heredada de ${esc(nom)}">`;
  const rol = edit ? piSelectRol(f.rol, f.origen === 'propio' ? `data-f="rol" data-i="${f.i}"` : `data-f="sobrol" data-plu="${esc(f.plu)}"`, 'Rol de ' + nom, f.origen === 'sobrescrito' && !!f.baseRol)
    : `<span class="text-sm">${esc(piRolNombre(f.rol))}</span>`;
  const acc = (a, txt, cls = '') => `<button type="button" class="prr-lk ${cls}" data-a="${a}" data-plu="${esc(f.plu)}" data-i="${f.i ?? ''}" aria-label="${txt} ${esc(nom)}">${txt}</button>`;
  const aplicar = f.origen === 'quitado' ? '' : piBtnAplicar(ed, guardados.has(f.plu), 'insumo', f.plu, nom);
  const acciones = { heredado: acc('sobrescribir', 'Sobrescribir') + acc('quitarHer', 'Quitar', 'peligro'), sobrescrito: acc('volver', 'Volver a base'),
    propio: acc('quitar', 'Quitar', 'peligro'), quitado: acc('restaurar', 'Restaurar') }[f.origen];
  const nota = f.origen === 'sobrescrito' ? `<div class="prr-nom">base: ${esc(piTxt(f.baseCant))}${f.baseRol ? ' · ' + esc(piRolNombre(f.baseRol).toLowerCase()) : ''}</div>` : '';
  return `<tr class="${f.origen === 'quitado' ? 'prr-quitada' : f.origen === 'heredado' ? 'prr-heredado' : ''}" data-plu="${esc(f.plu)}"><td><span class="prr-nombre-t">${piNombre(f)}</span>${TAG_INS[f.origen]}</td>
    <td>${cant}${nota}</td><td>${rol}</td><td class="acc">${aplicar}${acciones}</td></tr>`;
}
function htmlInsumosVariedad(ctx, ed) {
  const d = ed.datos, baseCat = (d.base || {}).catalogo || [], guardados = new Set(((d.efectivo || {}).catalogo || []).map(x => String(x.plu)));
  const todas = piFilasVariedad(ed, baseCat), nHer = poContar(todas), ocultar = nHer > 0 && poLeer(PO_CLAVE_INSUMOS); // sólo visual
  const filas = poVisibles(todas, ocultar).map(f => htmlFilaVariedad(ed, f, guardados)).join('') + poHtmlResumen(nHer, ocultar, 4);
  const baseMin = (d.base || {}).minutosDefault, hereda = piNum(ed.minutos) == null;
  const nota = hereda ? 'Hereda los minutos de la base.' : 'Minutos propios de esta variedad.';
  const minAplicar = piBtnAplicar(ed, piNum((d.efectivo || {}).minutos) != null, 'minutos', null, 'los minutos');
  const volver = `<button type="button" class="prr-lk peligro" id="piVolverTodo"${d.delta ? '' : ' disabled'}>Volver a heredar todo</button>`;
  return `<div class="prr-caja" data-ins="${ctx.key}">
    <div class="prr-campos">${piCampoMinutos(ed, baseMin != null ? 'heredado: ' + piTxt(baseMin) : 'heredado: sin definir', nota, minAplicar)}</div>
    <div id="piAviso">${htmlAvisoIns(ed.aviso)}</div>
    <div class="prr-barra">${htmlBuscadorSiga('piBusca', 'Agregar insumo propio de la variedad (PLU o nombre de SIGA)…')}
      ${piBarraGuardar(ed, volver)}</div>
    ${poHtmlControl(nHer, ocultar)}
    ${piTabla(PI_CAB, filas, `El catálogo base está vacío: definilo en la pestaña “Insumos y MO” de la ${ctx.clase === 'envasado' ? 'familia' : 'base'} o agregá insumos propios acá.`, 'Insumos de la variedad')}</div>`;
}

// ── Eventos ─────────────────────────────────────────────────────────────────────
const piCambio = (ed, fn) => { fn(ed); ed.sucio = true; ed.aviso = null; };
function piSincronizarBotones(ed) {
  const g = $prr('piGuardar'), d = $prr('piDescartar');
  if (g) g.disabled = !ed.sucio;
  if (d) d.disabled = !ed.sucio;
  const p = $prr('piPropuesta');
  if (p) p.disabled = ed.sucio;
  document.querySelectorAll('[data-a=aplicar]').forEach(b => { if (ed.sucio) { b.disabled = true; b.title = 'Guardá los cambios antes de aplicar'; } });
  const av = $prr('piAviso');
  if (av && !ed.aviso) av.innerHTML = '';
  prrMarcarSucio();
}
function piEditarCampo(ctx, ed, el) {
  const f = el.dataset.f, i = Number(el.dataset.i), v = el.value;
  const lista = ctx.modo === 'base' ? ed.catalogo : ed.extras;
  piCambio(ed, () => {
    if (f === 'minutos') ed.minutos = v;
    else if (f === 'cant') lista[i].cant = v;
    else if (f === 'rol') lista[i].rol = v;
    else if (f === 'sob') ed.sob[el.dataset.plu] = { ...ed.sob[el.dataset.plu], cant: v };
    else if (f === 'sobrol') ed.sob[el.dataset.plu] = { ...ed.sob[el.dataset.plu], rol: v };
  });
  piSincronizarBotones(ed);
}
function piAccion(ctx, ed, b) {
  const a = b.dataset.a, plu = b.dataset.plu, i = Number(b.dataset.i);
  if (a === 'aplicar') { piAplicarClic(ctx, b.dataset.que, plu); return; }
  const base = ((ed.datos.base || {}).catalogo || []).find(x => String(x.plu) === plu);
  piCambio(ed, () => {
    if (a === 'quitar' && ctx.modo === 'base') ed.catalogo = ed.catalogo.filter((_, k) => k !== i);
    else if (a === 'quitar') ed.extras = ed.extras.filter((_, k) => k !== i);
    else if (a === 'sobrescribir') ed.sob = { ...ed.sob, [plu]: { cant: piTxt(base && base.cantidad), rol: (base && base.rol) || '' } };
    else if (a === 'volver') { const { [plu]: _x, ...resto } = ed.sob; ed.sob = resto; }
    else if (a === 'quitarHer') { const { [plu]: _x, ...resto } = ed.sob; ed.sob = resto; ed.quita = [...ed.quita, plu]; }
    else if (a === 'restaurar') ed.quita = ed.quita.filter(k => k !== plu);
  });
  piRepintar(ctx, a === 'sobrescribir' ? `[data-f=sob][data-plu="${CSS.escape(plu)}"]` : null);
}
function piAgregar(ctx, ed, { plu, nombre }) {
  plu = String(plu);
  const baseCat = (ed.datos.base || {}).catalogo || [];
  if (ctx.modo === 'base' ? ed.catalogo.some(it => it.plu === plu) : ed.extras.some(it => it.plu === plu) || baseCat.some(b => String(b.plu) === plu)) {
    avisar(ctx.modo === 'base' ? `El PLU ${plu} ya está en el catálogo.` : `El PLU ${plu} ya está en el catálogo base o entre los propios (sobrescribilo en vez de agregarlo).`);
    return;
  }
  const lista = ctx.modo === 'base' ? 'catalogo' : 'extras';
  piCambio(ed, () => { ed[lista] = [...ed[lista], { plu, nombre, cant: '', rol: '' }]; });
  piRepintar(ctx, `[data-f=cant][data-i="${ed[lista].length - 1}"]`);
}
function conectarInsumos(ctx) {
  const ed = piEd(ctx), p = $prr('prrPanel');
  if (!ed) return;
  const re = $prr('piReint');
  if (re) { re.onclick = () => { delete prr.eds[ctx.key]; piRepintar(ctx); }; return; }
  if (!ed.datos) return;
  const raiz = p.querySelector(`[data-ins="${ctx.key}"]`);
  if (ctx.modo === 'variedad') poConectar(raiz, PO_CLAVE_INSUMOS, foco => piRepintar(ctx, foco));
  raiz.addEventListener('input', e => { if (e.target.dataset.f && e.target.tagName === 'INPUT') piEditarCampo(ctx, ed, e.target); });
  raiz.addEventListener('change', e => { if (e.target.tagName === 'SELECT' && e.target.dataset.f) piEditarCampo(ctx, ed, e.target); });
  raiz.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) piAccion(ctx, ed, b); });
  conectarBuscadorSiga('piBusca', it => piAgregar(ctx, ed, it));
  $prr('piGuardar').onclick = () => piGuardar(ctx);
  $prr('piDescartar').onclick = () => { delete prr.eds[ctx.key]; piRepintar(ctx); };
  const rec = $prr('piRecargar');
  if (rec) rec.onclick = () => { delete prr.eds[ctx.key]; piRepintar(ctx); };
  const prop = $prr('piPropuesta');
  if (prop) prop.onclick = () => piPropuestaAbrir(ctx); // precios_prod_insumos_propuesta.js
  const todo = $prr('piVolverTodo');
  if (todo) todo.onclick = () => piVolverAHeredar(ctx);
  prrMarcarSucio();
}

// ── Guardado ────────────────────────────────────────────────────────────────────
function piMostrarAviso(ctx, ed, e) {
  ed.aviso = e;
  const a = $prr('piAviso');
  if (a) a.innerHTML = htmlAvisoIns(e);
  const rec = $prr('piRecargar');
  if (rec) rec.onclick = () => { delete prr.eds[ctx.key]; piRepintar(ctx); };
}
// Respuesta OK de un PUT: el estado de edición se rearma desde el server y el sello nuevo se propaga.
function piTrasGuardar(ctx, datos) {
  prr.eds[ctx.key] = ctx.modo === 'base' ? piEdBase(datos) : piEdVariedad(datos);
  if (ctx.clase === 'receta' || ctx.modo === 'variedad') piPropagarSello(datos.actualizado);
  piRepintar(ctx);
  avisoExito('Insumos guardados');
}
async function piPut(ctx, ed, body, ruta) {
  const btn = $prr('piGuardar');
  if (btn) btn.disabled = true;
  const r = await prrPedir('PUT', urlProd(ctx.productoId, '/insumos/' + ruta), body);
  if (prr.eds[ctx.key] !== ed) return; // cambió de pestaña/producto mientras guardaba
  if (r.ok) { piTrasGuardar(ctx, r.datos); return; }
  if (btn) btn.disabled = false;
  piMostrarAviso(ctx, ed, piInterpretarError(r)); // 409 sello / 409 huérfanos / 503 SIGA / sin red: nada se escribió, la edición se conserva
}
function piGuardar(ctx) {
  const ed = piEd(ctx), msg = ctx.modo === 'base' ? piErrorBase(ed) : piErrorVariedad(ed);
  if (msg) { piMostrarAviso(ctx, ed, { tipo: 'error', mensaje: msg }); return Promise.resolve(); }
  return ctx.modo === 'base' ? piPut(ctx, ed, piBodyBase(ed), 'base')
    : piPut(ctx, ed, piBodyVariedad(ed, (ed.datos.base || {}).catalogo, ctx.recetaId), 'variedad');
}
async function piVolverAHeredar(ctx) {
  const ed = piEd(ctx);
  if (!(await confirmar('¿Volver a heredar todo de la base? Se pierden los insumos propios, las sobrescrituras, las quitas y los minutos propios de esta variedad.', { textoOk: 'Volver a heredar' }))) return;
  await piPut(ctx, ed, { ...(ctx.recetaId ? { recetaId: ctx.recetaId } : {}), actualizado: ed.sello, delta: null }, 'variedad');
}

// ── Aplicar a los códigos (diálogo de precios_prod_insumos_aplicar.js) ────────────
function piAplicarClic(ctx, que, plu) {
  if (typeof piaAplicar !== 'function') return;
  piaAplicar({ productoId: ctx.productoId, recetaId: ctx.recetaId, clase: ctx.clase, que, ...(que === 'insumo' ? { plu } : {}),
    alcance: ctx.modo === 'base' ? 'producto' : 'variedad', alCerrar: piDespuesDeAplicar });
}
// Aplicar escribe códigos y sella productos: las grillas limpias y los editores de insumos limpios se vuelven a leer.
async function piDespuesDeAplicar() {
  Object.keys(prr.grids).forEach(k => { if (prr.grids[k] && !prr.grids[k].sucio) delete prr.grids[k]; });
  Object.keys(prr.eds).forEach(k => { if (k.startsWith('ins:') && prr.eds[k] && !prr.eds[k].sucio) delete prr.eds[k]; });
  await prrRecargarProducto();
  if (prr.det && prr.det.definicion) piPropagarSello(prr.det.definicion.actualizado);
}

if (typeof module === 'object' && module.exports) module.exports = { piAplicarEstado, htmlAvisoIns };
