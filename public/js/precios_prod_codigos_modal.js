// ── Precios · Producción › Códigos: modal "Agregar código" (elegir código de SIGA → traer su fórmula → clasificar sus ítems) ──
// Script clásico, cargar DESPUÉS de precios_prod_codigos_flujo.js. Puras (sin DOM) en test/precios_prod_codigos_modal.test.js;
// UI en pcmDialogo / prcAbrirModalCodigo (usan esc, btnCls, btnPrim, campoCls, htmlBuscadorSiga, conectarBuscadorSiga, prrPedir, prcGrid…).
// Contrato existente (no hay endpoints nuevos): GET plu/:plu/chequeo?productoId=&recetaId= → { existe, nombre, duenio };
//   GET siga/formula/:plu → { plu, nombre, componentes:[{plu,nombre,cantidad,unidad:'kg'|'u'}] } ({ error } si no existe o no tiene fórmula; 503 = SIGA caído).
// Nada se guarda al agregar: la tarjeta entra a la grilla como "propuesta" y se confirma con "Guardar códigos".
// Clasificación por ítem (índice de la fórmula): Envasado = mp | envase | tapa | extra | no; Con receta = insumo | no.

if (typeof module === 'object' && module.exports) Object.assign(globalThis, require('./precios_prod_codigos_insumos.js'), require('./precios_prod_codigos_grilla.js')); // prcMayoristaTipo (la grilla carga antes en el navegador)

const PCM_CLASES = {
  envasado: [['mp', 'Materia prima'], ['envase', 'Envase'], ['tapa', 'Tapa'], ['extra', 'Extra'], ['no', 'No usar']],
  receta: [['insumo', 'Insumo'], ['no', 'No usar']],
};
const PCM_RE_TAPA = /tapa/i;
const PCM_RE_ENVASE = /(envase|frasco|pote|bote|botella|bolsa|sachet)/i;
const PCM_ROL_PARTE = { envase: 'envase', tapa: 'tapa', etiqueta: 'extra' };
const pcmEntorno = esEnv => (esEnv ? 'envasado' : 'receta');
const pcmTxt = n => (n == null ? '' : String(n).replace('.', ','));
// Mayorista: '' | 'pack' | 'bulto'. El front no conoce el umbral de Configuración (costeo.fraccionado.mayorista.pesoMinG vive en el módulo de Fraccionado):
// la sugerencia usa esta constante, desde 5 kg por unidad. Solo sugiere; nunca marca sola.
const PCM_KG_MAYORISTA_SUGERIDO = 5;
const pcmSugiereMayorista = (kg, mayorista) => !prcMayoristaTipo(mayorista) && pcmNum(kg) >= PCM_KG_MAYORISTA_SUGERIDO;
const pcmNum = v => { const t = String(v ?? '').trim().replace(',', '.'); return t === '' ? null : Number(t); };

// ── Puras ───────────────────────────────────────────────────────────────────────
// Fórmula de SIGA (respuesta de prrPedir) → { t:'ok', componentes } | { t:'vacia', msg } | { t:'error', msg }.
function pcmInterpretarFormula(r) {
  const d = (r && r.datos) || {}, status = r ? r.status : 0;
  if (status === 0 || status === 503) return { t: 'error', msg: d.error || 'No se pudo consultar SIGA, reintentá' };
  if (!r.ok || d.error) return { t: 'error', msg: d.error || `Error del servidor (${status})` };
  const componentes = (Array.isArray(d.componentes) ? d.componentes : []).filter(c => c && c.plu != null)
    .map(c => ({ plu: String(c.plu), nombre: c.nombre || null, cantidad: Number(c.cantidad) || 0, unidad: c.unidad === 'kg' ? 'kg' : 'u' }));
  return componentes.length ? { t: 'ok', componentes } : { t: 'vacia', msg: 'La fórmula de SIGA no tiene componentes' };
}
const pcmEnGrilla = (filas, plu) => (filas || []).some(f => !f.sinSiga && String(f.plu).trim() === String(plu));
// Chequeo del código elegido (respuesta de prrPedir) → { t:'ok', nombre } | { t:'enGrilla'|'error', msg, nombre? } | { t:'reintentar', msg }.
function pcmEvaluarChequeo(r, plu, filas) {
  if (pcmEnGrilla(filas, plu)) return { t: 'enGrilla', msg: `El código ${plu} ya está en esta grilla: no se agrega de nuevo` };
  const d = (r && r.datos) || {}, status = r ? r.status : 0;
  if (status === 0 || status === 503 || status >= 500) return { t: 'reintentar', msg: 'No se pudo verificar en SIGA, reintentá' };
  if (!r.ok) return { t: 'error', msg: d.error || 'No se pudo verificar el código' };
  if (!d.existe) return { t: 'error', msg: `El código ${plu} no existe en SIGA` };
  if (d.duenio) return { t: 'error', msg: `El código ${plu} ya es de “${d.duenio.producto}”`, nombre: d.nombre || null };
  return { t: 'ok', nombre: d.nombre || null };
}

// Clasificación sugerida (array alineado con `componentes`). Envasado: la 'kg' de mayor cantidad es la materia prima; las otras 'kg' y lo no
// reconocido salen como se indica en el pedido. Con receta: 'u' → insumo, 'kg' → no usar.
function pcmSugerir(entorno, componentes) {
  const comps = componentes || [];
  if (entorno !== 'envasado') return comps.map(c => (c.unidad === 'u' ? 'insumo' : 'no'));
  let mpI = -1;
  comps.forEach((c, i) => { if (c.unidad === 'kg' && (mpI < 0 || c.cantidad > comps[mpI].cantidad)) mpI = i; });
  let envase = false, tapa = false;
  return comps.map((c, i) => {
    if (c.unidad === 'kg') return i === mpI ? 'mp' : 'no';
    const nom = c.nombre || '';
    if (PCM_RE_TAPA.test(nom)) { if (tapa) return 'extra'; tapa = true; return 'tapa'; }
    if (PCM_RE_ENVASE.test(nom)) { if (envase) return 'extra'; envase = true; return 'envase'; }
    return 'extra';
  });
}
// Peso por unidad propuesto (texto, '' si no hay): Envasado = cantidad de la materia prima elegida; Con receta = suma de los 'kg' de la fórmula.
function pcmKgSugerido(entorno, componentes, clases) {
  const comps = componentes || [];
  if (entorno === 'envasado') {
    const i = (clases || []).indexOf('mp');
    return i >= 0 && comps[i] && comps[i].cantidad > 0 ? pcmTxt(comps[i].cantidad) : '';
  }
  const s = comps.filter(c => c.unidad === 'kg').reduce((a, c) => a + c.cantidad, 0);
  return s > 0 ? pcmTxt(Math.round(s * 1e6) / 1e6) : '';
}
// Atajos: "todos los 'u'" pasa a insumo/extra solo los que están en "No usar" (no pisa envase ni tapa); "Ninguno" deja todo en "No usar".
function pcmMarcarU(entorno, componentes, clases) {
  const destino = entorno === 'envasado' ? 'extra' : 'insumo';
  return (componentes || []).map((c, i) => (c.unidad === 'u' && clases[i] === 'no' ? destino : clases[i]));
}
const pcmNinguno = clases => (clases || []).map(() => 'no');

// Validación del modal → { ok, errores:[texto] }. kg = texto del campo "Peso por unidad (kg)".
function pcmValidar(entorno, componentes, clases, kg, pluVenta) {
  const comps = componentes || [], errores = [], cuenta = k => (clases || []).filter(c => c === k).length;
  if (!(pcmNum(kg) > 0)) errores.push('Indicá el peso por unidad (kg), mayor a 0');
  if (entorno === 'envasado') {
    const n = cuenta('mp');
    if (n === 0) errores.push('Elegí la materia prima (exactamente una)');
    else if (n > 1) errores.push('Hay más de una materia prima: dejá solo una');
    if (cuenta('envase') > 1) errores.push('Como máximo un envase');
    if (cuenta('tapa') > 1) errores.push('Como máximo una tapa');
  }
  const vistos = new Set(), rep = new Set();
  comps.forEach((c, i) => { if (clases[i] === 'no') return; if (vistos.has(c.plu)) rep.add(c.plu); vistos.add(c.plu); });
  rep.forEach(p => errores.push(`El código ${p} está repetido en la fórmula: dejá uno solo en uso`));
  const propio = comps.find((c, i) => clases[i] !== 'no' && c.plu === String(pluVenta));
  if (propio) errores.push(`El ${propio.plu} es el mismo código que se está agregando: no puede ser parte de su fórmula`);
  return { ok: !errores.length, errores };
}
// Color de la parte de un ítem (tokens --prr-mp/envase/tapa/extra); "Insumo" toma el rol del catálogo y si no tiene, Extra. '' = sin color.
function pcmParte(clase, plu, catalogo) {
  if (clase === 'mp') return 'mp';
  if (clase === 'envase' || clase === 'tapa') return clase;
  if (clase === 'extra') return 'extra';
  if (clase !== 'insumo') return '';
  const cat = (catalogo || []).find(i => String(i.plu) === String(plu));
  return (cat && PCM_ROL_PARTE[cat.rol]) || 'extra';
}
const pcmTextoNuevos = (plu, sumar) => `${plu}: se agregarán al catálogo de la variedad al guardar: ${(sumar || []).map(i => `${i.nombre ? `${i.nombre} (${i.plu})` : i.plu} ×${pcmTxt(i.cantidad)}`).join(', ')}.`;

// Elecciones → { campos (para prcNuevaFila), sumar (insumos que faltan en el catálogo), notas }. Todo queda marcado como "propuesto".
// catalogo/pend = columnas conocidas de la grilla (g.catalogo, g.pend). No muta nada.
function pcmArmar(entorno, codigo, componentes, clases, kg, catalogo = [], pend = [], mayorista = '') {
  const comps = componentes || [], de = k => comps.filter((_, i) => clases[i] === k);
  const kgTxt = String(kg ?? '').trim(), may = prcMayoristaTipo(mayorista) ? { mayorista: prcMayoristaTipo(mayorista) } : {};
  if (entorno === 'envasado') {
    const item = c => ({ plu: c.plu, nombre: c.nombre || null, cantidad: pcmTxt(c.cantidad) });
    const mp = de('mp')[0], envase = de('envase')[0], tapa = de('tapa')[0], extras = de('extra');
    return { sumar: [], notas: [`${codigo.plu}: se cargó desde la fórmula de SIGA (marcado “propuesto”). Revisalo y guardá para confirmarlo.`], campos: {
      ...may, kg: kgTxt, granel: mp ? { plu: mp.plu, nombre: mp.nombre || null } : null, envase: envase ? item(envase) : null, tapa: tapa ? item(tapa) : null, extras: extras.map(item),
      prop: { kg: true, granel: !!mp, ...(envase ? { envase: true } : {}), ...(tapa ? { tapa: true } : {}), extras: extras.map(c => c.plu) } } };
  }
  const prop = prciPropuesta(de('insumo').map(c => ({ ...c, unidad: 'u' })), prciColumnas(catalogo, pend, []), []);
  const notas = [...prciTextoAvisos({ sumar: [], avisos: prop.avisos }, codigo.plu)];
  if (prop.sumar.length) notas.unshift(pcmTextoNuevos(codigo.plu, prop.sumar));
  return { sumar: prop.sumar, notas, campos: { ...may, kg: kgTxt, ins: prop.tildar, prop: { kg: true } } };
}
// Códigos sin fórmula: tarjeta con ese PLU y nada más (como el "+ Código" de antes).
const pcmArmarSinFormula = codigo => ({ sumar: [], notas: [`${codigo.plu}: se agregó sin fórmula de SIGA. Completá la tarjeta a mano.`], campos: {} });

// ── Estilos ─────────────────────────────────────────────────────────────────────
const CSS_PCM = `
.pcm{font-size:14px;color:var(--prr-ink)}
.pcm table{width:100%;border-collapse:collapse;font-size:13px}
.pcm th{text-align:left;font-size:12px;font-weight:600;color:var(--prr-muted);padding:4px 8px}
.pcm td{padding:5px 8px;border-top:1px solid var(--prr-borde);vertical-align:middle}
.pcm tbody tr{box-shadow:inset 4px 0 0 var(--parte,var(--prr-borde))}
.pcm tr.p-mp{--parte:var(--prr-mp);--parte-bg:var(--prr-mp-bg)}
.pcm tr.p-envase{--parte:var(--prr-envase);--parte-bg:var(--prr-envase-bg)}
.pcm tr.p-tapa{--parte:var(--prr-tapa);--parte-bg:var(--prr-tapa-bg)}
.pcm tr.p-extra{--parte:var(--prr-extra);--parte-bg:var(--prr-extra-bg)}
.pcm tr.no td{color:var(--prr-muted)}
.pcm select{min-height:var(--prr-in-h);padding:0 8px;border:1px solid var(--parte,var(--prr-borde-fuerte));border-radius:6px;background:var(--parte-bg,var(--prr-blanco));color:var(--parte,var(--prr-ink));font-weight:600}
.pcm select:focus-visible,.pcm input:focus-visible{outline:2px solid var(--prr-verde);outline-offset:1px}
.pcm .pcm-pasos{display:flex;gap:16px;flex-wrap:wrap;margin:0 0 12px;padding:0;list-style:none;font-size:12px;color:var(--prr-muted)}
.pcm .pcm-pasos [aria-current=step]{color:var(--prr-verde);font-weight:700}
.pcm .pcm-msg{padding:10px 12px;border-radius:8px;font-size:13px;margin-top:10px}
.pcm .pcm-msg.err{background:var(--prr-falta-bg);color:var(--prr-falta)}
.pcm .pcm-msg.aviso{background:var(--prr-pend-bg);color:var(--prr-pend)}
.pcm .pcm-msg.ok{background:var(--prr-ok-bg);color:var(--prr-ok)}
.pcm .pcm-msg button{margin-left:8px}
.pcm .pcm-val{margin:8px 0 0;padding-left:18px;list-style:disc;font-size:13px;color:var(--prr-falta)}
.pcm .pcm-may{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;margin-top:12px}
.pcm .pcm-may label.sw{display:inline-flex;align-items:center;gap:6px;font-weight:600;cursor:pointer}
.pcm .pcm-may input[type=checkbox]{width:18px;height:18px;accent-color:var(--prr-ok)}
.pcm .pcm-may select{min-height:var(--prr-in-h)}
.pcm .pcm-sug{flex-basis:100%;display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:8px 12px;border-radius:8px;background:var(--prr-pend-bg);color:var(--prr-pend);font-size:13px}
.pcm .pcm-sug:empty{display:none}
.pcm .pcm-tabla{max-height:40vh;overflow:auto;border:1px solid var(--prr-borde);border-radius:8px}
`;
function pcmEstilos() {
  if (document.getElementById('pcmEstilos')) return;
  document.head.insertAdjacentHTML('beforeend', `<style id="pcmEstilos">${CSS_PCM}</style>`);
}

// ── UI ──────────────────────────────────────────────────────────────────────────
const pcmHtmlMsg = (cls, texto, acciones = '') => `<div class="pcm-msg ${cls}" role="${cls === 'err' ? 'alert' : 'status'}">${esc(texto)}${acciones}</div>`;
const pcmBtn = (acc, txt) => `<button type="button" class="${btnCls}" data-acc="${acc}">${esc(txt)}</button>`;

function pcmHtmlTabla(o, est) {
  const opciones = PCM_CLASES[o.entorno];
  const filas = est.componentes.map((c, i) => {
    const cl = est.clases[i], parte = pcmParte(cl, c.plu, o.catalogo);
    return `<tr data-i="${i}" class="${parte ? 'p-' + parte : ''}${cl === 'no' ? ' no' : ''}"><td class="tabular-nums"><b>${esc(c.plu)}</b></td><td>${esc(c.nombre || '')}</td>
      <td class="tabular-nums whitespace-nowrap">${esc(pcmTxt(c.cantidad))} ${c.unidad}</td>
      <td><select data-i="${i}" aria-label="${esc(`Clasificación de ${c.nombre || c.plu}`)}">${opciones.map(([k, t]) => `<option value="${k}"${k === cl ? ' selected' : ''}>${t}</option>`).join('')}</select></td></tr>`;
  }).join('');
  return `<div class="pcm-tabla"><table><thead><tr><th scope="col">PLU</th><th scope="col">Nombre</th><th scope="col">Cantidad</th><th scope="col">Clasificación</th></tr></thead><tbody>${filas}</tbody></table></div>`;
}
function pcmHtmlFormula(o, est) {
  const env = o.entorno === 'envasado';
  const ayuda = env ? 'Una materia prima, como máximo un envase y una tapa; lo demás son extras o “No usar”.'
    : 'Los ítems en kg son ingredientes de la receta: se cargan en la pestaña Receta, por eso salen como “No usar”. Marcá como insumos los que son unidades (envase, tapa, etiqueta…).';
  const atajos = `<div class="flex gap-2 flex-wrap my-2">${pcmBtn('marcar-u', env ? 'Marcar todos los ‘u’ como extras' : 'Marcar todos los ‘u’ como insumos')}${pcmBtn('ninguno', 'Ninguno')}</div>`;
  return `<p class="text-sm mb-1" style="color:var(--prr-muted)">${esc(ayuda)}</p>${atajos}${pcmHtmlTabla(o, est)}
    <div class="mt-3"><label for="pcmKg" class="block text-sm font-semibold mb-1">Peso por unidad (kg)</label>
      <input id="pcmKg" class="${campoCls} w-32 tabular-nums" inputmode="decimal" autocomplete="off" value="${esc(est.kg)}"> <span class="text-xs" style="color:var(--prr-muted)">${env ? 'Se propone con la cantidad de la materia prima.' : 'Obligatorio.'}</span></div>${pcmHtmlMayorista(est)}`;
}
// Interruptor Mayorista + tipo; la sugerencia (#pcmSug) se repinta sola al tipear el peso (pcmHtmlSugerencia).
function pcmHtmlMayorista(est) {
  const t = prcMayoristaTipo(est.mayorista), op = v => `<option value="${v}"${t === v ? ' selected' : ''}>${v === 'pack' ? 'Pack' : 'Bulto'}</option>`;
  return `<div class="pcm-may"><label class="sw"><input type="checkbox" role="switch" id="pcmMayOn"${t ? ' checked' : ''}>Mayorista</label>`
    + (t ? `<label for="pcmMayTipo" class="sr-only">Tipo de mayorista</label><select id="pcmMayTipo" class="${campoCls}">${op('pack')}${op('bulto')}</select>` : '')
    + `<span class="text-xs" style="color:var(--prr-muted)">Se vende como presentación mayorista (Pack o Bulto), sin usar Pack/Bulto vinculados.</span><div class="pcm-sug" id="pcmSug" role="status">${pcmHtmlSugerencia(est)}</div></div>`;
}
const pcmHtmlSugerencia = est => (pcmSugiereMayorista(est.kg, est.mayorista)
  ? `Parece una bolsa mayorista (≥ ${PCM_KG_MAYORISTA_SUGERIDO} kg): ¿marcarla como mayorista? ${pcmBtn('sug-mayorista', 'Marcar')}` : '');
// Cuerpo según el estado: aviso del chequeo, fórmula (cargando/error/vacía/tabla).
function pcmHtmlCuerpo(o, est) {
  if (!est.plu) return '<p class="text-sm" style="color:var(--prr-muted)">Buscá el código de SIGA por PLU o por nombre.</p>';
  const cab = `<p class="mt-3 text-sm"><b class="tabular-nums">${esc(est.plu)}</b>${est.nombre ? ` · ${esc(est.nombre)}` : ''}</p>`;
  const c = est.chequeo;
  if (!c) return `${cab}<p class="p-4 text-center" role="status"><span class="spin"></span> Verificando en SIGA…</p>`;
  if (c.t === 'reintentar') return cab + pcmHtmlMsg('err', c.msg, pcmBtn('reint-chequeo', 'Reintentar'));
  if (c.t !== 'ok') return cab + pcmHtmlMsg(c.t === 'enGrilla' ? 'aviso' : 'err', c.msg);
  const f = est.formula;
  if (!f || f.t === 'cargando') return `${cab}<p class="p-4 text-center" role="status"><span class="spin"></span> Trayendo la fórmula…</p>`;
  if (f.t !== 'ok') return cab + pcmHtmlMsg('aviso', `${f.msg}. Podés reintentar o agregar el código igual, sin fórmula.`, pcmBtn('reint-formula', 'Reintentar') + pcmBtn('sin-formula', 'Agregar sin fórmula'));
  return cab + pcmHtmlFormula(o, est);
}
const pcmPuedeAgregar = (o, est) => !!(est.chequeo && est.chequeo.t === 'ok' && est.formula && est.formula.t === 'ok' && pcmValidar(o.entorno, est.componentes, est.clases, est.kg, est.plu).ok);
function pcmHtmlPasos(est) {
  const paso = !est.plu || !(est.chequeo && est.chequeo.t === 'ok') ? 1 : est.formula && est.formula.t === 'ok' ? 3 : 2;
  return ['Elegir código', 'Fórmula', 'Agregar'].map((t, i) => `<li${i + 1 === paso ? ' aria-current="step"' : ''}>${i + 1}. ${t}</li>`).join('');
}

// Abre el modal → Promise<null | { plu, nombre, campos, sumar, notas }>. o = { entorno, filas, catalogo, pend, productoId, qs }.
function pcmDialogo(o) {
  pcmEstilos();
  return new Promise(resolve => {
    document.body.insertAdjacentHTML('beforeend', `<dialog class="pcm rounded-xl border border-borde shadow-fluent p-0 w-[min(94vw,820px)] bg-card text-ink backdrop:bg-ink/40" aria-labelledby="pcmTit">
      <div class="p-5"><h3 id="pcmTit" class="font-disp text-lg font-bold mb-2">Agregar código</h3>
      <ol class="pcm-pasos" id="pcmPasos" aria-label="Pasos"></ol>
      <div>${htmlBuscadorSiga('pcmBusca', 'Buscar en SIGA por código o nombre…')}</div>
      <div id="pcmCuerpo"></div><ul class="pcm-val" id="pcmVal" role="status"></ul>
      <div class="flex justify-end gap-2 mt-5"><button type="button" class="${btnCls}" data-acc="cancelar">Cancelar</button>
        <button type="button" class="${btnPrim}" data-acc="agregar" id="pcmAgregar" disabled>Agregar a la grilla</button></div></div></dialog>`);
    const d = document.body.lastElementChild;
    d.style.cssText = `${prrVarsCss()};${prrDensidadVars('comoda')}`;
    const est = { plu: '', nombre: null, chequeo: null, formula: null, componentes: [], clases: [], kg: '', kgTocado: false, mayorista: '' };
    let seq = 0, resultado = null;
    const $ = s => d.querySelector(s);

    const pintarVal = () => {
      const ok = est.formula && est.formula.t === 'ok' && est.chequeo && est.chequeo.t === 'ok';
      const errs = ok ? pcmValidar(o.entorno, est.componentes, est.clases, est.kg, est.plu).errores : [];
      $('#pcmVal').innerHTML = errs.map(e => `<li>${esc(e)}</li>`).join('');
      $('#pcmAgregar').disabled = !pcmPuedeAgregar(o, est);
      $('#pcmPasos').innerHTML = pcmHtmlPasos(est);
      const sug = $('#pcmSug');
      if (sug) sug.innerHTML = pcmHtmlSugerencia(est);
    };
    const pintar = foco => {
      $('#pcmCuerpo').innerHTML = pcmHtmlCuerpo(o, est);
      pintarVal();
      const e = foco && $(foco);
      if (e) e.focus();
    };
    const sugerirKg = () => { if (!est.kgTocado) { est.kg = pcmKgSugerido(o.entorno, est.componentes, est.clases); const k = $('#pcmKg'); if (k) k.value = est.kg; } };

    async function pedirFormula(mi) {
      est.formula = { t: 'cargando' }; pintar();
      const r = await prrPedir('GET', `${API_PROD}/siga/formula/${encodeURIComponent(est.plu)}`);
      if (mi !== seq) return;
      const f = pcmInterpretarFormula(r);
      est.formula = f;
      if (f.t === 'ok') {
        est.componentes = f.componentes; est.clases = pcmSugerir(o.entorno, f.componentes); est.kgTocado = false; est.kg = '';
        est.kg = pcmKgSugerido(o.entorno, f.componentes, est.clases);
      }
      pintar(f.t === 'ok' ? 'select' : '[data-acc=reint-formula]');
    }
    async function verificar(plu, nombre) {
      const mi = ++seq;
      Object.assign(est, { plu, nombre, chequeo: null, formula: null, componentes: [], clases: [], kg: '', kgTocado: false, mayorista: '' });
      if (pcmEnGrilla(o.filas, plu)) { est.chequeo = pcmEvaluarChequeo(null, plu, o.filas); pintar(); return; }
      pintar();
      const r = await prrPedir('GET', `${API_PROD}/plu/${encodeURIComponent(plu)}/chequeo?productoId=${encodeURIComponent(o.productoId)}${o.qs}`);
      if (mi !== seq) return;
      est.chequeo = pcmEvaluarChequeo(r, plu, o.filas);
      if (est.chequeo.nombre) est.nombre = est.chequeo.nombre;
      if (est.chequeo.t !== 'ok') { pintar(est.chequeo.t === 'reintentar' ? '[data-acc=reint-chequeo]' : '#pcmBusca'); return; }
      await pedirFormula(mi);
    }
    const cerrarCon = r => { resultado = r; d.close(); };
    const agregar = () => {
      if (!pcmPuedeAgregar(o, est)) return;
      cerrarCon({ plu: est.plu, nombre: est.nombre, ...pcmArmar(o.entorno, est, est.componentes, est.clases, est.kg, o.catalogo, o.pend, est.mayorista) });
    };

    pintar();
    conectarBuscadorSiga('pcmBusca', it => verificar(String(it.plu), it.nombre || null));
    d.addEventListener('click', e => {
      const b = e.target.closest('[data-acc]');
      if (!b) return;
      const a = b.dataset.acc;
      if (a === 'cancelar') cerrarCon(null);
      else if (a === 'agregar') agregar();
      else if (a === 'reint-chequeo') verificar(est.plu, est.nombre);
      else if (a === 'reint-formula') pedirFormula(seq);
      else if (a === 'sin-formula') cerrarCon({ plu: est.plu, nombre: est.nombre, ...pcmArmarSinFormula(est) });
      else if (a === 'sug-mayorista') { est.mayorista = 'bulto'; pintar('#pcmMayOn'); }
      else if (a === 'marcar-u' || a === 'ninguno') {
        est.clases = a === 'ninguno' ? pcmNinguno(est.clases) : pcmMarcarU(o.entorno, est.componentes, est.clases);
        if (!est.kgTocado) est.kg = pcmKgSugerido(o.entorno, est.componentes, est.clases);
        pintar(`[data-acc=${a}]`);
      }
    });
    d.addEventListener('change', e => {
      if (e.target.id === 'pcmMayOn') { est.mayorista = e.target.checked ? 'bulto' : ''; pintar('#pcmMayOn'); return; }
      if (e.target.id === 'pcmMayTipo') { est.mayorista = prcMayoristaTipo(e.target.value) || 'bulto'; return; }
      const s = e.target.closest('select[data-i]');
      if (!s) return;
      const i = Number(s.dataset.i);
      est.clases = est.clases.map((c, k) => (k === i ? s.value : c));
      const tr = s.closest('tr'), parte = pcmParte(s.value, est.componentes[i].plu, o.catalogo);
      tr.className = `${parte ? 'p-' + parte : ''}${s.value === 'no' ? ' no' : ''}`;
      sugerirKg(); pintarVal();
    });
    d.addEventListener('input', e => {
      if (e.target.id !== 'pcmKg') return;
      est.kg = e.target.value; est.kgTocado = true; pintarVal();
    });
    d.addEventListener('keydown', e => {
      if (e.key === 'Escape') e.stopPropagation();
      else if (e.key === 'Enter' && e.target.id === 'pcmKg') { e.preventDefault(); agregar(); }
    });
    d.addEventListener('close', () => { d.remove(); resolve(resultado); }, { once: true });
    d.showModal();
    $('#pcmBusca').focus();
  });
}

// "+ Código" / "Agregar código": modal → tarjeta nueva en la grilla de la variedad `id`, enfocada y visible.
async function prcAbrirModalCodigo(id) {
  const g = prcGrid(id);
  if (!g || !g.filas) return;
  const r = await pcmDialogo({ entorno: pcmEntorno(prcEsEnv()), filas: g.filas, catalogo: g.catalogo, pend: g.pend, productoId: prr.id, qs: prcQsReceta(id, '&') });
  const h = prcGrid(id);
  if (!r || h !== g) return; // cancelado, o la grilla se recargó mientras el modal estaba abierto
  const f = prcNuevaFila({ plu: r.plu, nombre: r.nombre, editada: true, estado: { t: 'ok', m: 'En SIGA' }, _auto: r.plu, _pre: r.plu, ...r.campos });
  g.filas.push(f);
  g.pend = [...g.pend, ...r.sumar.filter(s => !g.pend.some(p => p.plu === s.plu))];
  g.notas.push(...r.notas);
  g.sucio = true;
  prcRepintar(id, `.prct[data-rid="${f.rid}"] [data-c=plu]`);
  const t = document.querySelector(`#prcFilas .prct[data-rid="${f.rid}"]`);
  if (t) t.scrollIntoView({ block: 'center' });
}

if (typeof module === 'object' && module.exports) {
  module.exports = { PCM_CLASES, PCM_KG_MAYORISTA_SUGERIDO, pcmSugiereMayorista, pcmEntorno, pcmInterpretarFormula, pcmEnGrilla, pcmEvaluarChequeo, pcmSugerir, pcmKgSugerido, pcmMarcarU, pcmNinguno, pcmValidar, pcmParte, pcmTextoNuevos, pcmArmar, pcmArmarSinFormula };
}
