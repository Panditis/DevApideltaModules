// ── Precios · Producción › Envasado: variante de la grilla de Códigos (materia prima, envase, tapa, extras, Min/u) ──
// Script clásico DESPUÉS de precios_prod_codigos_grilla.js, que la llama cuando prcEsEnv() (pack/bulto, Validar, estado y
// chequeo del PLU siguen siendo los de la grilla). Puras testeadas en test/precios_prod_codigos_env.test.js.
// Contrato (todo bajo /api/precios/produccion, spec 2026-11-24-envasado-simple):
//   GET/PUT productos/:id/codigos → codigos:[{ plu, sinSiga, nombre, kgPorUnidad, granelPlu, granelNombre, envase|null, tapa|null,
//     extras:[{plu,nombre,cantidad}], minutosPorUnidad|null, mayorista:'pack'|'bulto'|null }]; el PUT manda { plu, kgPorUnidad, granelPlu, envase?, tapa?, extras?, minutosPorUnidad?, mayorista? }
//   GET envasado/precarga/:plu → { propuesta:{ granelPlu, granelNombre, kgPorUnidad, envase, tapa, extras } } (sólo lee; 503 = SIGA caído)
// Fila: { plu, kg, granel:{plu,nombre}|null, envase|tapa:{plu,nombre,cantidad}|null, extras:[…], min, prop:{kg,granel,envase,tapa,extras:[plu]} }.

if (typeof module === 'object' && module.exports) Object.assign(globalThis, require('./precios_prod_codigos_grilla.js'));

const PRC_ENV_PLU = /^\d{1,12}$/;
const PRC_ENV_SLOTS = [['granel', 'Materia prima'], ['envase', 'Envase'], ['tapa', 'Tapa']]; // buscadores de un solo ítem
const PRC_ENV_ROTULO = { granel: 'Materia prima', envase: 'Envase', tapa: 'Tapa', extras: 'Extra' };
// Parte de color de cada espacio (tokens --prr-mp/envase/tapa/extra).
const PRC_ENV_PARTE = { granel: 'mp', envase: 'envase', tapa: 'tapa', extras: 'extra' };
const PRC_ENV_TXT_PEGADO = 'Pegá la columna de códigos de Excel; si querés, al lado el peso (kg) y después los PLU de materia prima, envase y tapa. Una fila por línea; lo que falte se propone desde la fórmula de SIGA.';

// ── Puras ───────────────────────────────────────────────────────────────────────
const prcEnvItem = (x, conCant) => (x && x.plu != null ? { plu: String(x.plu), nombre: x.nombre || null, ...(conCant ? { cantidad: prrTxt(x.cantidad ?? 1) } : {}) } : null);
// Código de la API → fila de la grilla.
function prcEnvFilaDeCodigo(c, nombreSiga = null, costo = null) {
  return prcNuevaFila({
    plu: c.plu, nombre: nombreSiga || c.nombre || null, kg: prrTxt(c.kgPorUnidad), costo, sinSiga: !!c.sinSiga, validado: !!c.validado, mayorista: prcMayoristaTipo(c.mayorista),
    granel: c.granelPlu ? { plu: String(c.granelPlu), nombre: c.granelNombre || null } : null,
    envase: prcEnvItem(c.envase, true), tapa: prcEnvItem(c.tapa, true), extras: (c.extras || []).map(x => prcEnvItem(x, true)), min: prrTxt(c.minutosPorUnidad),
    estado: c.sinSiga ? { t: 'sin', m: 'Sin SIGA' } : { t: 'ok', m: nombreSiga ? 'En SIGA' : '' },
  });
}
// Lo que copia "Duplicar fila" (sin código ni nombre).
const prcEnvCopia = f => ({ granel: f.granel ? { ...f.granel } : null, envase: f.envase ? { ...f.envase } : null, tapa: f.tapa ? { ...f.tapa } : null,
  extras: (f.extras || []).map(x => ({ ...x })), min: f.min || '' });

const prcEnvUsados = f => [f.granel, f.envase, f.tapa, ...(f.extras || [])].filter(Boolean).map(x => x.plu);
// Motivo por el que `plu` no puede ir en `slot` de la fila `f` ('' = puede). El granel no puede repetirse con nada de la fila;
// envase, tapa y extras tampoco entre sí.
function prcEnvErrorItem(f, slot, plu) {
  if (!PRC_ENV_PLU.test(String(plu))) return 'Código numérico de SIGA';
  if (slot === 'granel' && String(plu) === String(f.plu).trim()) return 'La materia prima no puede ser el mismo código de venta';
  const otros = { granel: [f.envase, f.tapa, ...(f.extras || [])], envase: [f.granel, f.tapa, ...(f.extras || [])], tapa: [f.granel, f.envase, ...(f.extras || [])], extras: [f.granel, f.envase, f.tapa, ...(f.extras || [])] }[slot];
  return otros.some(x => x && x.plu === String(plu)) ? `El ${PRC_ENV_ROTULO[slot].toLowerCase()} ${plu} ya está en esta fila` : '';
}
// Elegir un ítem del buscador → campos nuevos de la fila ({ error } si no se puede). No muta; el que edita limpia lo "propuesto" de esa celda.
function prcEnvConItem(f, slot, it) {
  const error = prcEnvErrorItem(f, slot, it.plu);
  if (error) return { error };
  const nuevo = { plu: String(it.plu), nombre: it.nombre || null };
  if (slot === 'extras') return { campos: { extras: [...(f.extras || []), { ...nuevo, cantidad: '1' }] } };
  return { campos: { [slot]: slot === 'granel' ? nuevo : { ...nuevo, cantidad: '1' }, prop: { ...f.prop, [slot]: false } } };
}
// Propuesta de SIGA → campos para las celdas VACÍAS de la fila (más lo marcado como "propuesto"). Nada que proponer → null.
function prcEnvAplicarPropuesta(f, p) {
  if (!p) return null;
  const campos = {}, prop = { ...(f.prop || {}) };
  let usados = prcEnvUsados(f);
  const libre = x => x && x.plu != null && !usados.includes(String(x.plu));
  const tomar = x => { usados = [...usados, String(x.plu)]; return x; };
  if (!String(f.kg).trim() && p.kgPorUnidad > 0) { campos.kg = prrTxt(p.kgPorUnidad); prop.kg = true; }
  if (!f.granel && p.granelPlu && !usados.includes(String(p.granelPlu))) { campos.granel = tomar({ plu: String(p.granelPlu), nombre: p.granelNombre || null }); prop.granel = true; }
  [['envase', p.envase], ['tapa', p.tapa]].forEach(([slot, x]) => {
    if (!f[slot] && libre(x)) { campos[slot] = { ...prcEnvItem(x, true) }; tomar(x); prop[slot] = true; }
  });
  if (!(f.extras || []).length) {
    const extras = [];
    (p.extras || []).forEach(x => { if (libre(x)) { extras.push(prcEnvItem(x, true)); tomar(x); } });
    if (extras.length) { campos.extras = extras; prop.extras = extras.map(x => x.plu); }
  }
  return Object.keys(campos).length ? { ...campos, prop } : null;
}
// Destinos a los que se puede MOVER un extra (la migración dejó envase y tapa viejos en Extras): sólo celdas vacías, en orden Envase, Tapa.
const PRC_ENV_DESTINOS = ['envase', 'tapa'];
const prcEnvDestinosExtra = (f, plu) => ((f.extras || []).some(x => x.plu === String(plu)) ? PRC_ENV_DESTINOS.filter(s => !f[s]) : []);
// Mueve el extra `plu` a la celda vacía `slot` conservando su cantidad → { campos } | { error }. No muta.
function prcEnvMoverExtra(f, plu, slot) {
  const x = (f.extras || []).find(e => e.plu === String(plu));
  if (!x) return { error: 'Ese extra ya no está en la fila' };
  if (!PRC_ENV_DESTINOS.includes(slot)) return { error: 'Destino inválido' };
  if (f[slot]) return { error: `La celda de ${PRC_ENV_ROTULO[slot].toLowerCase()} ya tiene un ítem` };
  const prop = f.prop || {};
  return { campos: { extras: f.extras.filter(e => e !== x), [slot]: { plu: x.plu, nombre: x.nombre || null, cantidad: x.cantidad ?? '1' }, prop: { ...prop, extras: (prop.extras || []).filter(pl => pl !== x.plu) } } };
}
// Filas editables → body del PUT + errores de cliente [{ i, campo, error }] (i = índice en `filas`). Las "Sin SIGA" no se mandan.
function prcEnvArmarLote(filas) {
  const errores = [], codigos = [], indices = [], vistos = new Map();
  filas.forEach((f, i) => {
    if (f.sinSiga) return;
    const err = (campo, error) => { if (!errores.some(e => e.i === i && e.campo === campo)) errores.push({ i, campo, error }); };
    const plu = f.plu.trim();
    if (!PRC_ENV_PLU.test(plu)) err('plu', plu ? 'Código numérico de SIGA' : 'Falta el código');
    else if (vistos.has(plu)) err('plu', `Repetido en la grilla (fila ${vistos.get(plu) + 1})`);
    else vistos.set(plu, i);
    const kg = prrNum(f.kg);
    if (!(kg > 0)) err('kg', 'Peso en kg mayor a 0');
    if (!f.granel) err('granel', 'Elegí la materia prima (granel)');
    else { const m = prcEnvErrorItem({ ...f, granel: null }, 'granel', f.granel.plu); if (m) err('granel', m); }
    const cant = it => { const n = prrNum(it.cantidad); return n > 0 ? n : (err(it === f.envase ? 'envase' : it === f.tapa ? 'tapa' : 'extras', `Cantidad de ${it.plu} mayor a 0`), 1); };
    const vistosFila = new Set();
    const unico = (slot, it) => { if (vistosFila.has(it.plu)) err(slot, `El código ${it.plu} está repetido en esta fila`); vistosFila.add(it.plu); };
    const envase = f.envase && (unico('envase', f.envase), { plu: f.envase.plu, cantidad: cant(f.envase) });
    const tapa = f.tapa && (unico('tapa', f.tapa), { plu: f.tapa.plu, cantidad: cant(f.tapa) });
    const extras = (f.extras || []).map(x => (unico('extras', x), { plu: x.plu, cantidad: cant(x) }));
    const min = String(f.min ?? '').trim() === '' ? null : prrNum(f.min);
    if (min != null && !(min >= 0)) err('min', 'Minutos por unidad: número desde 0');
    codigos.push({ plu, kgPorUnidad: kg, granelPlu: f.granel ? f.granel.plu : '', ...(envase ? { envase } : {}), ...(tapa ? { tapa } : {}),
      ...(extras.length ? { extras } : {}), ...(min > 0 ? { minutosPorUnidad: min } : {}), ...prcMayoristaCuerpo(f) });
    indices.push(i);
  });
  return { codigos, indices, errores };
}
// Pegado de Excel (TSV): Código y, opcional, Peso (kg; vacío = lo propone SIGA), más PLU de materia prima, envase y tapa (celda vacía = sin dato).
function prcEnvParsearPegado(texto) {
  const filas = [], rechazos = [];
  String(texto || '').split(/\r?\n/).forEach((linea, n) => {
    if (!linea.trim()) return;
    const [plu = '', kg = '', granel = '', envase = '', tapa = ''] = linea.split('\t').map(s => s.trim());
    const malo = [['granel', granel], ['envase', envase], ['tapa', tapa]].find(([, v]) => v && !PRC_ENV_PLU.test(v));
    const motivo = !PRC_ENV_PLU.test(plu) ? 'el código tiene que ser numérico' : kg && !(prrNum(kg) > 0) ? 'peso inválido (kg mayor a 0)'
      : malo ? `${PRC_ENV_ROTULO[malo[0]].toLowerCase()}: código numérico de SIGA` : '';
    if (motivo) { rechazos.push({ linea: n + 1, motivo }); return; }
    filas.push({ plu, kg, ...(granel ? { granel: { plu: granel, nombre: null } } : {}), ...(envase ? { envase: { plu: envase, nombre: null, cantidad: '1' } } : {}),
      ...(tapa ? { tapa: { plu: tapa, nombre: null, cantidad: '1' } } : {}) });
  });
  return { filas, rechazos };
}
// Mensaje del server (“granelPlu: …”, “envase.plu: …”, “extras[1].plu: …”, “kgPorUnidad: …”) → columna de la grilla.
function prcEnvCampoDeError(msg) {
  const m = String(msg || '');
  if (m.startsWith('kgPorUnidad')) return 'kg';
  if (m.startsWith('granelPlu')) return 'granel';
  if (m.startsWith('envase')) return 'envase';
  if (m.startsWith('tapa')) return 'tapa';
  if (m.startsWith('extras')) return 'extras';
  return m.startsWith('minutos') ? 'min' : 'plu';
}

// ── Render ──────────────────────────────────────────────────────────────────────
const CSS_PRC_ENV = `
.prce-chip{display:inline-flex;align-items:center;gap:var(--prr-gap);max-width:100%;min-height:var(--prr-chip-h);padding:var(--prr-chip-pad);margin:0 var(--prr-gap) var(--prr-gap) 0;border-radius:6px;background:var(--prr-blanco);border:1px solid var(--parte);border-left:4px solid var(--parte);font-size:13px;color:var(--prr-ink)}
.prce-chip b{font-weight:800}
.prce-chip.prop{background:var(--prr-pend-bg)}
.prr-in.prop{background:var(--prr-pend-bg);border-color:var(--prr-aviso)}
.prce-chip .nom{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:9rem;color:var(--prr-muted)}
.prce-chip button.x{min-width:var(--prr-btn-h);height:var(--prr-btn-h);margin:-4px -6px -4px -4px;border-radius:6px;font-size:16px;color:var(--prr-muted);line-height:1}
.prce-chip button.x:hover{background:var(--prr-falta-bg);color:var(--prr-falta)}
.prce-chip button:focus-visible{outline:2px solid var(--prr-verde);outline-offset:1px}
.prce-chip input{width:56px;flex:none;height:calc(var(--prr-in-h) - 6px);padding:0 6px;text-align:right;border:1px solid var(--prr-borde-fuerte);border-radius:4px;background:var(--prr-blanco);font-size:var(--prr-fs)}
.prce-mv{display:flex;flex-wrap:wrap;gap:var(--prr-gap);margin:-2px 0 var(--prr-gap)}
.prce-mv button{min-height:var(--prr-btn-h);padding:4px 10px;border:1px solid var(--parte);border-radius:6px;background:var(--parte-bg);color:var(--parte);font-size:12px;font-weight:600;opacity:.75}
.prce-mv button:hover,.prce-mv button:focus-visible{opacity:1}
.prce-prop{display:block;font-size:12px;color:var(--prr-pend)}
`;
function prcEnvEstilos() {
  if (document.getElementById('prcEnvEstilos')) return;
  document.head.insertAdjacentHTML('beforeend', `<style id="prcEnvEstilos">${CSS_PRC_ENV}</style>`);
}
const prcEnvIdBusca = (f, slot) => `ebs-${f.rid}-${slot}`;
function prcEnvBuscador(f, slot, n) {
  const id = prcEnvIdBusca(f, slot), inv = f.err[slot] ? ` aria-invalid="true" aria-describedby="e-${f.rid}-${slot}"` : '';
  return `<input type="search" id="${id}" data-busca="${slot}" data-rid="${f.rid}" class="prr-in" autocomplete="off" aria-expanded="false" aria-controls="${id}-lista"
      placeholder="Buscar en SIGA…" aria-label="${PRC_ENV_ROTULO[slot]}, tarjeta ${n}: buscar por código o nombre"${inv}>
    <div id="${id}-lista" role="listbox" class="bs-lista hidden fixed z-[60] bg-card border border-borde rounded-xl shadow-fluent overflow-y-auto" style="max-height:280px"></div>`;
}
function prcEnvChip(f, slot, it, n, { conCant = false, esProp = false } = {}) {
  const rot = PRC_ENV_ROTULO[slot];
  const cant = conCant ? `<input data-q="${esc(it.plu)}" data-slot="${slot}" data-rid="${f.rid}" inputmode="decimal" autocomplete="off" value="${esc(it.cantidad ?? '1')}" aria-label="Cantidad de ${esc(it.nombre || it.plu)}, tarjeta ${n}">` : '';
  return `<span class="prce-chip p-${PRC_ENV_PARTE[slot]}${esProp ? ' prop' : ''}" role="group" aria-label="${esc(`${rot} ${it.plu}${it.nombre ? ' ' + it.nombre : ''}`)}" title="${esc(`${rot} ${it.plu} · ${it.nombre || 'sin nombre hasta guardar'}`)}"><b class="tabular-nums">${esc(it.plu)}</b><span class="nom">${esc(it.nombre || '')}</span>${cant}
    <button type="button" class="x" data-a="env-quitar" data-slot="${slot}" data-plu="${esc(it.plu)}" data-rid="${f.rid}" aria-label="Quitar ${rot.toLowerCase()} ${esc(it.plu)} de la tarjeta ${n}">×</button></span>`;
}
const prcEnvRotuloEsp = slot => (slot === 'extras' ? 'Extras' : PRC_ENV_ROTULO[slot]);
// Botón "↑": copia este espacio de la tarjeta anterior (sólo si hay algo que copiar; mismo efecto que Ctrl+↑).
function prcEnvBtnCopiar(f, slot, n, ant) {
  if (!ant || prcfCopiar(f, ant, slot).error) return '';
  return `<button type="button" class="prct-up" data-a="env-copiar" data-slot="${slot}" data-rid="${f.rid}" aria-label="Copiar ${prcEnvRotuloEsp(slot).toLowerCase()} de la tarjeta anterior, tarjeta ${n}" title="Copiar de la tarjeta anterior (Ctrl+↑)">↑</button>`;
}
// Un espacio de composición (materia prima, envase, tapa o extras) con su rótulo de color, el "↑" y su error.
function prcEnvCelda(f, slot, n, ant) {
  const p = f.prop || {};
  let cuerpo;
  if (slot === 'extras') {
    const mover = x => { const d = prcEnvDestinosExtra(f, x.plu); return d.length ? `<div class="prce-mv">${d.map(s => `<button type="button" class="p-${PRC_ENV_PARTE[s]}" data-a="env-mover" data-slot="${s}" data-plu="${esc(x.plu)}" data-rid="${f.rid}" aria-label="Mover ${esc(x.plu)} a ${PRC_ENV_ROTULO[s].toLowerCase()}, tarjeta ${n}" title="Mover a ${PRC_ENV_ROTULO[s].toLowerCase()}">→ ${PRC_ENV_ROTULO[s]}</button>`).join('')}</div>` : ''; };
    const chips = (f.extras || []).map(x => `<div>${prcEnvChip(f, 'extras', x, n, { conCant: true, esProp: (p.extras || []).includes(x.plu) })}${mover(x)}</div>`).join('');
    cuerpo = `<div class="prct-chips-x">${chips}<div class="prct-busca-x">${prcEnvBuscador(f, 'extras', n)}</div></div>` + ((p.extras || []).some(pl => (f.extras || []).some(x => x.plu === pl)) ? '<span class="prce-prop">propuesto: confirmalo guardando</span>' : '');
  } else if (f[slot]) {
    cuerpo = prcEnvChip(f, slot, f[slot], n, { esProp: !!p[slot] }) + (p[slot] ? '<span class="prce-prop">propuesto: confirmalo guardando</span>' : '');
  } else cuerpo = prcEnvBuscador(f, slot, n) + (slot === 'granel' ? '<span class="prr-falta">falta</span>' : '');
  const rot = prcEnvRotuloEsp(slot);
  return `<div class="prct-sp p-${PRC_ENV_PARTE[slot]}${slot === 'extras' ? ' prct-extras' : ''}" role="group" aria-label="${rot}, tarjeta ${n}" data-ec="${slot}"><div class="prct-sp-cab"><span class="prct-rot" aria-hidden="true">${rot}</span>${prcEnvBtnCopiar(f, slot, n, ant)}</div>${cuerpo}${prcErr(f, slot)}</div>`;
}
// Líneas 2 y 3 de la tarjeta de Envasado: materia prima / envase / tapa; extras, MO, Pack y Bulto.
function prcEnvHtmlLineas(f, n, ant) {
  return `<div class="prct-l2 prct-comp">${['granel', 'envase', 'tapa'].map(s => prcEnvCelda(f, s, n, ant)).join('')}</div>
    <div class="prct-l3">${prcEnvCelda(f, 'extras', n, ant)}<div class="prct-mo">${prcRot('MO min/u')}${prcInput(f, 'min', { cls: 'num', modo: 'decimal', etiqueta: `Minutos de mano de obra por unidad, tarjeta ${n}`, ph: '0' })}${prcErr(f, 'min')}</div>${prcHtmlMayorista(f, n)}${prcHtmlPackBloque(f)}</div>`;
}

// ── Eventos ─────────────────────────────────────────────────────────────────────
// Tras elegir, el foco pasa al próximo buscador vacío de la fila (si no queda ninguno, al de extras).
const prcEnvSiguienteSlot = (f, slot) => ['granel', 'envase', 'tapa'].slice(['granel', 'envase', 'tapa'].indexOf(slot) + 1).find(s => !f[s]) || 'extras';
// Conecta los buscadores SIGA de cada celda, la cantidad de los extras y los botones de los chips. `marcar`/`repintar` son los de la grilla.
function prcEnvConectar(raiz, g, { repintar, marcar }) {
  prcEnvEstilos();
  raiz.querySelectorAll('input[data-busca]').forEach(inp => {
    const f = filaDe(g, inp.dataset.rid), slot = inp.dataset.busca;
    conectarBuscadorSiga(inp.id, it => {
      const r = prcEnvConItem(f, slot, it);
      if (r.error) { f.err = { ...f.err, [slot]: r.error }; prcPintarFilaEstado(g, f); inp.focus(); return; }
      Object.assign(f, r.campos, { editada: true, err: { ...f.err, [slot]: '' } });
      marcar();
      repintar(`#${CSS.escape(prcEnvIdBusca(f, prcEnvSiguienteSlot(f, slot)))}`);
    });
  });
  raiz.addEventListener('input', e => { // tocar el peso saca la marca de "propuesto"
    const f = filaDe(g, e.target.dataset.rid);
    if (f && e.target.dataset.c === 'kg' && f.prop && f.prop.kg) { f.prop = { ...f.prop, kg: false }; e.target.classList.remove('prop'); }
  });
  raiz.addEventListener('change', e => { // cantidad de un extra / envase / tapa
    const t = e.target, f = filaDe(g, t.dataset.rid);
    if (!t.dataset.q || !f) return;
    const sobre = it => (it.plu === t.dataset.q ? { ...it, cantidad: t.value } : it);
    if (t.dataset.slot === 'extras') f.extras = f.extras.map(sobre); else if (f[t.dataset.slot]) f[t.dataset.slot] = sobre(f[t.dataset.slot]);
    f.editada = true; f.err = { ...f.err, [t.dataset.slot]: '' };
    marcar(); prcPintarFilaEstado(g, f);
  });
  // Copiar un espacio de la tarjeta anterior (botón ↑ o Ctrl+↑): errores en el propio espacio, foco al próximo buscador vacío.
  const copiar = (f, slot) => {
    const r = prcfCopiar(f, prcfAnterior(g.filas, f), slot);
    if (r.error) { f.err = { ...f.err, [slot]: r.error }; prcPintarFilaEstado(g, f); return; }
    Object.assign(f, r.campos, { editada: true, err: { ...f.err, [slot]: '' } });
    marcar(); repintar();
  };
  raiz.addEventListener('keydown', e => { // en captura: el buscador usa ↑↓ para su lista
    if (!(e.ctrlKey && e.key === 'ArrowUp')) return;
    const sp = e.target.closest && e.target.closest('[data-ec]'), f = sp && filaDe(g, sp.closest('[data-rid]').dataset.rid);
    if (!f) return;
    e.preventDefault(); e.stopPropagation(); copiar(f, sp.dataset.ec);
  }, true);
  raiz.addEventListener('click', e => {
    const cp = e.target.closest('[data-a=env-copiar]');
    if (cp) { const f = filaDe(g, cp.dataset.rid); if (f) copiar(f, cp.dataset.slot); return; }
    const rei = e.target.closest('[data-a=env-reintentar]');
    if (rei) { const f = filaDe(g, rei.dataset.rid); if (f) { f._pre = null; prcRepintar(g.id); prcEnvPrecargar(g, f); } return; }
    const mv = e.target.closest('[data-a=env-mover]');
    if (mv) {
      const f = filaDe(g, mv.dataset.rid), slot = mv.dataset.slot, r = f ? prcEnvMoverExtra(f, mv.dataset.plu, slot) : { error: 'La fila ya no existe' };
      if (r.error) { if (f) { f.err = { ...f.err, extras: r.error }; prcPintarFilaEstado(g, f); } return; }
      Object.assign(f, r.campos, { editada: true, err: { ...f.err, extras: '', [slot]: '' } });
      marcar(); repintar(`.prct[data-rid="${f.rid}"] [data-ec="${slot}"] button`);
      return;
    }
    const b = e.target.closest('[data-a=env-quitar]');
    if (!b) return;
    const f = filaDe(g, b.dataset.rid), slot = b.dataset.slot;
    if (slot === 'extras') f.extras = f.extras.filter(x => x.plu !== b.dataset.plu); else f[slot] = null;
    f.editada = true; f.err = { ...f.err, [slot]: '' };
    marcar(); repintar(`#${CSS.escape(prcEnvIdBusca(f, slot))}`);
  });
}

// ── Autocompletado SIGA (fórmula → propuesta) ───────────────────────────────────
// Fila nueva con código válido: GET envasado/precarga/:plu y relleno de las celdas vacías, marcadas "propuesto". Si SIGA falla se avisa
// (nota de la grilla) y la fila sigue editable a mano.
// Nota de fallo con botón "Reintentar propuesta" (objeto { t, rid }; las notas comunes son strings). Una por fila.
const prcEnvNotaFallo = (plu, error, rid) => ({ t: `${plu}: no se pudo traer la fórmula de SIGA (${error || 'sin respuesta'}). Completá la fila a mano.`, rid });
const prcEnvSinNotaFallo = (notas, rid) => notas.filter(n => !(n && typeof n === 'object' && n.rid === rid));
async function prcEnvPrecargar(g, f) {
  const plu = f.plu.trim();
  if (!f.editada || f._pre === plu) return;
  f._pre = plu;
  g.notas = prcEnvSinNotaFallo(g.notas, f.rid);
  const r = await prrPedir('GET', `${API_PROD}/envasado/precarga/${encodeURIComponent(plu)}`);
  if (!g.filas.includes(f) || f.plu.trim() !== plu) return; // el usuario siguió o quitó la fila
  if (!r.ok) {
    f._pre = null; // sin marca: el próximo blur del mismo PLU o el botón "Reintentar propuesta" vuelven a intentar
    g.notas = [...prcEnvSinNotaFallo(g.notas, f.rid), prcEnvNotaFallo(plu, r.datos && r.datos.error, f.rid)];
    prcRepintar(g.id); return;
  }
  const cambios = prcEnvAplicarPropuesta(f, r.datos.propuesta);
  if (!cambios) { if (r.datos.mensaje) { g.notas.push(`${plu}: ${r.datos.mensaje}`); prcRepintar(g.id); } return; }
  Object.assign(f, cambios); g.sucio = true;
  g.notas.push(`${plu}: se propuso lo que dice la fórmula de SIGA (marcado “propuesto”). Revisalo y guardá para confirmarlo.`);
  prcRepintar(g.id);
}

if (typeof module === 'object' && module.exports) {
  module.exports = { prcEnvDestinosExtra, prcEnvMoverExtra, prcEnvFilaDeCodigo, prcEnvCopia, prcEnvErrorItem, prcEnvConItem, prcEnvAplicarPropuesta, prcEnvArmarLote, prcEnvParsearPegado, prcEnvCampoDeError, prcEnvNotaFallo, prcEnvSinNotaFallo };
}
