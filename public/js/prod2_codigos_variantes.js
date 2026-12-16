// Producción v2 · "Traer bulto/pack" desde un minorista: lista los candidatos de SIGA (alta con un clic) y,
// como respaldo, "Agregar a mano" (PLU + tipo). Una variante cuesta lo mismo que el código base.
// Se abre en el diálogo compartido (prod2_codigos_dialogo.js). El diálogo queda abierto tras cada alta.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const U = P.ui;
  const M = P.codModelo;
  const D = P.dialogo;

  const filaCandidato = (c, etiq) => {
    const boton = c.yaCargado
      ? `<button type="button" class="${U.BTN_SEC}" disabled>Ya cargado</button>`
      : `<button type="button" class="${U.BTN_PRIM}" data-var-alta="${esc(c.plu)}" aria-label="Agregar ${esc(c.tipo)} ${esc(c.plu)}">Agregar</button>`;
    const venta = c.yaCargado || etiq ? '' : `<select data-var-venta="${esc(c.plu)}" aria-label="Cómo se vende ${esc(c.tipo)} ${esc(c.plu)}" class="${U.INPUT}">${M.VENTAS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>`;
    return `<tr><th scope="row" class="${U.TD} text-left font-semibold tabular-nums">${esc(c.plu)}</th>
      <td class="${U.TD}">${c.nombre ? esc(c.nombre) : '—'}</td><td class="${U.TD}">${esc(c.tipo)}</td><td class="${U.TD}">${venta}</td>
      <td class="${U.TD} text-right">${boton}</td></tr>`;
  };

  function htmlCandidatos(lista, etiq) {
    if (!lista.length) return '<p class="text-sm text-gris">SIGA no tiene bulto/pack vinculados a este minorista.</p>';
    const cab = ['PLU', 'Producto', 'Tipo', 'Venta', ''].map(h =>
      `<th scope="col" class="${U.TH}">${h || '<span class="sr-only">Acción</span>'}</th>`).join('');
    return `<table class="w-full text-sm"><caption class="sr-only">Bulto y pack de SIGA</caption><thead><tr>${cab}</tr></thead><tbody>${lista.map(c => filaCandidato(c, etiq)).join('')}</tbody></table>`;
  }

  const htmlManual = etiq => `<form id="p2VarForm" novalidate class="mt-4 pt-4 border-t border-borde">
    <h4 class="font-disp text-sm font-bold text-ink mb-2">Agregar a mano</h4>
    <div class="grid grid-cols-2 gap-3">
      <div><label for="p2VarPlu" class="block text-xs font-semibold text-gris mb-1">PLU</label><input id="p2VarPlu" class="${U.INPUT} w-full" inputmode="numeric" autocomplete="off"></div>
      <div><label for="p2VarTipo" class="block text-xs font-semibold text-gris mb-1">Tipo</label>
        <select id="p2VarTipo" class="${U.INPUT} w-full">${M.TIPOS_VARIANTE.map(t => `<option value="${t}">${t}</option>`).join('')}</select></div>
    </div>
    ${etiq ? '' : P.codForm.ventaHtml('presentacion', 'p2VarVenta')}
    <div class="flex justify-end mt-3"><button type="submit" id="p2VarGuardar" class="${U.BTN_SEC}">Agregar a mano</button></div></form>`;

  const cuerpo = (cabecera, lista, etiq) => `${cabecera}<div id="p2VarLista">${lista}</div><div id="p2CodError" class="mt-3"></div>${htmlManual(etiq)}
    <div class="flex justify-end mt-4"><button type="button" class="${U.BTN_SEC}" data-cerrar>Cerrar</button></div>`;

  /**
   * @param {{minorista:object, opener:HTMLElement|null, onCreada:Function}} o onCreada(texto) recarga la tabla.
   */
  async function abrir(o) {
    const titulo = `Traer bulto/pack de ${o.minorista.plu}`;
    const cab = `<p class="text-sm mb-3">${o.minorista.nombre ? `<b>${esc(o.minorista.nombre)}</b> · ` : ''}Se cargan como códigos mayoristas; cuestan lo mismo que el código base.</p>`;
    const etiq = M.esEtiquetado(o.minorista.dueno); // sin venta por kg: siempre por presentación
    let candidatos = [];
    async function crear(deCandidato) {
      const c = candidatos.find(x => x.plu === deCandidato);
      const sel = document.querySelector(`[data-var-venta="${c.plu}"]`);
      await alta(M.payloadVariante({ plu: c.plu, tipo: c.tipo, venta: sel && sel.value, deMinorista: o.minorista.plu }), `${c.tipo} ${c.plu}`, () => {
        candidatos = candidatos.map(x => (x.plu === c.plu ? { ...x, yaCargado: true } : x));
        document.getElementById('p2VarLista').innerHTML = htmlCandidatos(candidatos, etiq);
      });
    }
    async function alta(payload, texto, alExito) {
      D.error('');
      try {
        await P.api.codigos.crear(payload);
        alExito();
        o.onCreada(`Variante ${texto} agregada.`);
      } catch (err) { D.error(P.api.mensajeCodigo(err)); }
    }
    function manual() {
      const v = id => document.getElementById(id).value;
      const datos = { plu: v('p2VarPlu'), tipo: v('p2VarTipo') };
      const e = M.validarVariante(datos);
      if (e) return D.error(e);
      alta(M.payloadVariante({ ...datos, venta: etiq ? 'presentacion' : P.codForm.leerVenta('p2VarVenta'), deMinorista: o.minorista.plu }), `${datos.tipo} ${datos.plu.trim()}`, () => D.cerrar());
    }
    D.abrir({
      titulo, html: cuerpo(cab, '<p class="text-sm text-gris">Consultando SIGA…</p>', etiq), opener: o.opener, foco: '[data-cerrar]',
      alClick: ev => { const b = ev.target.closest('[data-var-alta]'); if (b) crear(b.dataset.varAlta); },
      alEnviar: ev => { if (ev.target.id === 'p2VarForm') manual(); },
    });
    try {
      candidatos = await P.api.codigos.candidatos(o.minorista.plu);
      document.getElementById('p2VarLista').innerHTML = htmlCandidatos(candidatos, etiq);
    } catch (err) {
      document.getElementById('p2VarLista').innerHTML = U.aviso('error', `${P.api.mensajeCodigo(err)} Podés agregar la variante a mano.`);
    }
  }

  /**
   * Cambia cómo se vende una variante ya creada (PUT del código completo con otra `venta`).
   * @param {{codigo:object, opener:HTMLElement|null, onGuardado:Function, onConflicto:Function}} o
   */
  function editarVenta(o) {
    const c = o.codigo;
    const cuerpoHtml = `<form id="p2VentaForm" novalidate>
      <p class="text-sm mb-1"><b class="tabular-nums">${esc(c.plu)}</b>${c.nombre ? ` · ${esc(c.nombre)}` : ''} · ${esc(c.variante.tipo)} de ${esc(c.variante.deMinorista)}</p>
      ${P.codForm.ventaHtml(M.ventaDe(c.venta), 'p2VentaEd')}
      <div id="p2CodError" class="mt-3"></div>
      <div class="flex justify-end gap-2 mt-4">
        <button type="button" class="${U.BTN_SEC}" data-cerrar>Cancelar</button>
        <button type="submit" id="p2VentaGuardar" class="${U.BTN_PRIM}">Guardar</button>
      </div></form>`;
    async function enviar() {
      const venta = P.codForm.leerVenta('p2VentaEd') || M.ventaDe(c.venta);
      D.error('');
      D.ocupado('p2VentaGuardar', true, 'Guardando…');
      try {
        await P.api.codigos.guardar(c.plu, M.payloadEdicionVariante(c, venta));
        D.cerrar();
        o.onGuardado(`Variante ${c.plu} guardada.`);
      } catch (err) {
        if (P.api.esConflictoVersion(err)) { D.cerrar(); return o.onConflicto(err); }
        D.ocupado('p2VentaGuardar', false);
        D.error(P.api.mensajeCodigo(err));
      }
    }
    D.abrir({ titulo: `Cómo se vende ${c.plu}`, html: cuerpoHtml, foco: 'input[name="p2VentaEd"]:checked', opener: o.opener, alEnviar: enviar });
  }

  P.codVariantes = { abrir, editarVenta };
})();
