// ── Precios · Producción › ocultar filas heredadas (receta e insumos de una variedad) ───────────────────────
// Script clásico antes de precios_prod_receta_editor.js y precios_prod_insumos.js. Es SOLO visual: las filas ocultas
// siguen en el estado de edición, en el costo en vivo y en el body del PUT. La preferencia vive en sessionStorage.

const PO_CLAVE_RECETA = 'prr_ocultar_heredados_receta';
const PO_CLAVE_INSUMOS = 'prr_ocultar_heredados_insumos';
const poEsHeredada = f => f.origen === 'heredada' || f.origen === 'heredado';
const poContar = filas => filas.filter(poEsHeredada).length;
// Filas a pintar: con ocultar, se sacan las heredadas (el resto conserva su orden).
const poVisibles = (filas, ocultar) => (ocultar ? filas.filter(f => !poEsHeredada(f)) : filas);
const poTextoResumen = n => `${n} ${n === 1 ? 'ingrediente heredado' : 'ingredientes heredados'} de la base ${n === 1 ? 'oculto' : 'ocultos'}`;
const poTextoControl = n => `Ocultar heredados (${n})`;
// Empareja cada fila del DOM (por PLU, en orden de pantalla) con su fila de datos: sirve cuando hay filas ocultas y el
// índice del DOM ya no coincide con el de los datos.
function poEmparejar(filas, plusDom) {
  const porPlu = new Map(filas.map(f => [String(f.plu), f]));
  return plusDom.map(plu => porPlu.get(String(plu)) || null);
}
function poLeer(clave) { try { return sessionStorage.getItem(clave) === '1'; } catch (_) { return false; } }
function poGuardar(clave, ocultar) { try { sessionStorage.setItem(clave, ocultar ? '1' : '0'); } catch (_) { /* sin sessionStorage: vale sólo para este pintado */ } }

// Control + fila resumen. n = heredadas de la variedad; '' si no hay nada que ocultar.
function poHtmlControl(n, ocultar) {
  if (!n) return '';
  return `<label class="prr-oh"><input type="checkbox" data-oh="toggle"${ocultar ? ' checked' : ''}> ${poTextoControl(n)}</label>`;
}
function poHtmlResumen(n, ocultar, colspan) {
  if (!n || !ocultar) return '';
  return `<tr class="prr-oh-resumen"><td colspan="${colspan}">${poTextoResumen(n)} · <button type="button" class="prr-lk" data-oh="mostrar">Mostrar</button></td></tr>`;
}
// Cableado común: el contenedor delega el checkbox y el botón "Mostrar"; repinta con el foco en el control.
function poConectar(raiz, clave, repintar) {
  raiz.addEventListener('change', e => { if (e.target.dataset.oh === 'toggle') { poGuardar(clave, e.target.checked); repintar('[data-oh=toggle]'); } });
  raiz.addEventListener('click', e => { if (e.target.dataset.oh === 'mostrar') { poGuardar(clave, false); repintar('[data-oh=toggle]'); } });
}

if (typeof module === 'object' && module.exports) {
  module.exports = { poEsHeredada, poContar, poVisibles, poTextoResumen, poTextoControl, poEmparejar, poLeer, poGuardar, poHtmlControl, poHtmlResumen, PO_CLAVE_RECETA, PO_CLAVE_INSUMOS };
}
