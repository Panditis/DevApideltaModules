// ── Precios · Producción › Envasado: variante de la grilla de Códigos (materia prima, envase, tapa, extras, Min/u) ──
// Script clásico DESPUÉS de precios_prod_codigos_grilla.js, que la llama cuando prcEsEnv() (pack/bulto, Validar, estado y
// chequeo del PLU siguen siendo los de la grilla). Puras testeadas en test/precios_prod_codigos_env.test.js.
// Contrato (todo bajo /api/precios/produccion, spec 2026-11-24-envasado-simple):
//   GET/PUT productos/:id/codigos → codigos:[{ plu, sinSiga, nombre, kgPorUnidad, granelPlu, granelNombre, envase|null, tapa|null,
//     extras:[{plu,nombre,cantidad}], minutosPorUnidad|null }]; el PUT manda { plu, kgPorUnidad, granelPlu, envase?, tapa?, extras?, minutosPorUnidad? }
//   GET envasado/precarga/:plu → { propuesta:{ granelPlu, granelNombre, kgPorUnidad, envase, tapa, extras } } (sólo lee; 503 = SIGA caído)
// Fila: { plu, kg, granel:{plu,nombre}|null, envase|tapa:{plu,nombre,cantidad}|null, extras:[…], min, prop:{kg,granel,envase,tapa,extras:[plu]} }.

if (typeof module === 'object' && module.exports) Object.assign(globalThis, require('./precios_prod_codigos_grilla.js'));

const PRC_ENV_PLU = /^\d{1,12}$/;
const PRC_ENV_SLOTS = [['granel', 'Materia prima'], ['envase', 'Envase'], ['tapa', 'Tapa']]; // buscadores de un solo ítem
const PRC_ENV_ROTULO = { granel: 'Materia prima', envase: 'Envase', tapa: 'Tapa', extras: 'Extra' };
const PRC_ENV_NCOL_IZQ = 8; // Código … Min/u (las celdas que ocupa una fila "Sin SIGA" antes de Costo/u)
const PRC_ENV_NCOL = 13;
const PRC_ENV_TXT_PEGADO = 'Pegá columnas de Excel: Código y Peso (kg); si querés, después PLU de materia prima, envase y tapa. Una fila por línea.';

// ── Puras ───────────────────────────────────────────────────────────────────────
const prcEnvItem = (x, conCant) => (x && x.plu != null ? { plu: String(x.plu), nombre: x.nombre || null, ...(conCant ? { cantidad: prrTxt(x.cantidad ?? 1) } : {}) } : null);
// Código de la API → fila de la grilla.
function prcEnvFilaDeCodigo(c, nombreSiga = null, costo = null) {
  return prcNuevaFila({
    plu: c.plu, nombre: nombreSiga || c.nombre || null, kg: prrTxt(c.kgPorUnidad), costo, sinSiga: !!c.sinSiga, validado: !!c.validado,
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
      ...(extras.length ? { extras } : {}), ...(min > 0 ? { minutosPorUnidad: min } : {}) });
    indices.push(i);
  });
  return { codigos, indices, errores };
}
// Pegado de Excel (TSV): Código, Peso (kg) y, opcional, PLU de materia prima, envase y tapa (celda vacía = sin dato).
function prcEnvParsearPegado(texto) {
  const filas = [], rechazos = [];
  String(texto || '').split(/\r?\n/).forEach((linea, n) => {
    if (!linea.trim()) return;
    const [plu = '', kg = '', granel = '', envase = '', tapa = ''] = linea.split('\t').map(s => s.trim());
    const malo = [['granel', granel], ['envase', envase], ['tapa', tapa]].find(([, v]) => v && !PRC_ENV_PLU.test(v));
    const motivo = !PRC_ENV_PLU.test(plu) ? 'el código tiene que ser numérico' : !(prrNum(kg) > 0) ? 'peso inválido (kg mayor a 0)'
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
.prce-chip{display:inline-flex;align-items:center;gap:4px;max-width:100%;padding:1px 2px 1px 8px;margin:0 4px 4px 0;border-radius:999px;background:#f5f8f1;border:1px solid rgba(26,28,24,.16);font-size:12px}
.prce-chip.prop,.prr-in.prop{background:#fff8d6;border-color:#c9a400}
.prce-chip .nom{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:9rem}
.prce-chip button{width:22px;height:22px;border-radius:999px;color:#5c5f52;line-height:1}
.prce-chip button:hover{background:rgba(164,38,44,.12);color:#a4262c}
.prce-chip button:focus-visible{outline:2px solid #405936;outline-offset:1px}
.prce-chip input{width:3.4rem;height:22px;text-align:right;border:1px solid rgba(26,28,24,.2);border-radius:4px;background:#fff;font-size:12px}
.prce-prop{display:block;font-size:11px;color:#7a6200}
.prce-celda{min-width:10rem}
`;
function prcEnvEstilos() {
  if (document.getElementById('prcEnvEstilos')) return;
  document.head.insertAdjacentHTML('beforeend', `<style id="prcEnvEstilos">${CSS_PRC_ENV}</style>`);
}
const prcEnvIdBusca = (f, slot) => `ebs-${f.rid}-${slot}`;
function prcEnvBuscador(f, slot, n) {
  const id = prcEnvIdBusca(f, slot), inv = f.err[slot] ? ` aria-invalid="true" aria-describedby="e-${f.rid}-${slot}"` : '';
  return `<input type="search" id="${id}" data-busca="${slot}" data-rid="${f.rid}" class="prr-in" autocomplete="off" aria-expanded="false" aria-controls="${id}-lista"
      placeholder="Buscar en SIGA…" aria-label="${PRC_ENV_ROTULO[slot]}, fila ${n}: buscar por código o nombre"${inv}>
    <div id="${id}-lista" role="listbox" class="bs-lista hidden fixed z-[60] bg-card border border-borde rounded-xl shadow-fluent overflow-y-auto" style="max-height:280px"></div>`;
}
function prcEnvChip(f, slot, it, n, { conCant = false, esProp = false } = {}) {
  const rot = PRC_ENV_ROTULO[slot];
  const cant = conCant ? `<input data-q="${esc(it.plu)}" data-slot="${slot}" data-rid="${f.rid}" inputmode="decimal" autocomplete="off" value="${esc(it.cantidad ?? '1')}" aria-label="Cantidad de ${esc(it.nombre || it.plu)}, fila ${n}">` : '';
  return `<span class="prce-chip${esProp ? ' prop' : ''}" title="${esc(`${it.plu} · ${it.nombre || 'sin nombre hasta guardar'}`)}"><b class="tabular-nums">${esc(it.plu)}</b><span class="nom">${esc(it.nombre || '')}</span>${cant}
    <button type="button" data-a="env-quitar" data-slot="${slot}" data-plu="${esc(it.plu)}" data-rid="${f.rid}" aria-label="Quitar ${rot.toLowerCase()} ${esc(it.plu)} de la fila ${n}">×</button></span>`;
}
function prcEnvCelda(f, slot, n) {
  const p = f.prop || {};
  let cuerpo;
  if (slot === 'extras') {
    const chips = (f.extras || []).map(x => prcEnvChip(f, 'extras', x, n, { conCant: true, esProp: (p.extras || []).includes(x.plu) })).join('');
    cuerpo = chips + prcEnvBuscador(f, 'extras', n) + ((p.extras || []).some(pl => (f.extras || []).some(x => x.plu === pl)) ? '<span class="prce-prop">propuesto: confirmalo guardando</span>' : '');
  } else if (f[slot]) {
    cuerpo = prcEnvChip(f, slot, f[slot], n, { esProp: !!p[slot] }) + (p[slot] ? '<span class="prce-prop">propuesto: confirmalo guardando</span>' : '');
  } else cuerpo = prcEnvBuscador(f, slot, n);
  return `<td class="prce-celda" data-ec="${slot}">${cuerpo}${prcErr(f, slot)}</td>`;
}
function prcEnvHtmlFila(f, n) {
  const lab = c => `${c}, fila ${n}`, p = f.prop || {};
  const pk = tipo => prcpHtmlCelda(f.plu, prr.id, prcpFilas(prr.det, f.plu), tipo);
  const c = prcCosto(f), est = prcEstadoValidacion(f);
  const quitar = `<button type="button" class="prr-lk peligro" data-a="quitar" data-rid="${f.rid}" aria-label="Quitar fila ${n}" title="Quitar fila">${prrIcono('err')}</button>`;
  return `<tr data-rid="${f.rid}"><td>${prcInput(f, 'plu', { cls: 'font-semibold', etiqueta: lab('Código SIGA') })}${prcErr(f, 'plu')}</td>
    <td><div class="prr-nom" data-e="nom">${f.nombre ? esc(f.nombre) : ''}</div></td>
    <td>${prcInput(f, 'kg', { cls: 'num' + (p.kg ? ' prop' : ''), modo: 'decimal', etiqueta: lab('Peso en kg') })}${prcErr(f, 'kg')}${p.kg ? '<span class="prce-prop">propuesto</span>' : ''}</td>
    ${prcEnvCelda(f, 'granel', n)}${prcEnvCelda(f, 'envase', n)}${prcEnvCelda(f, 'tapa', n)}${prcEnvCelda(f, 'extras', n)}
    <td>${prcInput(f, 'min', { cls: 'num', modo: 'decimal', etiqueta: lab('Minutos de mano de obra por unidad'), ph: '0' })}${prcErr(f, 'min')}</td>
    <td class="num" data-c="costo">${c != null ? '$ ' + fmtMoney(c) : '—'}</td>
    <td>${pk('pack')}</td><td>${pk('bulto')}</td>
    <td data-e="estado">${prcEstadoCelda(f)}</td>
    <td class="acc">${f.editada ? '' : prceHtmlValidar(f.plu, est)}${quitar}</td></tr>`;
}
function prcEnvHtmlEncabezado() {
  const th = (t, e = '') => `<th${e}>${t}</th>`;
  return `<thead><tr>${th('Código', ' style="width:8rem"')}${th('Nombre')}${th('Peso (kg)', ' class="num" style="width:6rem"')}${th('Materia prima')}${th('Envase')}${th('Tapa')}${th('Extras')}
    ${th('Min/u', ' class="num" style="width:5rem"')}${th('Costo/u', ' class="num"')}${th('Pack')}${th('Bulto')}${th('Estado', ' style="width:9rem"')}${th('<span class="sr-only">Acciones</span>')}</tr></thead>`;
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
  raiz.addEventListener('click', e => {
    const rei = e.target.closest('[data-a=env-reintentar]');
    if (rei) { const f = filaDe(g, rei.dataset.rid); if (f) { f._pre = null; prcRepintar(g.id); prcEnvPrecargar(g, f); } return; }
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
  module.exports = { prcEnvFilaDeCodigo, prcEnvCopia, prcEnvErrorItem, prcEnvConItem, prcEnvAplicarPropuesta, prcEnvArmarLote, prcEnvParsearPegado, prcEnvCampoDeError, prcEnvNotaFallo, prcEnvSinNotaFallo };
}
