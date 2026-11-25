// Producción v2 · constantes de estilo (clases Tailwind del theme) y helpers de presentación compartidos.
// Script clásico: cuelga todo de window.Prod2. Usa esc() de precios_comun.js.
(() => {
  const P = (window.Prod2 = window.Prod2 || {});
  const FOCO = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-verde';
  const AVISO = {
    ok: 'bg-ok/10 text-ok', error: 'bg-crit/10 text-crit', warn: 'bg-warn/10 text-warn', info: 'bg-verde/10 text-ink',
  };

  P.ui = {
    BTN_PRIM: `px-3 py-1.5 rounded-lg bg-verde text-white text-sm font-semibold hover:bg-verdeHover disabled:opacity-50 disabled:cursor-not-allowed ${FOCO}`,
    BTN_SEC: `px-3 py-1.5 rounded-lg border border-borde bg-white text-sm hover:bg-bg disabled:opacity-50 disabled:cursor-not-allowed ${FOCO}`,
    BTN_PELIGRO: `px-3 py-1.5 rounded-lg border border-crit/40 bg-white text-crit text-sm hover:bg-crit/10 disabled:opacity-50 ${FOCO}`,
    BTN_QUITAR: `w-8 h-8 rounded-lg text-gris hover:text-crit hover:bg-crit/10 ${FOCO}`,
    INPUT: 'px-2 py-1 rounded-lg border border-borde bg-white text-sm focus:outline-none focus:border-verde focus:ring-2 focus:ring-verde/20',
    CHIP: 'inline-block px-1.5 py-0.5 rounded text-[11px] font-semibold',
    TH: 'text-left text-[11px] font-bold uppercase tracking-wide text-gris px-2 py-2 border-b border-borde',
    TD: 'px-2 py-1.5 border-t border-borde/50 align-middle',

    // Bloque de aviso. Los errores van con role=alert; el resto, status.
    aviso(tipo, texto) {
      const rol = tipo === 'error' ? 'alert' : 'status';
      return `<div role="${rol}" class="px-3 py-2 rounded-lg text-sm ${AVISO[tipo] || AVISO.info}">${esc(texto)}</div>`;
    },
    // Cantidad es-AR sin ceros de más: 0.5 → "0,5", 12 → "12".
    cant: n => new Intl.NumberFormat('es-AR', { maximumFractionDigits: 3 }).format(n),
    // Resumen de cabecera con los dos costos/kg (usa fmtMoney de precios_comun.js).
    htmlResumen(minorista, mayorista, falta = '') {
      const money = n => (n == null ? '—' : `$ ${fmtMoney(n)}`);
      const celda = (txt, v) => `<span class="block text-[11px] uppercase tracking-wide text-gris">${txt}</span>
        <b class="block text-xl font-bold tabular-nums ${v == null ? 'text-gris' : 'text-verde'}">${money(v)} <span class="text-xs font-normal text-gris">/kg</span></b>`;
      return `<div class="flex gap-4 justify-end"><div>${celda('Minorista', minorista)}</div><div>${celda('Mayorista', mayorista)}</div></div>${falta}`;
    },
    fecha(iso) {
      const d = new Date(iso);
      return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-AR');
    },
  };
})();
