'use strict';
// Front de Producción v2 (tab prod2 de precios.html): estructura por regex sobre el fuente (no hay jsdom)
// + la lógica pura (costeo local, modelo del formulario, mensajes de error) cargada en un vm.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.join(__dirname, '..');
const leer = rel => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const html = leer('public/precios.html');
const server = leer('server.js');
const JS_DIR = path.join(RAIZ, 'public/js');
const nuevos = fs.readdirSync(JS_DIR).filter(f => /^prod2_.*\.js$/.test(f));
const CODIGOS = ['modelo', 'dialogo', 'insumos', 'formula', 'form', 'variantes', 'masivo', 'vista', ''].map(n => (n ? `prod2_codigos_${n}` : 'prod2_codigos'));
const GENERAL = ['prod2_general_modelo', 'prod2_general_vista', 'prod2_general', 'prod2_general_badge'];
const ORDEN = ['prod2_ui', 'prod2_api', 'prod2_costos_canal', 'prod2_receta_costeo', 'prod2_receta_editor', 'prod2_familia_modelo', 'prod2_familia_editor', 'prod2_import_modal', ...CODIGOS, 'prod2_recetas', 'prod2_familias', ...GENERAL];

test('shell: navtab, badge, panel master-detail y modal de importación', () => {
  assert.match(html, /<button class="navtab" data-tipo="prod2">Producción <span id="tabProd2Badge" class="hidden /);
  for (const id of ['panel-prod2', 'p2Nueva', 'p2Filtro', 'p2ListaItems', 'p2Detalle', 'dlgProd2Import', 'p2ImpTitulo', 'p2ImpCuerpo', 'dlgProd2Cod', 'p2CodTitulo', 'p2CodCuerpo', 'p2Modos', 'p2SecRecetas', 'p2SecFamilias', 'p2FamNueva', 'p2FamFiltro', 'p2FamItems', 'p2Maestro', 'p2General', 'p2Modo-general']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.match(html, /<div id="panel-prod2" class="tab-panel hidden">/);
  assert.match(html, /<label for="p2Filtro"/);
  assert.match(html, /<dialog id="dlgProd2Import"[^>]*aria-labelledby="p2ImpTitulo"/);
});

test('la tab vieja está apagada (navtab y panel ocultos) pero sus scripts, rutas y elementos siguen', () => {
  assert.match(html, /<button class="navtab !hidden" data-tipo="produccion" hidden>[^<]*<span id="tabProdBadge"/);
  assert.match(html, /<div id="panel-produccion" class="tab-panel hidden !hidden" hidden>/);
  assert.match(html, /#prToast,#prExito\{display:none!important\}/);
  const viejos = [...html.matchAll(/<script src="\/js\/(precios_produccion[\w]*|precios_prod_[\w]+)\.js"><\/script>/g)].map(m => m[1]);
  assert.ok(viejos.length >= 24, `scripts viejos: ${viejos.length}`);
  for (const n of viejos) assert.ok(server.includes(`'/js/${n}.js'`), n);
  assert.match(html, /data-tipo="prod2">Producción <span id="tabProd2Badge"/);
  assert.doesNotMatch(html, /data-tipo="prod2">Producción v2/, 'la tab nueva se llama Producción');
  assert.match(html, /<button class="navtab on" data-tipo="almacen">/, 'la tab por defecto sigue siendo Reventa');
  let sucios = '';
  try { sucios = require('node:child_process').execFileSync('git', ['status', '--porcelain', '--', 'public/js/precios_prod_*.js', 'public/js/precios_produccion*.js'], { cwd: RAIZ, encoding: 'utf8' }); } catch (_e) { /* sin git: solo lo estático */ }
  assert.strictEqual(sucios.trim(), '', 'los JS de la tab vieja no se tocan');
});

test('cada prod2_*.js existe, se carga en precios.html, tiene ruta explícita en server.js y respeta el orden', () => {
  assert.deepStrictEqual(nuevos.map(f => f.replace('.js', '')).sort(), [...ORDEN].sort());
  let ultimo = -1;
  for (const n of ORDEN) {
    const i = html.indexOf(`<script src="/js/${n}.js"></script>`);
    assert.ok(i > ultimo, `${n} cargado después del anterior`);
    ultimo = i;
    assert.ok(server.includes(`app.get('/js/${n}.js'`), `ruta de ${n}`);
  }
  assert.ok(ultimo > html.indexOf('/js/precios_modal_fraccionado.js'), 'después de los scripts de Precios');
});

test('archivos: LF, <400 líneas, sin console.log ni colores hex fijos', () => {
  for (const f of nuevos) {
    const t = fs.readFileSync(path.join(JS_DIR, f), 'utf8');
    assert.ok(!t.includes('\r'), `${f} con CRLF`);
    assert.ok(t.split('\n').length < 400, `${f} muy largo`);
    assert.doesNotMatch(t, /console\.log/, f);
    assert.doesNotMatch(t, /#[0-9a-fA-F]{3,8}\b/, `${f} con hex`);
  }
});

test('endpoints usados existen en el backend de recetas', () => {
  const api = leer('public/js/prod2_api.js');
  const rutas = leer('routes/rutas_prod2.js');
  assert.match(api, /BASE = '\/api\/precios\/prod2\/recetas'/);
  for (const r of ['importar-siga', 'aplicar-importacion']) {
    assert.ok(api.includes(r) && rutas.includes(r), r);
  }
  assert.match(api, /method: 'DELETE'/);
  assert.match(api, /\?actualizado=/);
});

// ── lógica pura en un vm ─────────────────────────────────────────────────────────────────────────
function cargar() {
  const ctx = { window: {}, esc: s => String(s ?? ''), fmtMoney: n => String(n) };
  vm.createContext(ctx);
  for (const n of ['prod2_ui', 'prod2_api', 'prod2_costos_canal', 'prod2_receta_costeo', 'prod2_receta_editor', 'prod2_familia_modelo', 'prod2_familia_editor', 'prod2_codigos_modelo', 'prod2_codigos_formula', 'prod2_codigos_vista', 'prod2_general_modelo', 'prod2_general_vista']) {
    vm.runInContext(leer(`public/js/${n}.js`), ctx, { filename: n });
  }
  return ctx.window.Prod2;
}

const RECETA = {
  id: 'r1', actualizado: 'T1', nombre: 'Base', rindeKg: 10, mermaPct: 0,
  ingredientes: [{ plu: '100', cantidad: 5, unidad: 'kg' }], insumos: [{ plu: '200', cantidad: 2, rol: 'envase' }],
  costosIndirectos: { minorista: [{ concepto: 'Mano de obra', importe: 2 }], mayorista: [{ concepto: 'Mano de obra', importe: 1 }, { concepto: 'Flete', importe: 0.5 }] },
  costeo: { lineas: [{ plu: '100', costoUnit: 10 }, { plu: '200', costoUnit: null }] },
  fuentes: { 100: { costo: 10, fuente: 'reventa' }, 200: null },
};

test('costeo local: misma fórmula que el backend y faltantes sin costo/kg', () => {
  const P = cargar();
  const b = P.editor.aBorrador(RECETA);
  const costos = P.costeo.costosDeReceta(RECETA);
  assert.strictEqual(costos.get('100').fuente, 'reventa');
  const falta = P.costeo.calcular(b, costos);
  assert.deepStrictEqual([...falta.faltantes], ['200']);
  assert.strictEqual(falta.costoKg, null);
  const sinInsumo = P.costeo.calcular({ ...b, insumos: [] }, costos);
  assert.strictEqual(sinInsumo.costoKg, 7); // 5×10 ÷ 10 + 2 (igual que test/prod2_rutas)
  assert.strictEqual(sinInsumo.costoKgMayorista, 6.5); // 5 + 1 + 0.5
  assert.strictEqual(sinInsumo.indirectosKgMayorista, 1.5);
  const merma = P.costeo.calcular({ ...b, insumos: [], mermaPct: '20' }, costos);
  assert.strictEqual(merma.costoKg, 8.25); // 50 ÷ 8 + 2
  assert.strictEqual(merma.costoKgMayorista, 7.75);
  assert.strictEqual(P.costeo.calcular({ ...b, insumos: [], ingredientes: [{ plu: '999', cantidad: '1', unidad: 'kg' }] }, costos).costoKg, null);
});

test('modelo del formulario: inmutable, ida y vuelta, filas y payload', () => {
  const P = cargar();
  const b = P.editor.aBorrador(RECETA);
  assert.strictEqual(b.rindeKg, '10');
  assert.deepStrictEqual(plano(b.costosIndirectos.minorista), [{ concepto: 'Mano de obra', importe: '2' }]);
  assert.strictEqual(b.costosIndirectos.mayorista.length, 2);
  const mas = P.editor.agregarFila(b, 'ingredientes');
  assert.strictEqual(b.ingredientes.length, 1);
  assert.strictEqual(mas.ingredientes.length, 2);
  assert.strictEqual(P.editor.quitarFila(mas, 'ingredientes', 0).ingredientes[0].plu, '');
  const cambio = P.editor.aplicarCambio(b, { dataset: { fila: 'ing', i: '0', k: 'cantidad' }, value: '7' });
  assert.strictEqual(cambio.ingredientes[0].cantidad, '7');
  assert.strictEqual(b.ingredientes[0].cantidad, '5');
  const p = P.editor.aPayload(cambio);
  assert.strictEqual(p.ingredientes[0].cantidad, 7);
  assert.deepStrictEqual(plano(p.costosIndirectos.minorista), [{ concepto: 'Mano de obra', importe: 2 }]);
  assert.deepStrictEqual(plano(p.costosIndirectos.mayorista)[1], { concepto: 'Flete', importe: 0.5 });
  assert.strictEqual(p.rindeKg, 10);
  assert.ok(!('id' in p) && !('actualizado' in p));
});

test('errores de API: 409 de versión vs 409 de negocio, 503 de SIGA', () => {
  const { api } = cargar();
  const err = (status, message) => Object.assign(new Error(message), { status });
  const version = err(409, 'Otro usuario lo modificó; recargá y volvé a intentar');
  assert.ok(api.esConflictoVersion(version));
  assert.match(api.mensaje(version), /cambió mientras la editabas/);
  const codigos = err(409, 'La usan los códigos 4000; sacalos antes de borrarla');
  assert.ok(!api.esConflictoVersion(codigos));
  assert.match(api.mensaje(codigos), /4000/);
  assert.match(api.mensaje(err(503, 'SIGA no responde; no se guardó nada.')), /^SIGA no disponible/);
});

test('modal de importación: avisa de envases y arma el diff; aplica solo al confirmar', () => {
  const js = leer('public/js/prod2_import_modal.js');
  assert.match(js, /envases, tapas y etiquetas/);
  for (const t of ['Nuevos', 'Quitados', 'Cambiados']) assert.ok(js.includes(`'${t}'`), t);
  assert.match(js, /api\.importarSiga\(ctx\.idReceta/);
  assert.match(js, /ctx\.idReceta === NUEVA/);
  assert.match(js, /aplicarImportacion\(ctx\.idReceta, res\.pluOrigen, ctx\.actualizado\)/);
  assert.match(js, /esConflictoVersion/);
  assert.match(js, /showModal\(\)/);
  assert.match(js, /ctx\.opener\.focus\(\)/);
});

// ── Etapa 2: nombres de producto y apartado Códigos ──────────────────────────────────────────────
test('nombres: nombres[plu] manda sobre fuentes[plu].nombre; null → sin nombre ("—")', () => {
  const P = cargar();
  const r = { ...RECETA, nombres: { 100: 'Avena', 200: null }, fuentes: { 100: { fuente: 'reventa', nombre: 'Otro' }, 200: null } };
  const costos = P.costeo.costosDeReceta(r);
  assert.strictEqual(costos.get('100').nombre, 'Avena');
  assert.strictEqual(costos.get('200').nombre, null);
  const sinNombres = P.costeo.costosDeReceta({ ...RECETA, fuentes: { 100: { fuente: 'siga', nombre: 'Fallback' }, 200: null } });
  assert.strictEqual(sinNombres.get('100').nombre, 'Fallback');
  const editor = leer('public/js/prod2_receta_editor.js');
  assert.match(editor, /\['Producto'\]/);
  assert.doesNotMatch(editor, /nombres \? /, 'la columna Producto es incondicional');
});

test('pestaña Códigos: registrada en el editor, montada por el controlador y con diálogo propio', () => {
  const editor = leer('public/js/prod2_receta_editor.js');
  assert.match(editor, /id: 'codigos', texto: 'Códigos'/);
  assert.match(editor, /id="p2Codigos"/);
  const recetas = leer('public/js/prod2_recetas.js');
  assert.match(recetas, /est\.tab === 'codigos'\) P\.codigos\.montar\(/);
  assert.match(recetas, /P\.codigos\.iniciar\(\)/);
  assert.match(html, /<dialog id="dlgProd2Cod"[^>]*aria-labelledby="p2CodTitulo"/);
  const dlg = leer('public/js/prod2_codigos_dialogo.js');
  assert.match(dlg, /showModal\(\)/);
  assert.match(dlg, /opener\.focus\(\)/);
});

test('API de códigos: rutas, verbos y mensaje de 409 propio', () => {
  const api = leer('public/js/prod2_api.js');
  assert.match(api, /BASE_COD = '\/api\/precios\/prod2\/codigos'/);
  for (const r of ['candidatos/', 'insumos-masivo', '?dueno=', '?actualizado=']) assert.ok(api.includes(r), r);
  const back = leer('routes/rutas_prod2_codigos.js');
  for (const r of ['candidatos/:plu', 'insumos-masivo', 'router.delete', 'router.put']) assert.ok(back.includes(r), r);
  const { api: a } = cargar();
  const version = Object.assign(new Error('Otro usuario lo modificó (PLU 500); recargá y volvé a intentar'), { status: 409 });
  assert.match(a.mensajeCodigo(version), /código cambió/);
  assert.match(a.mensajeCodigo(Object.assign(new Error('x'), { status: 503 })), /^SIGA no disponible/);
});

const plano = x => JSON.parse(JSON.stringify(x)); // los objetos del vm tienen otros prototipos
const P_canal = () => cargar().canal;
const COD = {
  plu: '500', actualizado: 'T1', dueno: { tipo: 'receta', id: 'r1' }, kgMP: 0.5, tipo: 'minorista', margenPct: 12,
  insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }],
};
const BULTO = { plu: '800', actualizado: 'T2', tipo: 'mayorista', dueno: COD.dueno, kgMP: null, margenPct: null, insumos: [], variante: { deMinorista: '500', tipo: 'bulto', unidades: 6 } };

test('códigos: agrupa variantes bajo su minorista (huérfanas quedan sueltas) sin mutar', () => {
  const { codModelo: M } = cargar();
  const lista = [BULTO, { ...COD, plu: '700', tipo: 'mayorista' }, COD, { ...BULTO, plu: '900', variante: { deMinorista: '999', tipo: 'pack', unidades: 2 } }];
  const copia = JSON.stringify(lista);
  const g = M.agrupar(lista);
  assert.deepStrictEqual(plano(g.map(f => `${f.c.plu}:${f.nivel}`)), ['500:0', '800:1', '700:0', '900:0']);
  assert.strictEqual(JSON.stringify(lista), copia);
  assert.deepStrictEqual([COD, BULTO].map(c => M.etiquetaTipo(c)), ['minorista', 'bulto']);
  assert.strictEqual(M.etiquetaTipo({ tipo: 'mayorista' }), 'mayorista exclusivo');
});

test('códigos: payload de alta/edición preserva el margen, no lo expone y usa la receta como dueño', () => {
  const { codModelo: M } = cargar();
  const b = M.aBorrador({ ...COD });
  assert.strictEqual(b.kgMP, '0.5');
  const edit = M.aPayload(b, { tipo: 'receta', id: 'r1' });
  assert.deepStrictEqual(plano(edit), { plu: '500', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }], margenPct: 12, actualizado: 'T1', tipo: 'minorista', dueno: COD.dueno, kgMP: 0.5 });
  const alta = M.aPayload(M.aBorrador({}), { tipo: 'receta', id: 'r9' });
  assert.ok(!('actualizado' in alta));
  assert.deepStrictEqual(plano(alta.dueno), { tipo: 'receta', id: 'r9' });
  assert.strictEqual(alta.margenPct, null);
  assert.deepStrictEqual(plano(M.aPayload(M.aBorrador({}), { tipo: 'familia', id: 'f9' }).dueno), { tipo: 'familia', id: 'f9' }, 'el dueño puede ser una familia');
  const v = M.aPayload(M.aBorrador(BULTO), { tipo: 'receta', id: 'r1' });
  assert.deepStrictEqual(plano(v.variante), BULTO.variante);
  assert.ok(!('dueno' in v) && !('kgMP' in v));
  const form = leer('public/js/prod2_codigos_form.js').replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(form, /margen/i, 'el formulario no tiene campo de margen');
});

test('códigos: validaciones de cliente (PLU, kg > 0, cantidades > 0, unidades > 0)', () => {
  const { codModelo: M } = cargar();
  const ok = M.aBorrador(COD);
  assert.deepStrictEqual(plano(M.validar(ok)), []);
  assert.match(M.validar({ ...ok, plu: '12a' })[0], /PLU/);
  assert.match(M.validar({ ...ok, kgMP: '0' })[0], /kg/);
  assert.match(M.validar({ ...ok, kgMP: '' })[0], /kg/);
  assert.match(M.validar({ ...ok, insumos: [{ plu: '301', cantidad: '0', rol: 'tapa' }] })[0], /cantidad/);
  assert.match(M.validar({ ...ok, insumos: [{ plu: 'x', cantidad: '1', rol: 'tapa' }] })[0], /PLU/);
  assert.deepStrictEqual(plano(M.validar(M.aBorrador(BULTO))), [], 'una variante no pide kg');
  assert.strictEqual(M.validarVariante({ plu: '800', unidades: '6' }), null);
  for (const u of ['0.5', '0,5', '1.5', 0.5]) assert.strictEqual(M.validarVariante({ plu: '800', unidades: u }), null, String(u));
  for (const u of ['0', '-1', '-0,5', '', 'a']) assert.match(M.validarVariante({ plu: '800', unidades: u }), /número mayor a 0/);
  assert.strictEqual(M.payloadVariante({ plu: '1', tipo: 'pack', unidades: '0,5', deMinorista: '2' }).variante.unidades, 0.5);
  assert.strictEqual(M.payloadVariante({ plu: '1', tipo: 'pack', unidades: 0.5, deMinorista: '2' }).variante.unidades, 0.5);
  const { ui } = cargar();
  assert.strictEqual(ui.cant(0.5), '0,5');
  assert.strictEqual(ui.cant(12), '12');
  const form = leer('public/js/prod2_codigos_variantes.js');
  assert.match(form, /id="p2VarUni"[^>]*inputmode="decimal"/);
  assert.doesNotMatch(form, /id="p2VarUni"[^>]*min="1"/);
  assert.match(M.validarVariante({ plu: 'x', unidades: '2' }), /PLU/);
});

test('bulto/pack: payload de variante y candidatos con "ya cargado" deshabilitado', () => {
  const { codModelo: M } = cargar();
  assert.deepStrictEqual(plano(M.payloadVariante({ plu: ' 800 ', tipo: 'bulto', unidades: '6', deMinorista: '500' })),
    { plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto', unidades: 6 }, insumos: [] });
  const js = leer('public/js/prod2_codigos_variantes.js');
  assert.match(js, /yaCargado/);
  assert.match(js, /Ya cargado/);
  assert.match(js, /candidatos\(o\.minorista\.plu\)/);
  assert.match(js, /Agregar a mano/);
});

test('insumos masivo: payload con versiones, confirmación y 409 → recarga', () => {
  const { codModelo: M } = cargar();
  const p = M.payloadMasivo([COD, BULTO], [{ plu: ' 302 ', cantidad: '2', rol: 'tapa' }], 'agregar');
  assert.deepStrictEqual(plano(p), { plus: ['500', '800'], insumos: [{ plu: '302', cantidad: 2, rol: 'tapa' }], modo: 'agregar', expectedActualizados: { 500: 'T1', 800: 'T2' } });
  assert.match(M.errorFilas([{ plu: '', cantidad: '1', rol: 'tapa' }]), /PLU/);
  const js = leer('public/js/prod2_codigos_masivo.js');
  assert.match(js, /Confirmar y aplicar/);
  assert.match(js, /codigos\.length/);
  assert.match(js, /esConflictoVersion/);
  assert.match(leer('public/js/prod2_codigos.js'), /alConflicto/);
});

test('vista de códigos: costeo con "Sin costo", variante en kg de receta, tabla accesible', () => {
  const { codVista: V } = cargar();
  const costeo = { base: { tipo: 'mp', cantidad: 0.5, costoUnit: 7, importe: 3.5 }, lineas: [{ plu: '301', cantidad: 1, rol: 'envase', costoUnit: null, importe: null }], faltantes: ['301'], costo: null };
  const c = { ...COD, nombre: 'Granola', costeo, fuente: { tipo: 'receta', id: 'r1', costoKg: 7 }, nombres: { 301: 'Frasco' }, fuentes: {} };
  const v = { ...BULTO, nombre: null, costeo: { ...costeo, base: { tipo: 'mp', cantidad: 0.5, costoUnit: 7, importe: 3.5 } }, fuente: { tipo: 'receta', id: 'r1', costoKg: 7 }, nombres: {}, fuentes: {} };
  const est = { cargando: false, error: null, lista: [v, c], seleccion: ['500'], expandidos: ['500'], abiertos: [], mensaje: null, sucio: false };
  const h = V.html(est);
  assert.match(h, /Sin costo/);
  assert.match(h, /6 kg de receta · vinculado a 500/);
  assert.match(h, /Receta \(kg usados\)/);
  assert.match(h, /Frasco/);
  assert.match(h, /scope="col"/);
  assert.match(h, /data-cod-sel="500" checked/);
  assert.ok(h.indexOf('data-plu="500"') < h.indexOf('data-plu="800"'), 'la variante va después de su minorista');
  assert.match(h, /Aplicar juego de insumos…\s*\(1\)/);
  assert.match(V.html({ ...est, lista: [], seleccion: [] }), /todavía no tiene códigos/);
  assert.match(V.html({ ...est, lista: [], error: 'boom' }), /role="alert"[^>]*>boom/);
  assert.match(V.html({ ...est, lista: [], error: null, cargando: true }), /Cargando códigos/);
  assert.match(V.htmlSinGuardar(), /Guardá la receta/);
});

// ── Etapa 3: familias (solo envasado) ────────────────────────────────────────────────────────────
const FAMILIA = {
  id: 'f1', actualizado: 'F1', nombre: 'Frutos secos', pluBase: '900', costoBaseManual: null,
  costosEnvasado: { minorista: [{ concepto: 'Maquinaria', importe: 50 }, { concepto: 'Mano de obra', importe: 100 }], mayorista: [{ concepto: 'Mano de obra', importe: 80 }] },
  costeo: { costoBaseKg: 1000, fuenteBase: 'fraccionado', envasadoKg: 150, envasadoKgMayorista: 80, costoKg: 1150, costoKgMayorista: 1080, faltantes: [] },
  fuentes: { 900: { costo: 1000, fuente: 'fraccionado', porActualizar: false, nombre: 'Almendra granel' } }, nombres: { 900: 'Almendra granel' },
};

test('familias: shell con selector Con receta | Solo envasado, lista, scripts y rutas', () => {
  assert.match(html, /role="tablist" aria-label="Tipo de producto"/);
  assert.match(html, /id="p2Modo-recetas"[^>]*aria-selected="true"/);
  assert.match(html, /id="p2Modo-familias"[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*>Solo envasado \(familias\)/);
  assert.match(html, /<label for="p2FamFiltro"/);
  assert.match(html, /id="p2SecFamilias"[^>]*class="hidden"/);
  assert.match(html, />Nueva familia</);
  const js = leer('public/js/prod2_familias.js');
  assert.match(js, /P\.modoFamilias/);
  assert.match(js, /ArrowRight/);
  assert.match(leer('public/js/prod2_recetas.js'), /if \(P\.modoFamilias\) return;/);
});

test('API de familias: rutas, verbos y mensajes (409 de versión, 409 con códigos, 503)', () => {
  const api = leer('public/js/prod2_api.js');
  assert.match(api, /BASE_FAM = '\/api\/precios\/prod2\/familias'/);
  const back = leer('routes/rutas_prod2_familias.js');
  for (const r of ['router.get(BASE', 'router.post(BASE', 'router.put(', 'router.delete(']) assert.ok(back.includes(r), r);
  const { api: a } = cargar();
  const err = (status, message) => Object.assign(new Error(message), { status });
  assert.match(a.mensajeFamilia(err(409, 'Otro usuario la modificó; recargá y volvé a intentar')), /familia cambió/);
  assert.strictEqual(a.mensajeFamilia(err(409, 'La usan los códigos 600; sacalos antes de borrarla')), 'La usan los códigos 600; sacalos antes de borrarla');
  assert.match(a.mensajeFamilia(err(503, 'timeout')), /^SIGA no disponible: timeout/);
  assert.strictEqual(a.esConflictoVersion(err(409, 'La usan los códigos 600; sacalos antes de borrarla')), false);
  assert.strictEqual(typeof a.familias.eliminar, 'function');
});

test('familia: borrador inmutable, ida y vuelta y payload (manual vacío = null, envasado vacío = 0)', () => {
  const { famModelo: M } = cargar();
  const b = M.aBorrador(FAMILIA);
  assert.strictEqual(b.pluBase, '900');
  assert.strictEqual(b.costoBaseManual, '');
  assert.strictEqual(b.costosEnvasado.minorista[1].importe, '100');
  const cambio = { ...b, costosEnvasado: P_canal().cambiar(b.costosEnvasado, 'minorista', 1, 'importe', '12') };
  assert.strictEqual(cambio.costosEnvasado.minorista[1].importe, '12');
  assert.strictEqual(b.costosEnvasado.minorista[1].importe, '100');
  assert.strictEqual(M.aplicarCambio(b, { dataset: { fcampo: 'nombre' }, value: 'X' }).nombre, 'X');
  const p = plano(M.aPayload({ ...cambio, nombre: ' Frutos ', pluBase: ' 900 ', costosEnvasado: { ...cambio.costosEnvasado, mayorista: [{ concepto: ' Flete ', importe: '' }] } }));
  assert.deepStrictEqual(p, { nombre: 'Frutos', pluBase: '900', costoBaseManual: null, costosEnvasado: { minorista: [{ concepto: 'Maquinaria', importe: 50 }, { concepto: 'Mano de obra', importe: 12 }], mayorista: [{ concepto: 'Flete', importe: 0 }] }, actualizado: 'F1' });
  assert.strictEqual(M.aPayload({ ...b, costoBaseManual: '0' }).costoBaseManual, 0);
  assert.ok(!('actualizado' in M.aPayload(M.aBorrador({ nombre: 'n', pluBase: '1' }))));
});

test('familia: validaciones de cliente (nombre, PLU numérico, costos >= 0)', () => {
  const { famModelo: M } = cargar();
  const ok = M.aBorrador(FAMILIA);
  assert.deepStrictEqual(plano(M.validar(ok)), []);
  assert.match(M.validar({ ...ok, nombre: '  ' })[0], /nombre/);
  assert.match(M.validar({ ...ok, pluBase: '9a' })[0], /PLU/);
  assert.match(M.validar({ ...ok, pluBase: '' })[0], /PLU/);
  assert.match(M.validar({ ...ok, costoBaseManual: '-1' })[0], /manual/);
  assert.match(M.validar({ ...ok, costoBaseManual: 'x' })[0], /manual/);
  assert.deepStrictEqual(plano(M.validar({ ...ok, costoBaseManual: '0' })), []);
  assert.match(M.validar({ ...ok, costosEnvasado: { ...ok.costosEnvasado, minorista: [{ concepto: 'Luz', importe: '-2' }] } })[0], /Envasado · Minorista · Luz/);
  assert.strictEqual(M.validar({ ...ok, nombre: '', pluBase: 'x', costoBaseManual: '-1' }).length, 3);
});

test('familia: costo local = costo base + suma de envasado; manual pisa a las fuentes; sin base = faltante', () => {
  const { famModelo: M } = cargar();
  const b = M.aBorrador(FAMILIA);
  const fuente = M.fuenteBase(FAMILIA, b.pluBase);
  assert.deepStrictEqual(plano(fuente), { costo: 1000, fuente: 'fraccionado' });
  assert.deepStrictEqual(plano(M.calcular(b, fuente)), { costoBaseKg: 1000, fuenteBase: 'fraccionado', envasadoKg: 150, envasadoKgMayorista: 80, costoKg: 1150, costoKgMayorista: 1080, faltantes: [] }); // igual que test/prod2_familias
  const manual = M.calcular({ ...b, costoBaseManual: '800' }, fuente);
  assert.deepStrictEqual(plano(manual), { costoBaseKg: 800, fuenteBase: 'manual', envasadoKg: 150, envasadoKgMayorista: 80, costoKg: 950, costoKgMayorista: 880, faltantes: [] });
  const sin = M.calcular(b, null);
  assert.strictEqual(sin.costoKg, null);
  assert.deepStrictEqual(plano(sin.faltantes), ['900']);
  assert.strictEqual(M.calcular({ ...b, costoBaseManual: '0' }, null).costoKg, 150);
  assert.strictEqual(M.calcular({ ...b, costoBaseManual: '0' }, null).costoKgMayorista, 80);
  assert.strictEqual(M.fuenteBase(FAMILIA, '901'), null, 'con otro PLU el costo se valúa al guardar');
  assert.strictEqual(M.nombreBase(FAMILIA, '900'), 'Almendra granel');
  assert.strictEqual(M.nombreBase(FAMILIA, '901'), null);
  const sinFuentes = { ...FAMILIA, fuentes: undefined, nombres: undefined };
  assert.deepStrictEqual(plano(M.fuenteBase(sinFuentes, '900')), { costo: 1000, fuente: 'fraccionado' }, 'fallback con el costeo de la lista');
  assert.strictEqual(M.fuenteBase({ ...sinFuentes, costeo: { costoBaseKg: 800, fuenteBase: 'manual' } }, '900'), null);
});

test('editor de familia: pestañas accesibles, resumen y aviso de costo base faltante', () => {
  const P = cargar();
  const E = P.famEditor;
  const borrador = P.famModelo.aBorrador(FAMILIA);
  const h = E.html({ borrador, detalle: FAMILIA, tab: 'familia', mensaje: null, guardando: false });
  assert.match(h, /role="tab" id="p2f-tab-familia"[^>]*aria-selected="true"[^>]*tabindex="0"/);
  assert.match(h, /id="p2f-tab-codigos"[^>]*aria-selected="false"[^>]*tabindex="-1"/);
  assert.match(h, /<label for="p2f-plu"/);
  assert.match(h, /<label for="p2f-manual"/);
  assert.match(h, /data-cc="minorista" data-i="1" data-k="importe"/);
  assert.match(h, /data-cc-accion="agregar" data-canal="mayorista"/);
  assert.match(h, /<h4 id="p2f-env-t-mayorista"[^>]*>Mayorista<\/h4>/);
  assert.match(h, /data-fcalc="resumen"/);
  assert.match(h, /Almendra granel/);
  const cod = E.html({ borrador, detalle: FAMILIA, tab: 'codigos', mensaje: { tipo: 'ok', texto: 'ok' }, guardando: true });
  assert.match(cod, /<div id="p2Codigos"><\/div>/);
  assert.match(cod, /data-faccion="guardar" disabled>Guardando…/);
  const nodos = {};
  const nodo = clave => (nodos[clave] = { dataset: { fcalc: clave }, innerHTML: '', textContent: '' });
  const root = { querySelectorAll: () => ['resumen', 'base', 'desglose', 'nombre'].map(nodo), querySelector: () => null };
  E.pintarCalculos(root, { borrador: { ...borrador, costoBaseManual: '800' }, detalle: FAMILIA });
  assert.match(nodos.base.innerHTML, /fuente: <b[^>]*>manual/);
  assert.match(nodos.resumen.innerHTML, /950/);
  assert.match(nodos.resumen.innerHTML, /880/);
  assert.match(nodos.desglose.innerHTML, /= Costo real por kg/);
  assert.strictEqual(nodos.nombre.textContent, 'Almendra granel');
  E.pintarCalculos(root, { borrador: { ...borrador, pluBase: '555' }, detalle: FAMILIA });
  assert.match(nodos.base.innerHTML, /Sin costo base/);
  assert.match(nodos.resumen.innerHTML, /Falta costo base de: 555/);
  assert.strictEqual(nodos.nombre.textContent, '');
});

test('códigos de familia: el controlador usa dueño {tipo,id}; la vista dice familia y materia prima', () => {
  const ctl = leer('public/js/prod2_codigos.js');
  assert.match(ctl, /listar\(clave\(dueno\)\)/);
  assert.doesNotMatch(ctl, /recetaId/);
  assert.match(leer('public/js/prod2_familias.js'), /P\.codigos\.montar\(\{ tipo: 'familia'/);
  const { codVista: V } = cargar();
  const costeo = { base: { tipo: 'mp', cantidad: 0.5, costoUnit: 1150, importe: 575 }, lineas: [], faltantes: [], costo: 575 };
  const c = { ...COD, dueno: { tipo: 'familia', id: 'f1' }, nombre: 'Almendra 500g', costeo, fuente: { tipo: 'familia', id: 'f1', costoKg: 1150 }, nombres: {}, fuentes: {} };
  const est = { cargando: false, error: null, lista: [c], seleccion: [], expandidos: ['500'], abiertos: [], mensaje: null, sucio: false, dueno: { tipo: 'familia', id: 'f1' } };
  const h = V.html(est);
  assert.match(h, /Códigos de la familia/);
  assert.match(h, /Kg de materia prima/);
  assert.match(h, /Familia · \$ 1150\/kg/);
  assert.match(h, /Materia prima \(kg usados\)/);
  assert.match(V.html({ ...est, lista: [], expandidos: [] }), /La familia todavía no tiene códigos/);
  assert.match(V.html({ ...est, sucio: true }), /La familia tiene cambios sin guardar/);
  assert.match(V.htmlSinGuardar('familia'), /Guardá la familia/);
  assert.match(leer('public/js/prod2_codigos_form.js'), /Kg de materia prima usados/);
});

// ── Etapa 4: vista general, tolerancia y badge ───────────────────────────────────────────────────
const GEN = {
  plu: '500', nombre: 'Granola 500g', dueno: { tipo: 'receta', id: 'r1', nombre: 'Granola' }, tipo: 'minorista', variante: null,
  costo: 100, fuente: { tipo: 'receta', id: 'r1', costoKg: 200 }, margenPct: 20, precioVenta: 145.2, conIva: true, precioSiga: 140,
  estado: 'a-revisar', motivos: [{ tipo: 'costo-plu', plu: '123', antes: 100, ahora: 105.2, variacionPct: 5.2 }, { tipo: 'sin-validar' }],
  validado: { fecha: '2026-11-20T10:00:00.000Z', precio: 140 }, actualizado: 'T9',
};
const GEN_BULTO = { ...GEN, plu: '800', nombre: 'Granola x6', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto', unidades: 6 }, conIva: false, margenPct: null, precioVenta: null, precioSiga: null, estado: 'sin-margen', motivos: [], validado: null };
const GEN_OK = { ...GEN, plu: '900', nombre: 'Avena', dueno: { tipo: 'familia', id: 'f1', nombre: 'Frutos' }, estado: 'ok', motivos: [], precioSiga: 150 };

test('general: motivos legibles, estados y tipos', () => {
  const { genModelo: M } = cargar();
  assert.strictEqual(M.textoMotivo(GEN.motivos[0]), 'Costo de 123 subió 5,2 % (de 100 a 105,2)');
  assert.match(M.textoMotivo({ tipo: 'costo-plu', plu: '1', antes: 10, ahora: 9, variacionPct: -10 }), /bajó 10 %/);
  assert.match(M.textoMotivo({ tipo: 'sin-validar' }), /^Sin validar/);
  assert.strictEqual(M.textoMotivo({ tipo: 'falta-costo', plus: ['456', '457'] }), 'Falta costo de 456, 457');
  assert.strictEqual(M.textoMotivo({ tipo: 'fuente', plu: '789', antes: 'reventa', ahora: 'siga' }), 'Cambió la fuente de 789 (de reventa a siga)');
  assert.match(M.textoMotivo({ tipo: 'componentes', nuevos: ['1'], quitados: [{ plu: '2' }] }), /nuevos: 1; quitados: 2/);
  assert.match(M.textoMotivo({ tipo: 'por-actualizar', plu: '3' }), /3 está por actualizar/);
  assert.match(M.textoMotivo({ tipo: 'costo', antes: 5, ahora: 6, variacionPct: 20 }), /subió 20 %/);
  assert.deepStrictEqual(['a-revisar', 'sin-margen', 'ok'].map(e => M.estadoInfo(e).texto), ['A revisar', 'Sin margen', 'OK']);
  const pack = { ...GEN_BULTO, variante: { ...GEN_BULTO.variante, tipo: 'pack' } };
  assert.deepStrictEqual([GEN, GEN_BULTO, pack, { ...GEN, tipo: 'mayorista' }].map(M.tipoTexto),
    ['Minorista', 'bulto · 6 kg · de 500', 'pack · 6 kg · de 500', 'Mayorista exclusivo']);
  assert.strictEqual(M.tipoClave(GEN_BULTO), 'bulto');
});

test('general: precio en vivo con la fórmula del backend y validación de margen/tolerancia', () => {
  const { genModelo: M } = cargar();
  assert.strictEqual(M.precioVivo(GEN, '20', 21), 145.2); // 100 × 1,2 × 1,21
  assert.strictEqual(M.precioVivo({ ...GEN, conIva: false }, '20,5', 21), 120.5);
  assert.strictEqual(M.precioVivo(GEN, '', 21), null);
  assert.strictEqual(M.precioVivo(GEN, '-100', 21), null);
  assert.strictEqual(M.precioVivo({ ...GEN, costo: null }, '10', 21), null);
  assert.deepStrictEqual(plano(M.parsearMargen(' ')), { ok: true, valor: null });
  assert.deepStrictEqual(plano(M.parsearMargen('-50')), { ok: true, valor: -50 });
  for (const mal of ['-100', 'x', '-200']) assert.strictEqual(M.parsearMargen(mal).ok, false, mal);
  assert.deepStrictEqual(['0', '100', '3,5'].map(t => M.parsearTolerancia(t).valor), [0, 100, 3.5]);
  for (const mal of ['', '-1', '101', 'a']) assert.strictEqual(M.parsearTolerancia(mal).ok, false, mal);
  assert.deepStrictEqual(plano(M.diferencia(145.2, 140)), { abs: 5.2, pct: 3.71 });
  assert.strictEqual(M.diferencia(null, 140), null);
});

test('general: filtros, orden con vacíos al final, conteos y opciones de dueño sin mutar', () => {
  const { genModelo: M } = cargar();
  const lista = [GEN_BULTO, GEN_OK, GEN];
  const copia = JSON.stringify(lista);
  const plus = l => plano(l.map(c => c.plu));
  assert.deepStrictEqual(plus(M.filtrar(lista, { texto: 'GRANOLA' })), ['800', '500']);
  assert.deepStrictEqual(plus(M.filtrar(lista, { texto: '900' })), ['900']);
  assert.deepStrictEqual(plus(M.filtrar(lista, { tipo: 'bulto' })), ['800']);
  assert.deepStrictEqual(plus(M.filtrar(lista, { dueno: 'familia:f1' })), ['900']);
  assert.deepStrictEqual(plus(M.filtrar(lista, { estado: 'a-revisar' })), ['500']);
  assert.deepStrictEqual(plus(M.ordenar(lista, { col: 'estado', dir: 'asc' })), ['500', '800', '900']);
  assert.deepStrictEqual(plus(M.ordenar(lista, { col: 'precio', dir: 'asc' })), ['500', '900', '800'], 'precios iguales: desempata por PLU; sin precio al final');
  assert.deepStrictEqual(plus(M.ordenar(lista, { col: 'precio', dir: 'desc' })), ['500', '900', '800']);
  assert.deepStrictEqual(plus(M.ordenar(lista, { col: 'plu', dir: 'desc' })), ['900', '800', '500']);
  assert.deepStrictEqual(plano(M.contar(lista)), { total: 3, aRevisar: 1, sinMargen: 1, ok: 1 });
  assert.deepStrictEqual(plano(M.opcionesDueno(lista).map(o => o.clave)), ['familia:f1', 'receta:r1']);
  assert.strictEqual(JSON.stringify(lista), copia);
});

test('general: tabla accesible con aria-sort, margen editable, c/IVA s/IVA, motivos y estados de carga/vacío/error', () => {
  const { genVista: V } = cargar();
  const est = { cargando: false, error: null, codigos: [GEN, GEN_BULTO], filtro: {}, orden: { col: 'precio', dir: 'desc' }, expandidos: ['500'], filaEst: { 500: { tipo: 'ok', texto: 'Guardado' } }, ocupado: [] };
  const h = V.tabla(est, est.codigos);
  assert.match(h, /<th scope="col" aria-sort="descending"[^>]*><button[^>]*data-gen-orden="precio"/);
  assert.match(h, /aria-sort="none"/);
  assert.match(h, /<label for="p2g-m-500" class="sr-only">/);
  assert.match(h, /data-gen-margen="500"[^>]*value="20"/);
  assert.match(h, /data-gen-margen="800"[^>]*value=""/);
  assert.match(h, /c\/IVA/);
  assert.match(h, /s\/IVA/);
  assert.match(h, /Costo de 123 subió 5,2 % \(de 100 a 105,2\)/);
  assert.match(h, /aria-expanded="true" aria-controls="p2g-det-500"/);
  assert.match(h, /bulto · 6 kg · de 500/);
  assert.match(h, /Receta · Granola/);
  assert.match(h, /Guardado/);
  assert.match(h, /data-gen-validar="800"[^>]*disabled/, 'sin margen no se puede validar');
  assert.match(h, /data-gen-igualar="800"[^>]*disabled/, 'sin precio SIGA no se puede igualar');
  assert.match(h, /Precio validado: \$ 140 · precio actual: \$ 145.2/);
  assert.match(V.tabla({ ...est, cargando: true }, []), /Cargando códigos/);
  assert.match(V.tabla({ ...est, error: 'boom' }, []), /role="alert"[^>]*>boom[\s\S]*data-gen-reintentar/);
  assert.match(V.tabla({ ...est, codigos: [] }, []), /Todavía no hay códigos/);
  assert.match(V.tabla(est, []), /Ningún código coincide/);
  assert.match(V.cuenta({ total: 3, aRevisar: 1, sinMargen: 1, ok: 1 }, 2), /3 códigos · <b[^>]*>1 a revisar<\/b> · 1 sin margen · 1 OK · mostrando 2/);
  const c = V.cascara({ filtro: { texto: '', tipo: '', dueno: '', estado: '' }, tolerancia: 3 });
  assert.match(c, /<label for="p2g-tol"[^>]*>Tolerancia de cambio de costo/);
  assert.match(c, /<label for="p2g-texto"/);
  assert.match(c, /borra su validación/);
});

test('general: precio vivo repinta solo precio y diferencia', () => {
  const { genVista: V } = cargar();
  const nodos = { precio: { textContent: '' }, dif: { textContent: '' } };
  const raiz = { querySelector: s => (s.includes('precio') ? nodos.precio : nodos.dif) };
  V.pintarVivo(raiz, GEN, '30', 21);
  assert.strictEqual(nodos.precio.textContent, '$ 157.3');
  assert.match(nodos.dif.textContent, /^\+17,3 \(\+12,36 %\)$/);
  V.pintarVivo(raiz, GEN, '', 21);
  assert.strictEqual(nodos.precio.textContent, '—');
});

test('general: controlador con confirmaciones, 409 → recarga y modo general en el selector', () => {
  const js = leer('public/js/prod2_general.js');
  assert.match(js, /una sola vez/);
  assert.match(js, /Después el margen queda fijo/);
  assert.match(js, /AVISO_VALIDAR/);
  assert.match(js, /Precio validado: .*Precio nuevo:/);
  assert.match(js, /esConflictoVersion/);
  assert.match(js, /ev\.key === 'Enter'/);
  assert.match(js, /Escape/);
  assert.match(js, /guardarConfig\(t\.valor\)/);
  const fam = leer('public/js/prod2_familias.js');
  assert.match(fam, /MODOS = \['recetas', 'familias', 'general'\]/);
  assert.match(fam, /P\.general\.abrir\(\)/);
  assert.match(html, /id="p2Modo-general"[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*>Vista general/);
  assert.match(html, /<section id="p2General" role="tabpanel" aria-labelledby="p2Modo-general" class="hidden /);
  assert.match(html, /<div id="p2Maestro" class="grid /);
});

test('API general: rutas, verbos y payloads; el badge se refresca tras escribir', () => {
  const api = leer('public/js/prod2_api.js');
  assert.match(api, /BASE_GEN = '\/api\/precios\/prod2'/);
  for (const r of ["'/general'", "'/alertas'", '/margen', '/igualar-siga', '/validar', "'/config'"]) assert.ok(api.includes(r), r);
  assert.match(api, /method: 'PUT', body: \{ margenPct, actualizado \}/);
  assert.match(api, /method !== 'GET' && P\.badge/);
  const back = leer('routes/rutas_prod2_general.js');
  for (const r of ['/codigos/:plu/margen', '/codigos/:plu/igualar-siga', '/codigos/:plu/validar', '/config', '/general', '/alertas']) assert.ok(back.includes(r), r);
});

test('badge: aRevisar > 0 lo muestra, 0 lo oculta y una falla de red lo deja sin badge', async () => {
  let respuesta = { aRevisar: 3 };
  const nodo = { textContent: '', title: '', oculto: true, classList: { toggle: (_c, oculto) => { nodo.oculto = oculto; } } };
  const ctx = { window: {}, document: { getElementById: () => nodo, querySelector: () => null } };
  ctx.window.Prod2 = { api: { general: { alertas: async () => { if (respuesta instanceof Error) throw respuesta; return respuesta; } } } };
  vm.createContext(ctx);
  vm.runInContext(leer('public/js/prod2_general_badge.js'), ctx);
  const { badge } = ctx.window.Prod2;
  await badge.refrescar();
  assert.deepStrictEqual([nodo.textContent, nodo.oculto, nodo.title], ['3', false, '3 códigos a revisar']);
  respuesta = { aRevisar: 1 };
  await badge.refrescar();
  assert.strictEqual(nodo.title, '1 código a revisar');
  respuesta = { aRevisar: 0 };
  await badge.refrescar();
  assert.strictEqual(nodo.oculto, true);
  respuesta = { aRevisar: 5 };
  await badge.refrescar();
  respuesta = new Error('sin red');
  await badge.refrescar();
  assert.strictEqual(nodo.oculto, true);
});

test('modal de importación: columna Producto en nuevos/quitados/cambiados, "—" sin nombre; la copia nueva lleva nombres', async () => {
  const els = {};
  const get = id => (els[id] = els[id] || { id, innerHTML: '', value: '', textContent: '', dataset: {}, focus() {}, close() {}, showModal() {}, addEventListener(t, f) { (this.h = this.h || {})[t] = f; } });
  const res = {
    pluOrigen: '9', nombre: 'Mix', copia: [{ plu: '1', cantidad: 1, unidad: 'kg' }],
    diff: { nuevos: [{ plu: '1', cantidad: 1, unidad: 'kg' }], quitados: [{ plu: '2', cantidad: 2, unidad: 'kg' }], cambiados: [{ plu: '3', antes: { cantidad: 1, unidad: 'kg' }, despues: { cantidad: 2, unidad: 'kg' } }] },
    nombres: { 1: 'Avena', 2: null },
  };
  const ctx = { window: {}, document: { getElementById: get }, esc: s => String(s ?? ''), fmtMoney: n => String(n) };
  vm.createContext(ctx);
  for (const n of ['prod2_ui', 'prod2_api']) vm.runInContext(leer(`public/js/${n}.js`), ctx);
  const P = ctx.window.Prod2;
  P.api.importarSiga = async () => res;
  vm.runInContext(leer('public/js/prod2_import_modal.js'), ctx);
  let copia = null;
  P.importModal.iniciar();
  P.importModal.abrir({ idReceta: 'nueva', actualizado: null, opener: null, onCopiaNueva: c => { copia = c; } });
  get('p2ImpPlu').value = '9';
  get('dlgProd2Import').h.submit({ preventDefault() {}, target: { id: 'p2ImpForm' } });
  await new Promise(r => setImmediate(r));
  const h = get('p2ImpCuerpo').innerHTML;
  assert.strictEqual((h.match(/>Producto</g) || []).length, 3);
  assert.match(h, /<td[^>]*>Avena<\/td>/);
  assert.strictEqual((h.match(/<td[^>]*>—<\/td>/g) || []).length, 2, 'null y clave ausente → "—"');
  get('p2ImpAplicar').h.click();
  assert.deepStrictEqual(copia.nombres, { 1: 'Avena', 2: null });
  const recetas = leer('public/js/prod2_recetas.js');
  assert.match(recetas, /nombres\[i\.plu\]/);
});

const FILAS_ED = [{ plu: '301', cantidad: '1', rol: 'envase' }, { plu: '400', cantidad: '2', rol: 'otro' }];
const COMPONENTES = [
  { plu: '301', nombre: 'Envase 1L', cantidad: 1, tipo: 'envase', sugeridoInsumo: true, yaEsInsumo: true },
  { plu: '302', nombre: 'Tapa', cantidad: 1, tipo: 'tapa', sugeridoInsumo: true, yaEsInsumo: false },
  { plu: '400', nombre: 'Receta base', cantidad: 0.5, tipo: 'otro', sugeridoInsumo: false, yaEsInsumo: false },
];

test('fórmula SIGA: selección por defecto según sugeridoInsumo/yaEsInsumo y rol válido', () => {
  const { codFormula: F } = cargar();
  const f = plano(F.filasPanel(COMPONENTES));
  assert.deepStrictEqual(f.map(x => x.marcado), [true, true, false]);
  assert.deepStrictEqual(f.map(x => x.rol), ['envase', 'tapa', 'otro']);
  assert.strictEqual(f[0].yaCargado, true);
  assert.strictEqual(F.filasPanel([{ plu: 9, cantidad: 1, tipo: 'raro' }])[0].rol, 'otro');
  assert.deepStrictEqual(plano(F.filasPanel([])), []);
});

test('fórmula SIGA: merge sin duplicar, sin mutar, y quitar destildados solo si se pide', () => {
  const { codFormula: F } = cargar();
  const panel = F.filasPanel(COMPONENTES).map(x => (x.plu === '301' ? { ...x, cantidad: '3', rol: 'bolsa' } : x));
  const copia = JSON.stringify(FILAS_ED);
  const a = plano(F.aplicar(FILAS_ED, panel, false));
  assert.deepStrictEqual(a, [{ plu: '301', cantidad: '3', rol: 'bolsa' }, { plu: '400', cantidad: '2', rol: 'otro' }, { plu: '302', cantidad: '1', rol: 'tapa' }]);
  assert.strictEqual(JSON.stringify(FILAS_ED), copia);
  const b = plano(F.aplicar(FILAS_ED, panel, true));
  assert.deepStrictEqual(b.map(x => x.plu), ['301', '302'], 'el 400 destildado se quita');
  assert.strictEqual(new Set(F.aplicar(a, panel).map(x => x.plu)).size, 3, 'reaplicar no duplica');
});

test('fórmula SIGA: validación de cantidad, autodisparo y payload final de insumos', () => {
  const { codFormula: F, codModelo: M } = cargar();
  const panel = F.filasPanel(COMPONENTES);
  assert.strictEqual(F.validarPanel(panel), null);
  assert.match(F.validarPanel(panel.map(x => (x.plu === '302' ? { ...x, cantidad: '0' } : x))), /302.*mayor a 0/);
  assert.strictEqual(F.validarPanel(panel.map(x => (x.plu === '400' ? { ...x, cantidad: 'x' } : x))), null, 'destildada no se valida');
  assert.strictEqual(F.puedeAuto(false, [], '500', ''), true);
  assert.strictEqual(F.puedeAuto(true, [], '500', ''), false, 'edición no autodispara');
  assert.strictEqual(F.puedeAuto(false, FILAS_ED, '500', ''), false, 'con insumos cargados no autodispara');
  assert.strictEqual(F.puedeAuto(false, [], '5x', ''), false);
  assert.strictEqual(F.puedeAuto(false, [], '500', '500'), false, 'no repite el mismo PLU');
  const filas = F.aplicar([], panel, false);
  const p = M.aPayload({ ...M.aBorrador({}), plu: '500', kgMP: '1', insumos: filas }, { tipo: 'receta', id: 'r1' });
  assert.deepStrictEqual(plano(p.insumos), [{ plu: '301', cantidad: 1, rol: 'envase' }, { plu: '302', cantidad: 1, rol: 'tapa' }]);
});

test('fórmula SIGA: api, botón, panel accesible y estados en el fuente', () => {
  assert.ok(leer('public/js/prod2_api.js').includes('formulaSiga: plu => cod(`/formula-siga/${q(plu)}`)'));
  const form = leer('public/js/prod2_codigos_form.js');
  assert.match(form, /Traer fórmula de SIGA/);
  assert.ok(form.includes("addEventListener('blur'"));
  const js = leer('public/js/prod2_codigos_formula.js');
  for (const re of [/Usar seleccionados/, /Quitar los destildados que ya estaban/, /Sin fórmula en SIGA para este producto: cargá los insumos a mano/, /scope="col"/, /Trayendo la fórmula/, /Escape/, /ya cargado/]) assert.match(js, re);
});

// ── costos por canal (Minorista / Mayorista) ─────────────────────────────────────────────────────
test('canal: normalizar, agregar/quitar/copiar sin mutar, subtotal y payload con coma decimal', () => {
  const { canal: C } = cargar();
  const base = C.aBorrador({ minorista: [{ concepto: 'Luz', importe: 3 }], mayorista: [] });
  assert.deepStrictEqual(plano(base), { minorista: [{ concepto: 'Luz', importe: '3' }], mayorista: [] });
  assert.deepStrictEqual(plano(C.aBorrador(undefined)), { minorista: [], mayorista: [] });
  assert.deepStrictEqual(plano(C.aBorrador({ maquinaria: 5 })), { minorista: [], mayorista: [] }, 'forma vieja: listas vacías');
  const mas = C.agregar(base, 'mayorista');
  assert.strictEqual(base.mayorista.length, 0);
  assert.deepStrictEqual(plano(mas.mayorista), [{ concepto: '', importe: '' }]);
  const lleno = { ...base, mayorista: Array.from({ length: 30 }, (_, i) => ({ concepto: `c${i}`, importe: '1' })) };
  assert.strictEqual(C.agregar(lleno, 'mayorista').mayorista.length, 30);
  const editado = C.cambiar(base, 'minorista', 0, 'importe', '2,5');
  assert.strictEqual(base.minorista[0].importe, '3');
  assert.strictEqual(C.subtotal(editado.minorista), 2.5);
  assert.deepStrictEqual(plano(C.quitar(editado, 'minorista', 0).minorista), []);
  assert.strictEqual(editado.minorista.length, 1);
  const copia = C.copiar(editado, 'minorista');
  assert.deepStrictEqual(plano(copia.mayorista), plano(editado.minorista));
  assert.notStrictEqual(copia.mayorista[0], editado.minorista[0]);
  assert.deepStrictEqual(plano(C.aPayload({ minorista: [{ concepto: ' Luz ', importe: '1,5' }, { concepto: 'Otro', importe: '' }], mayorista: [] })),
    { minorista: [{ concepto: 'Luz', importe: 1.5 }, { concepto: 'Otro', importe: 0 }], mayorista: [] });
  assert.deepStrictEqual(plano(C.subtotales(copia)), { minorista: 2.5, mayorista: 2.5 });
  assert.strictEqual(C.costoCanal(null, []), null);
  assert.strictEqual(C.costoCanal(10, editado.minorista), 12.5);
});

test('canal: validación (vacío, repetido sin mayúsculas, largo, negativo, no numérico, tope de 30)', () => {
  const { canal: C } = cargar();
  const v = (min, may = []) => plano(C.validar({ minorista: min, mayorista: may }, 'Costos'));
  assert.deepStrictEqual(v([{ concepto: 'Luz', importe: '1,5' }], [{ concepto: 'Luz', importe: '' }]), []);
  assert.match(v([{ concepto: '  ', importe: '1' }])[0], /Costos · Minorista: el concepto 1 no tiene nombre/);
  assert.match(v([{ concepto: 'Luz', importe: '1' }, { concepto: ' LUZ ', importe: '1' }])[0], /repetido/);
  assert.match(v([], [{ concepto: 'x'.repeat(61), importe: '1' }])[0], /Mayorista.*supera los 60/);
  assert.match(v([{ concepto: 'Luz', importe: '-1' }])[0], /mayor o igual a 0/);
  assert.match(v([{ concepto: 'Luz', importe: 'abc' }])[0], /mayor o igual a 0/);
  assert.match(v(Array.from({ length: 31 }, (_, i) => ({ concepto: `c${i}`, importe: '1' })))[0], /máximo 30/);
  assert.deepStrictEqual(v([{ concepto: 'Luz', importe: '1' }], [{ concepto: 'Luz', importe: '1' }]), [], 'mismo nombre en canales distintos es válido');
});

test('canal: HTML accesible (labels, quitar con nombre, vacío, agregar) y repintado de subtotales', () => {
  const { canal: C } = cargar();
  const h = C.html(C.aBorrador({ minorista: [{ concepto: 'Mano de obra', importe: 2 }], mayorista: [] }), { id: 'x', titulo: 'Costos indirectos', ayuda: 'Ayuda.' });
  assert.match(h, /aria-label="Quitar concepto Mano de obra \(minorista\)"/);
  assert.match(h, /aria-label="Concepto 1 \(minorista\)"/);
  assert.match(h, /aria-label="Importe en \$\/kg del concepto 1 \(minorista\)"/);
  assert.match(h, /Sin conceptos: agregá el primero/);
  assert.match(h, /data-cc-accion="agregar" data-canal="minorista"/);
  assert.match(h, /Copiar a mayorista/);
  assert.match(h, /Copiar a minorista/);
  assert.match(h, /los códigos mayoristas y las variantes|Los códigos mayoristas y las variantes/i);
  assert.match(h, /data-cc-total="mayorista"/);
  const nodos = {};
  const root = { querySelector: s => (nodos[s] = nodos[s] || { textContent: '' }) };
  C.pintar(root, C.aBorrador({ minorista: [{ concepto: 'a', importe: '2' }], mayorista: [] }), { minorista: 12, mayorista: null });
  assert.match(nodos['[data-cc-sub="minorista"]'].textContent, /2 \/kg/);
  assert.match(nodos['[data-cc-total="minorista"]'].textContent, /12 \/kg/);
  assert.strictEqual(nodos['[data-cc-total="mayorista"]'].textContent, '—');
  assert.match(C.htmlResumen(95, 82.5), /Minorista[\s\S]*95[\s\S]*Mayorista[\s\S]*82.5/);
});

test('canal: el editor de receta y el de familia reutilizan el mismo componente y envían la forma nueva', () => {
  const P = cargar();
  const h = P.editor.html({ borrador: P.editor.aBorrador(RECETA), costos: new Map(), tab: 'costos', mensaje: null, guardando: false });
  assert.match(h, /data-cc="mayorista" data-i="1" data-k="concepto"/);
  assert.match(h, /data-calc="desglose"/);
  for (const f of ['prod2_receta_editor', 'prod2_familia_editor']) assert.match(leer(`public/js/${f}.js`), /P\.canal\.(html|enlazar)/, f);
  assert.match(leer('public/js/prod2_recetas.js'), /P\.canal\.validar\(est\.borrador\.costosIndirectos/);
  assert.match(leer('public/js/prod2_familia_modelo.js'), /P\.canal\.validar\(b\.costosEnvasado, 'Envasado'\)/);
  assert.match(html, /prod2_api\.js"><\/script>\s*<script src="\/js\/prod2_costos_canal\.js"/);
});

// ── variantes bulto/pack como desplegable del minorista ──────────────────────────────────────────
test('variantes: agrupar, contador, alternar sin mutar, expandir todo y visibilidad', () => {
  const { codModelo: M } = cargar();
  const min = { ...COD, plu: '500', variante: null, costeo: { costo: 10 } };
  const v1 = { ...COD, plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto', unidades: 6 }, costeo: { costo: null } };
  const v2 = { ...COD, plu: '801', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'pack', unidades: 3 }, costeo: { costo: 5 } };
  const lista = [v2, min, v1];
  assert.deepStrictEqual(plano(M.resumenVariantes(lista)), { 500: { total: 2, sinCosto: 1 } });
  assert.strictEqual(M.textoVariantes(2), '2 variantes');
  assert.strictEqual(M.textoVariantes(1), '1 variante');
  const ab = [];
  const con = M.alternarAbierto(ab, '500');
  assert.deepStrictEqual([ab.length, plano(con)], [0, ['500']]);
  assert.deepStrictEqual(plano(M.alternarAbierto(con, '500')), []);
  assert.deepStrictEqual(plano(M.abrirTodos(lista)), ['500']);
  const filas = M.agrupar(lista);
  assert.deepStrictEqual(plano(filas.filter(f => M.estaVisible(f, [])).map(f => f.c.plu)), ['500']);
  assert.deepStrictEqual(plano(filas.filter(f => M.estaVisible(f, ['500'])).map(f => f.c.plu)), ['500', '800', '801']);
  const suelta = M.agrupar([v1]);
  assert.ok(M.estaVisible(suelta[0], []), 'variante sin minorista en la lista queda visible');
});

test('variantes: la vista tiene botón con aria-expanded/aria-controls, contador, avisos y botones globales', () => {
  const { codVista: V } = cargar();
  const costeo = { base: { tipo: 'mp', cantidad: 1, costoUnit: 1, importe: 1 }, lineas: [], faltantes: [], costo: 10 };
  const min = { ...COD, plu: '500', variante: null, costeo, nombres: {}, fuentes: {} };
  const v1 = { ...COD, plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto', unidades: 6 }, costeo: { ...costeo, costo: null }, nombres: {}, fuentes: {} };
  const est = { cargando: false, error: null, lista: [min, v1], seleccion: ['800'], expandidos: [], abiertos: [], mensaje: null, sucio: false };
  const cerrado = V.html(est);
  assert.match(cerrado, /data-cod="ver-variantes" data-plu="500" aria-expanded="false" aria-controls="p2-var-800" aria-label="Mostrar bulto y pack de 500"/);
  assert.match(cerrado, /1 variante/);
  assert.match(cerrado, /1 sin costo/);
  assert.match(cerrado, /1 seleccionada/);
  assert.match(cerrado, /<tr id="p2-var-800" hidden/);
  assert.match(cerrado, /data-cod="abrir-todo"[\s\S]*data-cod="cerrar-todo"/);
  assert.match(cerrado, /data-cod-sel="800" checked/, 'la variante oculta sigue en la selección');
  const abierto = V.html({ ...est, abiertos: ['500'] });
  assert.match(abierto, /aria-expanded="true"[^>]*aria-label="Ocultar bulto y pack de 500"/);
  assert.doesNotMatch(abierto, /<tr id="p2-var-800" hidden/);
  assert.doesNotMatch(V.html({ ...est, lista: [min] }), /abrir-todo|ver-variantes/);
  const ctl = leer('public/js/prod2_codigos.js');
  assert.match(ctl, /abiertos: est\.abiertos\.filter/, 'el estado sobrevive a las recargas');
  assert.match(ctl, /onCreada: texto => \{ setEst\(\{ abiertos/, 'agregar variante deja el minorista expandido');
});
