// ── Precios · Producción › Insumos y MO: "Armar desde los códigos actuales" ──────────────────────────────────────
// Script clásico, después de precios_prod_insumos.js. GET insumos/propuesta (solo lee) → vista previa legible de la base y del
// delta de cada variedad → "Confirmar" hace PUT insumos/base y después PUT insumos/variedad por cada variedad con delta, con
// progreso y errores por variedad. Con receta el sello es el del producto y cada PUT lo cambia (se encadena el que devuelve);
// en Envasado cada variedad es un producto con su propio sello (del árbol, recién leído).

let piPropEjecutando = false;
function piDialogoPropuesta() {
  let d = document.getElementById('dlgInsProp');
  if (d) return d;
  document.body.insertAdjacentHTML('beforeend', `
    <dialog id="dlgInsProp" class="rounded-xl border border-borde shadow-fluent p-0 w-[min(92vw,640px)] bg-card text-ink backdrop:bg-ink/40" aria-labelledby="dlgInsPropTit">
      <div class="p-5"><h3 id="dlgInsPropTit" class="font-disp text-lg font-bold mb-3">Armar desde los códigos actuales</h3>
        <div id="dlgInsPropCuerpo" style="max-height:60vh;overflow:auto" aria-live="polite"></div>
        <div id="dlgInsPropPie" class="flex justify-end gap-2 mt-5"></div></div></dialog>`);
  d = document.getElementById('dlgInsProp');
  d.addEventListener('keydown', e => { if (e.key === 'Escape') e.stopPropagation(); });
  d.addEventListener('cancel', e => { if (piPropEjecutando) e.preventDefault(); }); // no se cierra a mitad de las escrituras
  return d;
}
const piLista = lineas => `<ul class="text-sm" style="margin:2px 0 0 18px;list-style:disc">${lineas.map(l => `<li>${esc(l)}</li>`).join('')}</ul>`;
function htmlVistaPropuesta(plan, donde) {
  const base = plan.base.length ? piLista(plan.base) : '<p class="text-sm text-gris">Sin insumos ni minutos en común.</p>';
  const vars = plan.variedades.map(v => `<div class="mt-3"><b class="text-sm">${esc(v.nombre)}</b>${v.conDelta ? piLista(v.lineas) : '<span class="text-sm text-gris"> · igual a la base</span>'}</div>`).join('');
  return `<p class="text-sm mb-2">Se arma a partir de lo que hoy tienen cargado los códigos. Al confirmar se <b>reemplaza el catálogo de ${esc(donde)}</b> y los ajustes de cada variedad. Los códigos no se tocan.</p>
    <h4 class="text-sm font-bold mt-3">Catálogo base</h4>${base}${plan.variedades.length ? '<h4 class="text-sm font-bold mt-4">Ajustes por variedad</h4>' : ''}${vars}`;
}

// Nombres de SIGA para la vista previa (la propuesta trae solo PLU). Sin nombre: se muestra el PLU.
async function piNombresSiga(plus) {
  const m = new Map();
  await Promise.all([...plus].map(async plu => {
    try {
      const fila = (await getJson('/api/siga/buscar?q=' + encodeURIComponent(plu))).find(x => String(x.plu) === plu);
      if (fila) m.set(plu, fila.producto);
    } catch { /* sin nombre: queda el PLU */ }
  }));
  return plu => (m.has(String(plu)) ? `${m.get(String(plu))} (${plu})` : String(plu));
}
const piPlusDePropuesta = prop => new Set([...((prop.base && prop.base.catalogo) || []).map(i => String(i.plu)),
  ...(prop.variedades || []).flatMap(v => v.delta ? [...(v.delta.extras || []).map(i => String(i.plu)), ...(v.delta.quita || []), ...Object.keys(v.delta.sobrescribe || {})] : [])]);

async function piPropuestaAbrir(ctx) {
  const [rp, rg] = await Promise.all([prrPedir('GET', urlProd(ctx.productoId, '/insumos/propuesta')), prrPedir('GET', urlProd(ctx.productoId, '/insumos'))]);
  if (!rp.ok || !rg.ok) { await avisar((rp.ok ? rg : rp).datos.error || 'No se pudo armar la propuesta'); return; }
  const prop = rp.datos;
  if (piPropuestaVacia(prop)) { await avisar('No hay nada para armar: los códigos actuales no tienen insumos ni minutos cargados.'); return; }
  const donde = ctx.clase === 'envasado' ? 'la familia' : 'el producto';
  const plan = piPlanPropuesta(prop, await piNombresSiga(piPlusDePropuesta(prop)));
  const d = piDialogoPropuesta(), cuerpo = document.getElementById('dlgInsPropCuerpo'), pie = document.getElementById('dlgInsPropPie');
  cuerpo.innerHTML = htmlVistaPropuesta(plan, donde);
  pie.innerHTML = `<button type="button" class="${btnCls}" id="dlgInsPropCancel">Cancelar</button><button type="button" class="${btnPrim}" id="dlgInsPropOk">Confirmar</button>`;
  document.getElementById('dlgInsPropCancel').onclick = () => d.close();
  document.getElementById('dlgInsPropOk').onclick = () => piPropuestaConfirmar(ctx, prop, rg.datos, d);
  d.showModal();
  document.getElementById('dlgInsPropOk').focus();
}

// Un paso por línea: pendiente → ok | error. `paso` = { rotulo, estado, mensaje }.
const piIconoPaso = { pend: '…', ok: '✓', err: '✗' };
function piPintarPasos(pasos) {
  document.getElementById('dlgInsPropCuerpo').innerHTML = `<ul class="text-sm" style="list-style:none;margin:0;padding:0">${pasos.map(p =>
    `<li class="${p.estado === 'err' ? 'text-crit' : p.estado === 'ok' ? 'text-ok' : 'text-gris'}"><b aria-hidden="true">${piIconoPaso[p.estado]}</b> ${esc(p.rotulo)}${p.mensaje ? ' — ' + esc(p.mensaje) : ''}</li>`).join('')}</ul>`;
}
// Sello para el PUT de una variedad: Con receta el encadenado (selloProd); Envasado el del árbol recién releído.
const piSelloParaVariedad = (clase, selloEncadenado, selloArbol) => (clase === 'receta' ? selloEncadenado : selloArbol);
const piSelloVariedadEnv =id => { const u = preVariedadDe(pre.arbol, id); return u ? u.variedad.actualizado : ''; }; // precios_prod_envasado.js
async function piPropuestaConfirmar(ctx, prop, datosGet, d) {
  const conDelta = (prop.variedades || []).filter(v => v.delta);
  const pasos = [{ rotulo: ctx.clase === 'envasado' ? 'Catálogo de la familia' : 'Catálogo base', estado: 'pend' },
    ...conDelta.map(v => ({ rotulo: v.nombre, estado: 'pend' }))];
  piPropEjecutando = true;
  document.getElementById('dlgInsPropPie').innerHTML = '<span class="text-sm text-gris"><span class="spin"></span> Guardando…</span>';
  piPintarPasos(pasos);
  if (ctx.clase === 'envasado') await preCargarArbol(); // sellos por variedad al día
  const rb = await prrPedir('PUT', urlProd(ctx.productoId, '/insumos/base'), piBodyBasePropuesta(prop.base, datosGet.base.actualizado));
  let selloProd = rb.ok ? rb.datos.actualizado : null;
  if (!rb.ok) pasos[0] = { ...pasos[0], estado: 'err', mensaje: piInterpretarError(rb).mensaje + ' (no se guardó nada más)' };
  else {
    pasos[0] = { ...pasos[0], estado: 'ok' };
    // El PUT base de Envasado re-sella a las variedades cuyas quitas poda: hay que re-leer el árbol antes de escribirlas.
    if (ctx.clase === 'envasado' && conDelta.length) {
      await preCargarArbol();
      if (pre.errorArbol) {
        for (let i = 0; i < conDelta.length; i++) pasos[i + 1] = { ...pasos[i + 1], estado: 'err', mensaje: 'no se guardó: no se pudo releer el árbol (' + pre.errorArbol + ')' };
        conDelta.length = 0; // ponytail: corta el for de abajo sin tocar la lista de pasos
      }
    }
    for (let i = 0; i < conDelta.length; i++) {
      const v = conDelta[i], sello = piSelloParaVariedad(ctx.clase, selloProd, piSelloVariedadEnv(v.id));
      const r = await prrPedir('PUT', urlProd(v.id, '/insumos/variedad'), piBodyVariedadPropuesta(v, sello));
      if (r.ok) { pasos[i + 1] = { ...pasos[i + 1], estado: 'ok' }; if (ctx.clase === 'receta') selloProd = r.datos.actualizado; else if (v.id === prr.id) piPropagarSello(r.datos.actualizado); }
      else pasos[i + 1] = { ...pasos[i + 1], estado: 'err', mensaje: piInterpretarError(r).mensaje };
      piPintarPasos(pasos);
    }
  }
  piPintarPasos(pasos);
  piPropEjecutando = false;
  const fallos = pasos.filter(p => p.estado === 'err').length;
  document.getElementById('dlgInsPropPie').innerHTML = `<span class="text-sm mr-auto ${fallos ? 'text-crit' : 'text-ok'}" role="status">${fallos ? `${fallos} paso${fallos === 1 ? '' : 's'} con error: lo demás quedó guardado.` : 'Listo.'}</span><button type="button" class="${btnPrim}" id="dlgInsPropCerrar">Cerrar</button>`;
  document.getElementById('dlgInsPropCerrar').onclick = () => d.close();
  document.getElementById('dlgInsPropCerrar').focus();
  d.addEventListener('close', () => piPropuestaTerminada(ctx, selloProd), { once: true });
}
async function piPropuestaTerminada(ctx, selloProd) {
  if (ctx.clase === 'receta') piPropagarSello(selloProd);
  Object.keys(prr.eds).forEach(k => { if (k.startsWith('ins:') && prr.eds[k] && !prr.eds[k].sucio) delete prr.eds[k]; });
  await prrRecargarProducto();
}

if (typeof module === 'object' && module.exports) module.exports = { piPlusDePropuesta, piSelloParaVariedad };
