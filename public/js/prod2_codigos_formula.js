// Producción v2 · fórmula de SIGA de un código: detecta los insumos desde la fórmula del producto del código.
// Parte pura (componentes → filas del panel, merge sin duplicar, validación) + panel dentro del diálogo de códigos.
// Nada se guarda acá: "Usar seleccionados" solo cambia las filas del editor de insumos (el borrador).
// Usa esc() de precios_comun.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const U = P.ui;
  const M = P.codModelo;
  const ID = 'p2CodFormula';
  const clavePlu = f => String(f.plu).trim();

  // Componentes del backend → filas del panel. Vienen tildados los sugeridos como insumo y los ya cargados.
  const filasPanel = componentes => (componentes || []).map(c => ({
    plu: String(c.plu), nombre: c.nombre || null, cantidad: String(c.cantidad ?? ''),
    rol: M.ROLES.includes(c.tipo) ? c.tipo : 'otro', marcado: Boolean(c.sugeridoInsumo || c.yaEsInsumo), yaCargado: Boolean(c.yaEsInsumo),
  }));

  // Merge de las filas tildadas en las filas del editor: actualiza cantidad/rol si el PLU existe, si no agrega.
  // Los destildados solo se quitan del editor si `quitar`.
  function aplicar(filas, panel, quitar = false) {
    const marcadas = new Map(panel.filter(f => f.marcado).map(f => [clavePlu(f), f]));
    const sueltas = new Set(panel.filter(f => !f.marcado).map(clavePlu));
    const vistos = new Set();
    const actualizadas = filas
      .filter(f => !(quitar && sueltas.has(clavePlu(f))))
      .map(f => {
        const m = marcadas.get(clavePlu(f));
        if (!m) return f;
        vistos.add(clavePlu(f));
        return { ...f, plu: clavePlu(f), cantidad: m.cantidad, rol: m.rol };
      });
    const nuevas = [...marcadas.values()].filter(m => !vistos.has(clavePlu(m))).map(m => ({ plu: clavePlu(m), cantidad: m.cantidad, rol: m.rol }));
    return [...actualizadas, ...nuevas];
  }

  // Primer error de las filas tildadas (cantidad numérica > 0) o null.
  function validarPanel(panel) {
    const mala = panel.find(f => f.marcado && !(P.costeo.num(f.cantidad) > 0));
    return mala ? `Componente ${mala.plu}: la cantidad debe ser mayor a 0.` : null;
  }

  // Autodisparo: solo en un alta, con PLU numérico, sin insumos cargados y sin haber traído ya ese PLU.
  const puedeAuto = (editando, filas, plu, ultimo) =>
    !editando && M.esPlu(plu) && String(plu).trim() !== ultimo && !filas.some(f => clavePlu(f) !== '');

  const infoNombres = panel => new Map(panel.filter(f => f.nombre).map(f => [clavePlu(f), { nombre: f.nombre }]));

  // ── vista ───────────────────────────────────────────────────────────────────────────────────
  function filaHtml(f, i) {
    const roles = M.ROLES.map(r => `<option value="${r}"${r === f.rol ? ' selected' : ''}>${r}</option>`).join('');
    const td = (h, cls = '') => `<td class="${U.TD} ${cls}">${h}</td>`;
    const ya = f.yaCargado ? ` <span class="${U.CHIP} bg-verde/10 text-verde">ya cargado</span>` : '';
    return `<tr>
      ${td(`<input type="checkbox" data-fm-i="${i}" data-fm-k="marcado"${f.marcado ? ' checked' : ''} aria-label="${esc(f.plu)} es insumo">`, 'w-10 text-center')}
      ${td(esc(f.plu), 'w-24 tabular-nums')}
      ${td(`${f.nombre ? esc(f.nombre) : '—'}${ya}`)}
      ${td(`<input class="${U.INPUT} w-full" data-fm-i="${i}" data-fm-k="cantidad" value="${esc(f.cantidad)}" type="number" min="0" step="any" aria-label="Cantidad de ${esc(f.plu)}">`, 'w-24')}
      ${td(`<select class="${U.INPUT} w-full" data-fm-i="${i}" data-fm-k="rol" aria-label="Rol de ${esc(f.plu)}"${f.marcado ? '' : ' disabled'}>${roles}</select>`, 'w-28')}
    </tr>`;
  }

  function tablaHtml(filas, quitar) {
    const cab = ['Es insumo', 'PLU', 'Producto', 'Cantidad', 'Rol'].map(h => `<th scope="col" class="${U.TH}">${h}</th>`).join('');
    return `<table class="w-full text-sm"><caption class="sr-only">Componentes de la fórmula de SIGA</caption><thead><tr>${cab}</tr></thead><tbody>${filas.map(filaHtml).join('')}</tbody></table>
      <label class="flex items-center gap-2 mt-2 text-xs text-gris"><input type="checkbox" data-fm-quitar${quitar ? ' checked' : ''}> Quitar los destildados que ya estaban</label>
      <div class="flex justify-end gap-2 mt-2">
        <button type="button" class="${U.BTN_SEC}" data-fm-accion="cancelar">Cancelar</button>
        <button type="button" class="${U.BTN_PRIM}" data-fm-accion="usar">Usar seleccionados</button>
      </div>`;
  }

  function cuerpoHtml(e) {
    if (e.cargando) return '<p role="status" class="text-sm text-gris">Trayendo la fórmula de SIGA…</p>';
    const cerrar = `<div class="flex justify-end mt-2"><button type="button" class="${U.BTN_SEC}" data-fm-accion="cancelar">Cerrar</button></div>`;
    if (e.error) return U.aviso('error', e.error) + cerrar;
    if (!e.filas.length) return U.aviso('info', 'Sin fórmula en SIGA para este producto: cargá los insumos a mano.') + cerrar;
    const aviso = e.aviso ? `<div class="mb-2">${U.aviso('error', e.aviso)}</div>` : '';
    return `${aviso}<p class="text-xs text-gris mb-2">Tildá lo que es insumo (envase, tapa, bolsa, etiqueta). El resto es materia prima o receta. Cantidades por unidad del código.</p>${tablaHtml(e.filas, e.quitar)}`;
  }

  /**
   * Panel de la fórmula. host: {plu():string, usar(filasPanel, quitar):void} (usar aplica al editor).
   * Devuelve html() (contenedor vacío para el formulario), traer(), ultimo(), alClick, alEntrada y alTecla.
   */
  function crearPanel(host) {
    let e = null;
    let ultimo = '';
    let turno = 0;
    const nodo = () => document.getElementById(ID);
    const pintar = () => {
      const n = nodo();
      if (!n) return;
      n.innerHTML = e ? `<section aria-labelledby="${ID}T" class="mt-3 border border-borde rounded-lg p-3 bg-bg"><h4 id="${ID}T" class="font-disp text-sm font-bold text-ink mb-2">Fórmula de SIGA</h4>${cuerpoHtml(e)}</section>` : '';
    };
    const cerrar = () => { turno += 1; e = null; pintar(); };
    const estado = (extra = {}) => ({ cargando: false, error: null, filas: [], quitar: false, aviso: null, ...extra });

    async function traer() {
      const plu = String(host.plu()).trim();
      if (!M.esPlu(plu)) { e = estado({ error: 'Ingresá un PLU numérico para traer su fórmula.' }); return pintar(); }
      const mio = ++turno;
      ultimo = plu;
      e = estado({ cargando: true });
      pintar();
      try {
        const r = await P.api.codigos.formulaSiga(plu);
        if (mio !== turno) return;
        e = estado({ filas: filasPanel(r.componentes) });
      } catch (err) {
        if (mio !== turno) return;
        e = estado({ error: P.api.mensaje(err) });
      }
      pintar();
      const foco = nodo() && nodo().querySelector('[data-fm-accion="usar"], [data-fm-accion="cancelar"]');
      if (foco) foco.focus();
    }

    function usar() {
      const err = validarPanel(e.filas);
      if (err) { e = { ...e, aviso: err }; return pintar(); }
      host.usar(e.filas, e.quitar);
      cerrar();
    }

    return {
      html: () => `<div id="${ID}" aria-live="polite"></div>`,
      traer,
      ultimo: () => ultimo,
      alClick(ev) {
        const b = ev.target.closest('[data-fm-accion]');
        if (!b || !e) return;
        if (b.dataset.fmAccion === 'usar') usar(); else cerrar();
      },
      alEntrada(ev) {
        const t = ev.target;
        if (!e) return;
        if (t.dataset.fmQuitar !== undefined) { e = { ...e, quitar: t.checked }; return; }
        if (t.dataset.fmK === undefined) return;
        const valor = t.dataset.fmK === 'marcado' ? t.checked : t.value;
        e = { ...e, aviso: null, filas: e.filas.map((f, i) => (i === Number(t.dataset.fmI) ? { ...f, [t.dataset.fmK]: valor } : f)) };
        if (t.dataset.fmK === 'marcado') t.closest('tr').querySelector('select').disabled = !valor;
      },
      // Escape con el panel abierto lo cierra sin cerrar el diálogo; Enter en sus campos no envía el código.
      alTecla(ev) {
        if (!e || !ev.target.closest(`#${ID}`)) return;
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cerrar(); }
        if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') ev.preventDefault();
      },
    };
  }

  P.codFormula = { filasPanel, aplicar, validarPanel, puedeAuto, infoNombres, crearPanel };
})();
