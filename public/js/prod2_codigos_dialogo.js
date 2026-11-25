// Producción v2 · diálogo compartido de los flujos de códigos (alta/edición, bulto/pack, insumos masivo).
// Usa <dialog id="dlgProd2Cod"> de precios.html (showModal: foco atrapado y Escape cierran solos).
// Un solo diálogo, un solo flujo a la vez: abrir() guarda los manejadores del flujo y los listeners
// del <dialog> se enganchan una única vez (iniciar).
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const U = P.ui;
  const el = id => document.getElementById(id);
  let flujo = {};

  const repintar = (titulo, html, foco) => {
    el('p2CodTitulo').textContent = titulo;
    el('p2CodCuerpo').innerHTML = html;
    const n = foco && el('p2CodCuerpo').querySelector(foco);
    if (n) n.focus();
  };

  const error = texto => { const e = el('p2CodError'); if (e) e.innerHTML = texto ? U.aviso('error', texto) : ''; };

  function ocupado(id, si, textoOcupado) {
    const b = el(id);
    if (!b) return;
    b.disabled = si;
    if (si) { b.dataset.txt = b.textContent; b.textContent = textoOcupado; } else if (b.dataset.txt) b.textContent = b.dataset.txt;
  }

  const cerrar = () => el('dlgProd2Cod').close();

  /**
   * @param {{titulo:string, html:string, foco?:string, opener?:HTMLElement|null,
   *   alClick?:Function, alEntrada?:Function, alEnviar?:Function}} f manejadores del flujo (reciben el evento).
   */
  function abrir(f) {
    flujo = f;
    const dlg = el('dlgProd2Cod');
    dlg.addEventListener('close', () => { if (f.opener && f.opener.isConnected) f.opener.focus(); }, { once: true });
    repintar(f.titulo, f.html, f.foco);
    dlg.showModal();
    if (f.foco) el('p2CodCuerpo').querySelector(f.foco)?.focus();
  }

  function iniciar() {
    const dlg = el('dlgProd2Cod');
    dlg.addEventListener('click', ev => {
      if (ev.target.closest('[data-cerrar]')) return cerrar();
      if (flujo.alClick) flujo.alClick(ev);
    });
    dlg.addEventListener('input', ev => { if (flujo.alEntrada) flujo.alEntrada(ev); });
    dlg.addEventListener('submit', ev => { ev.preventDefault(); if (flujo.alEnviar) flujo.alEnviar(ev); });
  }

  P.dialogo = { abrir, repintar, error, ocupado, cerrar, iniciar };
})();
