// ── Precios · Producción › Envasado: pestaña Granel ──────────────────────────────────────────────────────────────
// Script clásico después de precios_prod_env_arbol.js. Una variedad = nombre + PLU del granel (validado contra SIGA por el
// back; se elige con el buscador de SIGA y se muestra con su nombre). Sin herencia, rinde ni merma. El costo por kg que se
// ve es el del granel; si la familia tiene un $/kg de materia prima, ése manda y se edita en el nodo de la familia.
//   GET productos/:id/granel → { id, familia, nombre, granelPlu, granelNombre, costoKgGranel, costoKgFamilia, actualizado }  (503 = SIGA caído)
//   PUT productos/:id/granel { nombre, granelPlu, actualizado } → { id, producto, actualizado } | 409 | 503 | { error } (nombre repetido, granel ya es PLU de venta…)

// ── Puros ───────────────────────────────────────────────────────────────────────
const preGranelSucio = ed => !!ed && (String(ed.nombre).trim() !== ed.nombreOrig || String(ed.granelPlu) !== ed.granelOrig);
function preErrorGranel(ed) {
  if (!String(ed.nombre || '').trim()) return 'Poné el nombre de la variedad.';
  return /^\d{1,12}$/.test(String(ed.granelPlu || '')) ? '' : 'Elegí el granel en SIGA.';
}
const preBodyGranel = ed => ({ nombre: String(ed.nombre).trim(), granelPlu: String(ed.granelPlu), actualizado: ed.actualizado });
function preEdGranelDe(d) {
  return { id: d.id, nombre: d.nombre, nombreOrig: d.nombre, granelPlu: String(d.granelPlu), granelOrig: String(d.granelPlu), granelNombre: d.granelNombre || null,
    costoKgGranel: d.costoKgGranel ?? null, costoKgFamilia: d.costoKgFamilia ?? null, actualizado: d.actualizado || '', cambiando: false, sucio: false, aviso: '' };
}

// ── Carga ───────────────────────────────────────────────────────────────────────
async function preCargarGranel() {
  const id = prr.id;
  prr.eds.granel = { cargando: true, sucio: false };
  const r = await prrPedir('GET', urlProd(id, '/granel'));
  if (id !== prr.id) return; // cambió de variedad mientras cargaba
  prr.eds.granel = r.ok ? preEdGranelDe(r.datos) : { error: r.datos.error || 'No se pudo cargar el granel', sucio: false };
  if (prr.sub === 'granel' && $prr('prrPanel')) prePintarPanel();
}

// ── Render ──────────────────────────────────────────────────────────────────────
function htmlGranelEnv() {
  let ed = prr.eds.granel;
  if (!ed) { preCargarGranel(); ed = prr.eds.granel; }
  if (ed.cargando) return '<div class="prr-caja prr-vacio"><span class="spin"></span> Cargando granel…</div>';
  if (ed.error) return `<div class="prr-caja prr-vacio"><p class="text-crit mb-2">${esc(ed.error)}</p><button type="button" class="${btnCls}" id="preGranelReint">Reintentar</button></div>`;
  const granel = ed.cambiando
    ? `<div class="flex flex-col gap-1" style="min-width:18rem"><span class="text-xs text-gris" id="preGranelLbl">Granel en SIGA</span>${htmlBuscadorSiga('preGranelBusca', 'Buscar el granel (PLU o nombre, ej. MIEL PRADERA GRANEL)…')}
        <button type="button" class="prr-lk" id="preGranelX" style="align-self:flex-start">Cancelar</button></div>`
    : `<div class="flex flex-col gap-1"><span class="text-xs text-gris">Granel (SIGA)</span><span class="text-sm"><b class="tabular-nums">${esc(ed.granelPlu)}</b> ${esc(ed.granelNombre || '')}
        <button type="button" class="prr-lk" id="preGranelCambiar" aria-label="Cambiar el granel">Cambiar</button></span></div>`;
  const costo = ed.granelPlu !== ed.granelOrig ? 'se calcula al guardar' : ed.costoKgGranel != null ? '$ ' + fmtMoney(ed.costoKgGranel) : 'sin costo';
  const fam = ed.costoKgFamilia != null
    ? `Materia prima de la familia: <b class="tabular-nums text-ink">$ ${fmtMoney(ed.costoKgFamilia)}/kg</b> (se usa en vez del costo del granel).`
    : 'La familia no tiene $/kg propio: cada código usa el costo del granel.';
  return `<div class="prr-caja" data-granel>
    <div class="prr-campos">
      <label>Nombre de la variedad<input class="prr-in" style="width:15rem" id="preGranelNombre" maxlength="60" value="${esc(ed.nombre)}"></label>
      ${granel}
      <div class="prr-vivo">Costo por kg del granel<b>${esc(costo)}</b></div></div>
    <div class="prr-pie" style="border-top:0">${fam} <button type="button" class="prr-lk" id="preGranelFam">Editar en la familia</button></div>
    <div id="preAvisoGranel">${ed.aviso ? `<div class="prr-aviso crit" role="alert">${esc(ed.aviso)}</div>` : ''}</div>
    <div class="prr-barra"><span class="ml-auto flex gap-2"><button type="button" class="${btnCls}" id="preGranelDesc"${ed.sucio ? '' : ' disabled'}>Descartar cambios</button>
      <button type="button" class="${btnPrim}" id="preGranelOk"${ed.sucio ? '' : ' disabled'}>Guardar granel</button></span></div></div>`;
}

function conectarGranelEnv() {
  const re = $prr('preGranelReint');
  if (re) { re.onclick = () => { delete prr.eds.granel; prePintarPanel(); }; return; }
  const ed = prr.eds.granel;
  if (!ed || !$prr('preGranelNombre')) return;
  const repintar = foco => { prePintarPanel(); preMarcarSucio(); if (foco && $prr(foco)) $prr(foco).focus(); };
  $prr('preGranelNombre').addEventListener('input', e => {
    ed.nombre = e.target.value; ed.sucio = preGranelSucio(ed); ed.aviso = '';
    $prr('preGranelOk').disabled = $prr('preGranelDesc').disabled = !ed.sucio;
    preMarcarSucio();
  });
  const cambiar = $prr('preGranelCambiar');
  if (cambiar) cambiar.onclick = () => { ed.cambiando = true; repintar('preGranelBusca'); };
  const cancelar = $prr('preGranelX');
  if (cancelar) cancelar.onclick = () => { ed.cambiando = false; repintar('preGranelCambiar'); };
  if ($prr('preGranelBusca')) {
    conectarBuscadorSiga('preGranelBusca', ({ plu, nombre }) => {
      ed.granelPlu = String(plu); ed.granelNombre = nombre; ed.cambiando = false; ed.aviso = ''; ed.sucio = preGranelSucio(ed);
      repintar('preGranelCambiar');
    });
  }
  $prr('preGranelFam').onclick = async () => {
    const ubic = preVariedadDe(pre.arbol, prr.id);
    if (ubic) await preEditarCostoFamilia(ubic.familia.familia);
  };
  $prr('preGranelDesc').onclick = () => { delete prr.eds.granel; prePintarPanel(); preMarcarSucio(); };
  $prr('preGranelOk').onclick = () => preGuardarGranel(ed);
}

// ── Guardado ────────────────────────────────────────────────────────────────────
function preAvisoGranel(ed, texto) {
  ed.aviso = texto;
  const a = $prr('preAvisoGranel');
  if (a) a.innerHTML = texto ? `<div class="prr-aviso crit" role="alert">${esc(texto)}</div>` : '';
}
async function preGuardarGranel(ed) {
  const msg = preErrorGranel(ed);
  if (msg) { preAvisoGranel(ed, msg); return; }
  const btn = $prr('preGranelOk');
  btn.disabled = true;
  const r = await prrPedir('PUT', urlProd(prr.id, '/granel'), preBodyGranel(ed));
  if (r.ok) {
    delete prr.eds.granel;
    await preRecargar();
    avisoExito('Granel guardado');
    return;
  }
  if (r.status === 409) { await avisar(`${r.datos.error}\nSe recarga la variedad; tus cambios sin guardar del granel se descartan.`); delete prr.eds.granel; await preRecargar(); return; }
  btn.disabled = false;
  preAvisoGranel(ed, r.datos.error || 'No se pudo guardar el granel'); // incluye 503 (SIGA caído), nombre repetido y "el PLU … es una presentación"
}

if (typeof module === 'object' && module.exports) module.exports = { preGranelSucio, preErrorGranel, preBodyGranel, preEdGranelDe };
