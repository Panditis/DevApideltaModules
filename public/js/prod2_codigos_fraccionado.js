// Producción v2 · fraccionado de un código (sin marcar / máquina / manual): modelo del borrador, validación,
// payload y el panel del formulario. Solo aplica al código base (las variantes no lo muestran).
// Contrato asumido del backend: código.fraccionado = { tipo:'maquina', maquinaId, minutos } | { tipo:'manual', minutos, insumo:'propios'|'bolsa' }
// (ausente = sin marcar). Las máquinas salen del costeo de Fraccionado (GET /api/precios/config/esquema/fraccionado/costeo → maquinas[{id,nombre}]).
// Usa esc() de precios_comun.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const U = P.ui;
  const num = v => P.costeo.num(v);
  const s = v => (v == null ? '' : String(v));
  const BASE_CFG = '/api/precios/config/esquema/fraccionado';
  let maquinas = null; // [{id, nombre}] una vez cargadas; null = sin cargar

  const vacio = () => ({ tipo: '', maquinaId: '', minutos: '', insumo: 'propios' });
  const aBorrador = f => (f ? { tipo: f.tipo || '', maquinaId: s(f.maquinaId), minutos: s(f.minutos), insumo: f.insumo || 'propios' } : vacio());

  function validar(f) {
    if (!f || !f.tipo) return [];
    const errores = [];
    if (f.tipo === 'maquina' && !f.maquinaId) errores.push('Fraccionado: elegí la máquina.');
    const m = num(f.minutos);
    if (s(f.minutos).trim() === '' || !(m != null && m >= 0)) errores.push('Fraccionado: los minutos por unidad deben ser un número mayor o igual a 0.');
    return errores;
  }

  // Sin marcar → undefined (el payload no lleva el campo).
  function aPayload(f) {
    if (!f || !f.tipo) return undefined;
    const minutos = num(f.minutos);
    if (f.tipo === 'maquina') {
      const m = (maquinas || []).find(x => s(x.id) === f.maquinaId);
      return { tipo: 'maquina', maquinaId: m ? m.id : f.maquinaId, minutos };
    }
    return { tipo: 'manual', minutos, insumo: f.insumo };
  }

  async function cargarMaquinas() {
    if (maquinas) return maquinas;
    const res = await fetch(`${BASE_CFG}/costeo`);
    const datos = await res.json().catch(() => null);
    if (!res.ok) throw new Error((datos && datos.error) || `Error ${res.status}`);
    maquinas = (datos.maquinas || []).map(m => ({ id: m.id, nombre: m.nombre }));
    return maquinas;
  }

  const opciones = (lista, sel) => lista.map(([v, t]) => `<option value="${esc(v)}"${s(v) === s(sel) ? ' selected' : ''}>${esc(t)}</option>`).join('');

  function opcionesMaquina(f) {
    const lista = (maquinas || []).map(m => [s(m.id), m.nombre || `Máquina ${m.id}`]);
    // Una máquina guardada que ya no existe se muestra igual para que el aviso sea visible.
    if (f.maquinaId && !lista.some(([v]) => v === f.maquinaId)) lista.push([f.maquinaId, `${f.maquinaId} (no existe)`]);
    return opciones([['', 'Elegí una máquina…'], ...lista], f.maquinaId);
  }

  const campo = (id, etiqueta, html, extra = '') => `<div${extra}><label for="${id}" class="block text-xs font-semibold text-gris mb-1">${etiqueta}</label>${html}</div>`;

  function panelHtml(f) {
    const tipos = opciones([['', 'Sin marcar'], ['maquina', 'Máquina'], ['manual', 'Manual']], f.tipo);
    const ins = opciones([['propios', 'Insumos del código'], ['bolsa', 'Bolsa según el peso']], f.insumo);
    return `<fieldset class="mt-4 rounded-xl border border-borde p-3" id="p2FrPanel">
      <legend class="px-1 font-disp text-sm font-bold text-ink">Fraccionado</legend>
      <p class="text-xs text-gris mb-2">Si se fracciona, se suma un costo de fraccionado calculado con el costeo de Fraccionado (solo lectura).</p>
      <div class="grid grid-cols-3 gap-3">
        ${campo('p2FrTipo', 'Cómo se fracciona', `<select id="p2FrTipo" class="${U.INPUT} w-full">${tipos}</select>`)}
        ${campo('p2FrMaq', 'Máquina', `<select id="p2FrMaq" class="${U.INPUT} w-full">${opcionesMaquina(f)}</select>`, ' data-fr-solo="maquina"')}
        ${campo('p2FrIns', 'Insumo', `<select id="p2FrIns" class="${U.INPUT} w-full">${ins}</select>`, ' data-fr-solo="manual"')}
        ${campo('p2FrMin', 'Minutos por unidad', `<input id="p2FrMin" class="${U.INPUT} w-full text-right tabular-nums" inputmode="decimal" autocomplete="off" value="${esc(f.minutos)}">`, ' data-fr-solo="marcado"')}
      </div>
      <div id="p2FrAviso" class="mt-2"></div></fieldset>`;
  }

  // Lee el panel (si está en pantalla) sobre el borrador.
  function leer(f) {
    const v = id => { const n = document.getElementById(id); return n ? n.value : null; };
    if (!document.getElementById('p2FrTipo')) return f;
    return { tipo: v('p2FrTipo'), maquinaId: v('p2FrMaq') || '', minutos: v('p2FrMin') || '', insumo: v('p2FrIns') || 'propios' };
  }

  // Muestra solo los campos que corresponden al tipo elegido.
  function actualizarVisibilidad() {
    const t = (document.getElementById('p2FrTipo') || {}).value || '';
    document.querySelectorAll('#p2FrPanel [data-fr-solo]').forEach(n => { n.hidden = !(t && (n.dataset.frSolo === t || n.dataset.frSolo === 'marcado')); });
  }

  // Tras abrir el diálogo: carga las máquinas y repinta el selector; si falla, avisa sin bloquear el resto.
  async function iniciarPanel(f) {
    actualizarVisibilidad();
    const aviso = document.getElementById('p2FrAviso');
    try {
      await cargarMaquinas();
      const sel = document.getElementById('p2FrMaq');
      if (sel) sel.innerHTML = opcionesMaquina(leer(f));
      if (aviso && f.tipo === 'maquina' && f.maquinaId && !maquinas.some(m => s(m.id) === f.maquinaId)) {
        aviso.innerHTML = U.aviso('warn', 'La máquina marcada ya no existe en el costeo de Fraccionado: no suma costo hasta que elijas otra.');
      }
    } catch (err) {
      if (aviso) aviso.innerHTML = U.aviso('error', `No se pudieron cargar las máquinas: ${err.message}`);
    }
  }

  P.codFraccionado = {
    vacio, aBorrador, validar, aPayload, panelHtml, leer, iniciarPanel,
    alEntrada: ev => { if (ev.target.id === 'p2FrTipo') actualizarVisibilidad(); },
  };
})();
