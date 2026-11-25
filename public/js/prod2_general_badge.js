// Producción v2 · badge de la tab "Producción" (#tabProd2Badge): cantidad de códigos "a revisar" (GET /alertas).
// Se pide al cargar la página, al volver a la tab y tras cualquier cambio (prod2_api.js lo llama después de cada escritura).
// Si falla la red queda sin badge: es un aviso, nunca rompe la página.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const el = () => document.getElementById('tabProd2Badge');
  let pedido = 0;

  function pintar(n) {
    const b = el();
    if (!b) return;
    b.textContent = String(n);
    b.title = `${n} ${n === 1 ? 'código' : 'códigos'} a revisar`;
    b.classList.toggle('hidden', !n);
  }

  async function refrescar() {
    const id = ++pedido; // si salen dos pedidos seguidos, gana el último
    try {
      const { aRevisar } = await P.api.general.alertas();
      if (id === pedido) pintar(Number(aRevisar) || 0);
    } catch (_err) {
      if (id === pedido) pintar(0);
    }
  }

  P.badge = { refrescar, pintar };
  const tab = document.querySelector('#tabs .navtab[data-tipo="prod2"]');
  if (tab) tab.addEventListener('click', refrescar);
  refrescar();
})();
