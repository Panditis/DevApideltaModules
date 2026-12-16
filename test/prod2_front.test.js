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
const CODIGOS = ['fraccionado', 'modelo', 'dialogo', 'insumos', 'formula', 'form', 'variantes', 'masivo', 'vista', ''].map(n => (n ? `prod2_codigos_${n}` : 'prod2_codigos'));
const GENERAL = ['prod2_general_modelo', 'prod2_general_vista', 'prod2_general', 'prod2_general_badge', 'prod2_margenes'];
const ORDEN = ['prod2_ui', 'prod2_api', 'prod2_receta_costeo', 'prod2_receta_editor', 'prod2_familia_modelo', 'prod2_familia_editor', 'prod2_import_modal', ...CODIGOS, 'prod2_recetas', 'prod2_familias', ...GENERAL, 'prod2_etiquetado'];

test('shell: navtab, badge, panel master-detail y modal de importación', () => {
  assert.match(html, /<button class="navtab" data-tipo="prod2">Producción <span id="tabProd2Badge" class="hidden /);
  for (const id of ['panel-prod2', 'p2Nueva', 'p2Filtro', 'p2ListaItems', 'p2Detalle', 'dlgProd2Import', 'p2ImpTitulo', 'p2ImpCuerpo', 'dlgProd2Cod', 'p2CodTitulo', 'p2CodCuerpo', 'p2Modos', 'p2SecRecetas', 'p2SecFamilias', 'p2FamNueva', 'p2FamFiltro', 'p2FamItems', 'p2Maestro', 'p2General', 'p2Modo-general']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.match(html, /<div id="panel-prod2" class="tab-panel hidden">/);
  assert.match(html, /<label for="p2Filtro"/);
  assert.match(html, /<dialog id="dlgProd2Import"[^>]*aria-labelledby="p2ImpTitulo"/);
});

test('la tab vieja ya no existe: sin navtab, panel ni scripts; queda solo Producción (prod2)', () => {
  assert.doesNotMatch(html, /data-tipo="produccion"/);
  assert.doesNotMatch(html, /panel-produccion|tabProdBadge|prToast/);
  assert.doesNotMatch(html, /<script src="\/js\/(precios_produccion[\w]*|precios_prod_[\w]+|precios_listado_variedades)\.js"><\/script>/);
  assert.match(html, /data-tipo="prod2">Producción <span id="tabProd2Badge"/);
  assert.doesNotMatch(html, /data-tipo="prod2">Producción v2/, 'la tab nueva se llama Producción');
  assert.match(html, /<button class="navtab on" data-tipo="almacen">/, 'la tab por defecto sigue siendo Reventa');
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
  for (const n of ['prod2_ui', 'prod2_api', 'prod2_receta_costeo', 'prod2_receta_editor', 'prod2_familia_modelo', 'prod2_familia_editor', 'prod2_codigos_fraccionado', 'prod2_codigos_modelo', 'prod2_codigos_formula', 'prod2_codigos_vista', 'prod2_general_modelo', 'prod2_general_vista', 'prod2_etiquetado']) {
    vm.runInContext(leer(`public/js/${n}.js`), ctx, { filename: n });
  }
  return ctx.window.Prod2;
}

const RECETA = {
  id: 'r1', actualizado: 'T1', nombre: 'Base', rindeKg: 10, mermaPct: 0,
  ingredientes: [{ plu: '100', cantidad: 5, unidad: 'kg' }], insumos: [{ plu: '200', cantidad: 2, rol: 'envase' }],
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
  assert.strictEqual(sinInsumo.costoKg, 5); // 5×10 ÷ 10, sin conceptos adicionales
  const merma = P.costeo.calcular({ ...b, insumos: [], mermaPct: '20' }, costos);
  assert.strictEqual(merma.costoKg, 6.25); // 50 ÷ 8
  assert.strictEqual(P.costeo.calcular({ ...b, insumos: [], ingredientes: [{ plu: '999', cantidad: '1', unidad: 'kg' }] }, costos).costoKg, null);
});

test('modelo del formulario: inmutable, ida y vuelta, filas y payload', () => {
  const P = cargar();
  const b = P.editor.aBorrador(RECETA);
  assert.strictEqual(b.rindeKg, '10');
  assert.deepStrictEqual(plano(b.costosIndirectos), []);
  const mas = P.editor.agregarFila(b, 'ingredientes');
  assert.strictEqual(b.ingredientes.length, 1);
  assert.strictEqual(mas.ingredientes.length, 2);
  assert.strictEqual(P.editor.quitarFila(mas, 'ingredientes', 0).ingredientes[0].plu, '');
  const cambio = P.editor.aplicarCambio(b, { dataset: { fila: 'ing', i: '0', k: 'cantidad' }, value: '7' });
  assert.strictEqual(cambio.ingredientes[0].cantidad, '7');
  assert.strictEqual(b.ingredientes[0].cantidad, '5');
  const p = P.editor.aPayload(cambio);
  assert.strictEqual(p.ingredientes[0].cantidad, 7);
  assert.deepStrictEqual(plano(p.costosIndirectos), []);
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
  assert.match(js, /aplicarImportacion\(ctx\.idReceta, res\.pluOrigen, ctx\.actualizado, res\.kg\)/);
  assert.match(js, /importarSiga\(ctx\.idReceta, plu, kg\)/);
  assert.match(js, /id="p2ImpKg"[^>]*inputmode="decimal"[^>]*value="1"[^>]*aria-describedby="p2ImpKgAyuda"/);
  assert.match(js, /Ingresá los kilos como número mayor a 0\./);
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
const COD = {
  plu: '500', actualizado: 'T1', dueno: { tipo: 'receta', id: 'r1' }, kgMP: 0.5, tipo: 'minorista', margenPct: 12,
  insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }],
};
const BULTO = { plu: '800', actualizado: 'T2', tipo: 'mayorista', dueno: COD.dueno, kgMP: null, margenPct: null, insumos: [], variante: { deMinorista: '500', tipo: 'bulto' } };

test('códigos: agrupa variantes bajo su minorista (huérfanas quedan sueltas) sin mutar', () => {
  const { codModelo: M } = cargar();
  const lista = [BULTO, { ...COD, plu: '700', tipo: 'mayorista' }, COD, { ...BULTO, plu: '900', variante: { deMinorista: '999', tipo: 'pack' } }];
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
  assert.deepStrictEqual(plano(edit), { plu: '500', insumos: [{ plu: '301', cantidad: 1, rol: 'envase' }], margenPct: 12, venta: 'presentacion', actualizado: 'T1', tipo: 'minorista', dueno: COD.dueno, kgMP: 0.5 });
  assert.strictEqual(M.aBorrador({ ...COD, venta: 'kg' }).venta, 'kg', 'precarga el valor guardado');
  assert.strictEqual(M.aPayload(M.aBorrador({ ...COD, venta: 'kg' }), { tipo: 'receta', id: 'r1' }).venta, 'kg');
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

test('códigos: validaciones de cliente (PLU, kg > 0, cantidades > 0)', () => {
  const { codModelo: M } = cargar();
  const ok = M.aBorrador(COD);
  assert.deepStrictEqual(plano(M.validar(ok)), []);
  assert.match(M.validar({ ...ok, plu: '12a' })[0], /PLU/);
  assert.match(M.validar({ ...ok, kgMP: '0' })[0], /kg/);
  assert.match(M.validar({ ...ok, kgMP: '' })[0], /kg/);
  assert.match(M.validar({ ...ok, insumos: [{ plu: '301', cantidad: '0', rol: 'tapa' }] })[0], /cantidad/);
  assert.match(M.validar({ ...ok, insumos: [{ plu: 'x', cantidad: '1', rol: 'tapa' }] })[0], /PLU/);
  assert.deepStrictEqual(plano(M.validar(M.aBorrador(BULTO))), [], 'una variante no pide kg');
  assert.strictEqual(M.validarVariante({ plu: '800' }), null);
  assert.strictEqual(M.payloadVariante({ plu: '1', tipo: 'pack', deMinorista: '2' }).variante.unidades, undefined);
  const { ui } = cargar();
  assert.strictEqual(ui.cant(0.5), '0,5');
  assert.strictEqual(ui.cant(12), '12');
  assert.doesNotMatch(leer('public/js/prod2_codigos_variantes.js'), /p2VarUni|unidades/i, 'sin campo de unidades');
  assert.match(M.validarVariante({ plu: 'x' }), /PLU/);
});

test('bulto/pack: payload de variante y candidatos con "ya cargado" deshabilitado', () => {
  const { codModelo: M } = cargar();
  assert.deepStrictEqual(plano(M.payloadVariante({ plu: ' 800 ', tipo: 'bulto', deMinorista: '500' })),
    { plu: '800', tipo: 'mayorista', venta: 'presentacion', variante: { deMinorista: '500', tipo: 'bulto' } });
  assert.strictEqual(M.payloadVariante({ plu: '800', tipo: 'bulto', deMinorista: '500', venta: 'kg' }).venta, 'kg');
  const previa = { plu: '800', tipo: 'mayorista', dueno: { tipo: 'receta', id: 'r1' }, kgMP: null, insumos: [], margenPct: 12, venta: 'presentacion', actualizado: 'v1', variante: { deMinorista: '500', tipo: 'bulto' } };
  assert.deepStrictEqual(plano(M.payloadEdicionVariante(previa, 'kg')),
    { plu: '800', margenPct: 12, venta: 'kg', actualizado: 'v1', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' } });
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
  const v = { ...BULTO, nombre: null, costeo: { base: { tipo: 'codigoBase', plu: '500', cantidad: 6, costoUnit: 7, importe: 42 }, lineas: [], faltantes: [], costo: 42 }, fuente: { tipo: 'receta', id: 'r1', costoKg: 7 }, nombres: {}, fuentes: {} };
  const est = { cargando: false, error: null, lista: [v, c], seleccion: ['500'], expandidos: ['500', '800'], abiertos: ['500'], mensaje: null, sucio: false };
  const h = V.html(est);
  assert.match(h, /Sin costo/);
  assert.match(h, /vinculado a 500/);
  assert.match(h, /Receta \(kg usados\)/);
  assert.match(h, /Código base 500/);
  assert.doesNotMatch(h, /data-cod="editar" data-plu="800"/, 'la variante no se edita');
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
  costeo: { costoBaseKg: 1000, fuenteBase: 'fraccionado', costoKg: 1000, faltantes: [] },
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
  assert.match(leer('public/js/prod2_recetas.js'), /if \(P\.modoFamilias \|\| P\.modoEtiquetado\) return;/);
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

test('familia: borrador inmutable, ida y vuelta y payload (manual vacío = null)', () => {
  const { famModelo: M } = cargar();
  const b = M.aBorrador(FAMILIA);
  assert.strictEqual(b.pluBase, '900');
  assert.strictEqual(b.costoBaseManual, '');
  assert.deepStrictEqual(plano(b.costosEnvasado), []);
  assert.strictEqual(M.aplicarCambio(b, { dataset: { fcampo: 'nombre' }, value: 'X' }).nombre, 'X');
  const p = plano(M.aPayload({ ...b, nombre: ' Frutos ', pluBase: ' 900 ' }));
  assert.deepStrictEqual(p, { nombre: 'Frutos', pluBase: '900', costoBaseManual: null, costosEnvasado: [], manoObraHoras: null, tiemposMaquina: [], actualizado: 'F1' });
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
  assert.strictEqual(M.validar({ ...ok, nombre: '', pluBase: 'x', costoBaseManual: '-1' }).length, 3);
});

const sinTiempos = ({ tiempos, ...r }) => r; // MO y máquinas se prueban aparte
test('familia: costo local = costo base; manual pisa a las fuentes; sin base = faltante', () => {
  const { famModelo: M } = cargar();
  const b = M.aBorrador(FAMILIA);
  const fuente = M.fuenteBase(FAMILIA, b.pluBase);
  assert.deepStrictEqual(plano(fuente), { costo: 1000, fuente: 'fraccionado' });
  assert.deepStrictEqual(plano(sinTiempos(M.calcular(b, fuente))), { costoBaseKg: 1000, envasadoKg: 0, fuenteBase: 'fraccionado', costoKg: 1000, faltantes: [] }); // igual que test/prod2_familias
  const manual = M.calcular({ ...b, costoBaseManual: '800' }, fuente);
  assert.deepStrictEqual(plano(sinTiempos(manual)), { costoBaseKg: 800, envasadoKg: 0, fuenteBase: 'manual', costoKg: 800, faltantes: [] });
  const sin = M.calcular(b, null);
  assert.strictEqual(sin.costoKg, null);
  assert.deepStrictEqual(plano(sin.faltantes), ['900']);
  assert.strictEqual(M.calcular({ ...b, costoBaseManual: '0' }, null).costoKg, 0);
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
  assert.match(h, /Costos de envasado \(\$\/kg\)/);
  assert.doesNotMatch(h, /Copiar a|Minorista|Mayorista/);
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
  assert.match(nodos.resumen.innerHTML, /800/);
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
  costo: 100, costoVenta: 100, venta: 'presentacion', conIva: false, margenProduccion: 30, precioProduccion: 155, precioSiga: 160,
  validadoProduccion: { costo: 100, margenProduccion: 30, margenLocales: 25, precio: 155, fecha: '2026-11-20T10:00:00.000Z' }, actualizado: 'T9',
};
const GEN_BULTO = { ...GEN, plu: '800', nombre: 'Granola x6', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' }, margenProduccion: null, precioProduccion: null, precioSiga: null, validadoProduccion: null };
const GEN_OK = { ...GEN, plu: '900', nombre: 'Avena', dueno: { tipo: 'familia', id: 'f1', nombre: 'Frutos' }, precioProduccion: 150, precioSiga: 150, validadoProduccion: null };

test('general: estado de la fila (márgenes) y tipos', () => {
  const { genModelo: M } = cargar();
  assert.strictEqual(M.estadoVista(GEN), 'validado');
  assert.strictEqual(M.estadoVista(GEN_OK), 'sin-validar', 'igual a SIGA sin validar');
  assert.strictEqual(M.estadoVista({ ...GEN_OK, precioSiga: null }), 'sin-validar', 'sin referencia');
  assert.strictEqual(M.estadoVista(GEN_BULTO), 'sin-base', 'variante sin precio SIGA del minorista');
  assert.strictEqual(M.estadoVista({ ...GEN, margenProduccion: null }), 'sin-margen');
  assert.strictEqual(M.estadoVista({ ...GEN, costoVenta: null }), 'sin-costo', 'sin costo gana sobre sin margen');
  assert.strictEqual(M.estadoVista({ ...GEN_BULTO, costoVenta: null }), 'sin-costo');
  assert.strictEqual(M.estadoVista({ ...GEN, precioProduccion: 150 }), 'baja', 'vs validado');
  assert.strictEqual(M.estadoVista({ ...GEN, precioProduccion: 170 }), 'sube', 'vs validado');
  assert.strictEqual(M.estadoVista({ ...GEN_OK, precioProduccion: 140 }), 'baja', 'vs SIGA sin validar');
  assert.strictEqual(M.estadoVista({ ...GEN_OK, precioProduccion: 170 }), 'sube');
  assert.deepStrictEqual(['baja', 'sube', 'sin-validar', 'sin-margen', 'sin-costo', 'validado'].map(e => M.ESTADOS[e].texto), ['Baja', 'Sube', 'Sin validar', 'Sin margen', 'Sin costo', 'Validado']);
  const pack = { ...GEN_BULTO, variante: { ...GEN_BULTO.variante, tipo: 'pack' } };
  assert.deepStrictEqual([GEN, GEN_BULTO, pack, { ...GEN, tipo: 'mayorista' }].map(M.tipoTexto),
    ['Minorista', 'bulto · de 500', 'pack · de 500', 'Mayorista exclusivo']);
  assert.strictEqual(M.tipoClave(GEN_BULTO), 'bulto');
  assert.strictEqual(M.duenoNombre(GEN), 'Granola');
  assert.strictEqual(M.duenoNombre({ ...GEN, dueno: null }), '—');
});

test('general: listasExportCambios filtra sin cambio, separa por tipo, código numérico y costo r2', () => {
  const { genModelo: M } = cargar();
  const min = { ...GEN, plu: '100', nombre: 'A', costoVenta: 100.456, precioProduccion: 155, precioSiga: 160 };
  const igual = { ...GEN, plu: '101', precioProduccion: 150, precioSiga: 150.004 };
  const sinPrecio = { ...GEN, plu: '102', precioProduccion: null, precioSiga: 10 };
  const exc = { ...GEN, plu: 'X1', nombre: 'B', tipo: 'mayorista', precioProduccion: 90, precioSiga: null };
  const bulto = { ...GEN_BULTO, plu: '800', precioProduccion: 70, precioSiga: 60 };
  const pack = { ...bulto, plu: '801', variante: { deMinorista: '500', tipo: 'pack' } };
  const entrada = [min, igual, sinPrecio, exc, bulto, pack];
  const L = plano(M.listasExportCambios(entrada, 0));
  const enc = ['Codigo', 'Nombre', 'Costo', 'Venta'];
  assert.deepStrictEqual(L.minorista, [enc, [100, 'A', 100.46, 155]]);
  assert.deepStrictEqual(L.mayorista, [enc, ['X1', 'B', 100, 90]], 'código no numérico queda texto');
  assert.strictEqual(L.pack.length, 2);
  assert.strictEqual(L.bulto.length, 2);
  assert.strictEqual(L.todo.length, 5, 'encabezado + 4 cambios (sin igual ni sin precio)');
  assert.strictEqual(entrada.length, 6);
});

test('general: precio mostrado y exportado redondeado al múltiplo configurado', () => {
  const { genModelo: M } = cargar();
  const c = (precioProduccion, precioSiga) => ({ ...GEN, plu: '200', nombre: 'R', precioProduccion, precioSiga });
  assert.strictEqual(M.precioRedondeado(c(1234.4, null), 50), 1250);
  assert.strictEqual(M.precioRedondeado(c(1224, null), 50), 1200);
  assert.strictEqual(M.precioRedondeado(c(1234.456, null), 0), 1234.46, 'redondeo 0 = r2');
  assert.strictEqual(M.precioRedondeado(c(null, 10), 50), null);
  assert.strictEqual(M.costoRedondeado({ costoVenta: 987.6 }, 50), 1000, 'costo al mismo múltiplo');
  assert.strictEqual(M.costoRedondeado({ costoVenta: 987.654 }, 0), 987.65);
  assert.strictEqual(M.costoRedondeado({ costoVenta: null }, 50), null);
  const enc = ['Codigo', 'Nombre', 'Costo', 'Venta'];
  const L = plano(M.listasExportCambios([c(1234.4, 1000), c(1224, 1200)], 50));
  assert.deepStrictEqual(L.todo.slice(1).map(f => f[3]), [1250], 'redondeado igual a SIGA no se exporta');
  assert.strictEqual(M.hayCambio(c(1224, 1200), 50), false);
  assert.strictEqual(M.hayCambio(c(1224, 1200), 0), true);
  assert.deepStrictEqual(L.todo[0], enc);
});

test('general: validación de margen/tolerancia/redondeo y diferencia vs SIGA', () => {
  const { genModelo: M } = cargar();
  assert.deepStrictEqual(plano(M.parsearMargen(' ')), { ok: true, valor: null });
  assert.deepStrictEqual(plano(M.parsearMargen('-50')), { ok: true, valor: -50 });
  for (const mal of ['-100', 'x', '-200']) assert.strictEqual(M.parsearMargen(mal).ok, false, mal);
  assert.deepStrictEqual(['0', '100', '3,5'].map(t => M.parsearTolerancia(t).valor), [0, 100, 3.5]);
  for (const mal of ['', '-1', '101', 'a']) assert.strictEqual(M.parsearTolerancia(mal).ok, false, mal);
  assert.deepStrictEqual(['0', '50', '100000', '2,5'].map(x => M.parsearRedondeo(x).valor), [0, 50, 100000, 2.5]);
  for (const mal of ['', '-1', '100001', 'a']) assert.strictEqual(M.parsearRedondeo(mal).ok, false, mal);
  assert.match(M.parsearRedondeo('x').error, /entre 0 y 100000/);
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
  assert.deepStrictEqual(plus(M.filtrar(lista, { estado: 'validado' })), ['500']);
  assert.deepStrictEqual(plus(M.filtrar(lista, { estado: 'sin-validar' })), ['900']);
  assert.deepStrictEqual(plus(M.filtrar(lista, { estado: 'sin-base' })), ['800']);
  const porKg = [{ ...GEN_OK, venta: 'kg' }, GEN, { ...GEN_BULTO }];
  assert.deepStrictEqual(plus(M.filtrar(porKg, { venta: 'kg' })), ['900']);
  assert.deepStrictEqual(plus(M.filtrar(porKg, { venta: 'presentacion' })), ['500', '800'], 'ausente = presentación');
  assert.deepStrictEqual(plus(M.ordenar(lista, { col: 'estado', dir: 'asc' })), ['900', '800', '500']);
  assert.deepStrictEqual(plus(M.ordenar(lista, { col: 'precio', dir: 'asc' })), ['900', '500', '800'], 'sin precio al final');
  assert.deepStrictEqual(plus(M.ordenar(lista, { col: 'precio', dir: 'desc' })), ['500', '900', '800']);
  assert.deepStrictEqual(plus(M.ordenar(lista, { col: 'validado', dir: 'asc' })), ['500', '800', '900'], 'sin validación al final, desempata por PLU');
  assert.deepStrictEqual(plus(M.ordenar(lista, { col: 'plu', dir: 'desc' })), ['900', '800', '500']);
  assert.deepStrictEqual(plano(M.contar(lista)), { total: 3, baja: 0, sube: 0, sinValidar: 1, sinMargen: 0, sinBase: 1, sinDescuento: 0, sinCosto: 0, validado: 1 });
  assert.deepStrictEqual(plano(M.opcionesDueno(lista).map(o => o.clave)), ['familia:f1', 'receta:r1']);
  assert.strictEqual(JSON.stringify(lista), copia);
});

test('general: tabla de solo lectura con las 9 columnas, aria-sort y estados de carga/vacío/error', () => {
  const { genVista: V } = cargar();
  const est = { cargando: false, error: null, codigos: [GEN, GEN_BULTO, { ...GEN_OK, venta: 'kg' }], filtro: {}, orden: { col: 'precio', dir: 'desc' } };
  const h = V.tabla(est, est.codigos);
  assert.match(h, /<th scope="col" aria-sort="descending"[^>]*><button[^>]*data-gen-orden="precio"/);
  assert.match(h, /aria-sort="none"/);
  const cab = [...h.matchAll(/data-gen-orden="[a-z]+"[^>]*>([^<▲▼]+)/g)].map(m => m[1].trim());
  assert.deepStrictEqual(cab, ['Código', 'Producto', 'Familia / receta', 'Tipo', 'Costo', 'Precio venta', 'Precio SIGA', 'Estado', 'Última validación']);
  assert.doesNotMatch(h, /Acciones|data-gen-margen|data-gen-validar|data-gen-igualar|<input|data-gen-det/);
  assert.match(h, /bulto · de 500/);
  assert.match(h, /<td[^>]*>Granola<span[^>]*>Receta<\/span>/);
  assert.match(h, /<span class="[^"]*bg-ok\/10 text-ok">Validado<\/span>/);
  assert.match(h, />Sin precio minorista</);
  assert.match(h, />Sin validar</);
  assert.match(h, /\$ 150 \/kg/, 'por kg lleva /kg');
  assert.match(h, /2026/, 'fecha de la última validación');
  assert.match(V.tabla({ ...est, cargando: true }, []), /Cargando códigos/);
  assert.match(V.tabla({ ...est, error: 'boom' }, []), /role="alert"[^>]*>boom[\s\S]*data-gen-reintentar/);
  assert.match(V.tabla({ ...est, codigos: [] }, []), /Todavía no hay códigos/);
  assert.match(V.tabla(est, []), /Ningún código coincide/);
  assert.match(V.cuenta({ total: 3, baja: 1, sube: 0, sinValidar: 1, sinMargen: 1, sinDescuento: 2, sinCosto: 0, validado: 0 }, 2), /3 códigos · <b[^>]*>1 bajan<\/b> · <b[^>]*>0 suben<\/b> · 1 sin validar · 1 sin margen · 2 sin descuento · 0 sin costo · 0 validados · mostrando 2/);
  const c = V.cascara({ filtro: { texto: '', tipo: '', dueno: '', estado: '' }, tolerancia: 3 });
  assert.match(c, /<label for="p2g-tol"[^>]*>Tolerancia de cambio de costo/);
  assert.match(c, /<label for="p2g-texto"/);
  assert.match(c, /<option value="sin-costo">Sin costo<\/option>/);
  assert.doesNotMatch(c, /borra su validación/);
});

test('general: controlador de solo lectura (sin edición) y modo general en el selector', () => {
  const js = leer('public/js/prod2_general.js');
  assert.doesNotMatch(js, /guardarMargen|igualar|validar\(|confirmar|esConflictoVersion|pintarVivo/);
  assert.match(js, /guardarConfig\(a\.cuerpo\(t\.valor\)\)/);
  assert.doesNotMatch(leer('public/js/prod2_general_vista.js'), /pintarVivo|data-gen-margen|data-gen-validar/);
  const fam = leer('public/js/prod2_familias.js');
  assert.match(fam, /MODOS = \['recetas', 'familias', 'etiquetado', 'general'\]/);
  assert.match(fam, /P\.general\.abrir\(\)/);
  assert.match(html, /id="p2Modo-general"[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*>Vista general/);
  assert.match(html, /<section id="p2General" role="tabpanel" aria-labelledby="p2Modo-general" class="hidden /);
  assert.match(html, /<div id="p2Maestro" class="grid /);
});

test('API general: rutas, verbos y payloads; el badge se refresca tras escribir', () => {
  const api = leer('public/js/prod2_api.js');
  assert.match(api, /BASE_GEN = '\/api\/precios\/prod2'/);
  for (const r of ["'/general'", "'/alertas'", '/margen-produccion', '/validar-produccion', '/igualar-produccion', "'/config'"]) assert.ok(api.includes(r), r);
  assert.doesNotMatch(api, /igualar-siga|\/margen`|\/validar`/, 'las rutas viejas ya no se usan desde el front');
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
  const llamadas = [];
  P.api.importarSiga = async (...a) => { llamadas.push(a); return res; };
  vm.runInContext(leer('public/js/prod2_import_modal.js'), ctx);
  let copia = null;
  P.importModal.iniciar();
  P.importModal.abrir({ idReceta: 'nueva', actualizado: null, opener: null, onCopiaNueva: c => { copia = c; } });
  const enviar = () => get('dlgProd2Import').h.submit({ preventDefault() {}, target: { id: 'p2ImpForm' } });
  get('p2ImpPlu').value = '9';
  for (const malo of ['', '0', '-2', 'abc', '1,2,3', '1e3']) {
    get('p2ImpKg').value = malo;
    enviar();
    assert.match(get('p2ImpError').innerHTML, /kilos como número mayor a 0/, `kg "${malo}"`);
  }
  assert.strictEqual(llamadas.length, 0, 'con kg inválido no consulta');
  get('p2ImpKg').value = '2,5';
  enviar();
  await new Promise(r => setImmediate(r));
  assert.deepStrictEqual(llamadas, [['nueva', '9', 2.5]], 'coma → número');
  assert.match(get('p2ImpCuerpo').innerHTML, /Cantidades para 2\.5 kg/);
  const h = get('p2ImpCuerpo').innerHTML;
  assert.strictEqual((h.match(/>Producto</g) || []).length, 3);
  assert.match(h, /<td[^>]*>Avena<\/td>/);
  assert.strictEqual((h.match(/<td[^>]*>—<\/td>/g) || []).length, 2, 'null y clave ausente → "—"');
  get('p2ImpAplicar').h.click();
  assert.deepStrictEqual(copia.nombres, { 1: 'Avena', 2: null });
  assert.strictEqual(copia.kg, 2.5);
  const recetas = leer('public/js/prod2_recetas.js');
  assert.match(recetas, /nombres\[i\.plu\]/);
});

test('importar receta nueva: rinde se precarga con los kg solo si está vacío/0', () => {
  const { editor } = cargar();
  assert.strictEqual(editor.rindeAlImportar({ rindeKg: '' }, 2.5), '2.5');
  assert.strictEqual(editor.rindeAlImportar({ rindeKg: '0' }, 2.5), '2.5');
  assert.strictEqual(editor.rindeAlImportar({ rindeKg: '10' }, 2.5), '10', 'no pisa el rinde cargado');
  assert.strictEqual(editor.rindeAlImportar({ rindeKg: '' }, undefined), '', 'sin kg no toca');
  assert.match(leer('public/js/prod2_recetas.js'), /rindeAlImportar\(est\.borrador, kg\)/);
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

// ── conceptos de costo ($/kg): una sola lista, componente compartido receta/familia ─────────────
const CONCEPTOS = [{ concepto: 'Mano de obra', importe: 12.5 }, { concepto: 'Energía', importe: 7.5 }];

test('conceptos: forma vieja usa minorista, ida y vuelta, payload y validación', () => {
  const { ui: { conceptos: K }, editor, famModelo } = cargar();
  assert.deepStrictEqual(plano(K.aLista({ minorista: CONCEPTOS, mayorista: [{ concepto: 'x', importe: 1 }] })), [{ concepto: 'Mano de obra', importe: '12.5' }, { concepto: 'Energía', importe: '7.5' }]);
  assert.deepStrictEqual(plano(K.aLista(undefined)), []);
  assert.strictEqual(editor.aBorrador({ ...RECETA, costosIndirectos: { minorista: CONCEPTOS } }).costosIndirectos.length, 2);
  assert.strictEqual(famModelo.aBorrador({ ...FAMILIA, costosEnvasado: CONCEPTOS }).costosEnvasado[1].importe, '7.5');
  const b = editor.aBorrador({ ...RECETA, costosIndirectos: CONCEPTOS });
  const p = editor.aPayload({ ...b, costosIndirectos: [...b.costosIndirectos, { concepto: ' Luz ', importe: '' }] });
  assert.deepStrictEqual(plano(p.costosIndirectos), [...CONCEPTOS, { concepto: 'Luz', importe: 0 }]);
  assert.deepStrictEqual(plano(editor.validar(b)), []);
  const mal = (lista, re) => assert.match(editor.validar({ costosIndirectos: lista })[0], re);
  mal([{ concepto: ' ', importe: '1' }], /no tiene nombre/);
  mal([{ concepto: 'A', importe: '1' }, { concepto: ' a ', importe: '2' }], /repetido/);
  mal([{ concepto: 'A', importe: '-1' }], /mayor o igual a 0/);
  mal([{ concepto: 'A', importe: 'x' }], /mayor o igual a 0/);
  assert.match(famModelo.validar({ ...famModelo.aBorrador(FAMILIA), nombre: 'n', costosEnvasado: [{ concepto: '', importe: '' }] }).join(' '), /Costos de envasado/);
  assert.strictEqual(K.agregar(b, 'costosIndirectos').costosIndirectos.length, 3);
  assert.strictEqual(b.costosIndirectos.length, 2, 'inmutable');
  assert.strictEqual(K.quitar(b, 'costosIndirectos', 0).costosIndirectos[0].concepto, 'Energía');
  assert.strictEqual(K.cambiar(b, 'costosIndirectos', 1, 'importe', '9').costosIndirectos[1].importe, '9');
  assert.strictEqual(K.agregar({ c: Array.from({ length: 30 }, () => ({ concepto: 'a', importe: '' })) }, 'c').c.length, 30);
});

test('receta: costos indirectos suman al costo por kg y al desglose', () => {
  const P = cargar();
  const costos = new Map([['100', { costoUnit: 5, fuente: 'reventa', nombre: 'A' }], ['200', { costoUnit: 1, fuente: 'reventa', nombre: 'B' }]]);
  const b = { ...P.editor.aBorrador(RECETA), insumos: [], costosIndirectos: P.ui.conceptos.aLista(CONCEPTOS) };
  const c = P.costeo.calcular(b, costos);
  assert.strictEqual(c.indirectosKg, 20);
  assert.strictEqual(c.costoKg, c.materiaKg + 20);
  const h = P.editor.html({ borrador: b, costos, tab: 'costos', mensaje: null, guardando: false });
  assert.match(h, /Costos indirectos \(\$\/kg\)/);
  assert.match(h, /data-cc-accion="agregar" data-cc-campo="costosIndirectos"/);
  assert.match(h, /value="Mano de obra"/);
  assert.doesNotMatch(h, /Copiar a|Minorista|Mayorista/);
  assert.match(P.costeo.calcular({ ...b, costosIndirectos: [] }, costos).costoKg + '', /^\d/);
  assert.match(leer('public/js/prod2_receta_costeo.js'), /\+ Costos indirectos/);
  assert.match(leer('public/js/prod2_familia_editor.js'), /\+ Costos de envasado/);
});

test('familia: costo = base + costos de envasado', () => {
  const { famModelo: M, ui } = cargar();
  const b = { ...M.aBorrador(FAMILIA), costosEnvasado: ui.conceptos.aLista(CONCEPTOS) };
  const c = M.calcular(b, M.fuenteBase(FAMILIA, b.pluBase));
  assert.deepStrictEqual([c.envasadoKg, c.costoKg], [20, 1020]);
  assert.strictEqual(M.calcular(b, null).costoKg, null);
  assert.deepStrictEqual(plano(M.aPayload(b).costosEnvasado), CONCEPTOS);
});

test('paridad front/back: mismo costoKg de receta y familia con los mismos datos', () => {
  const back = require('../lib/prod2_costeo');
  const { costeo, famModelo, ui } = cargar();
  const COSTO = { 100: 12.34, 200: 3.21, 300: 0.57 };
  const front = new Map(Object.entries(COSTO).map(([p, c]) => [p, { costoUnit: c, fuente: 'reventa', nombre: null }]));
  const listas = [
    [], CONCEPTOS, [{ concepto: 'A', importe: 0.1 }, { concepto: 'B', importe: 0.2 }], [{ concepto: 'A', importe: 33.33 }],
    { minorista: CONCEPTOS, mayorista: [{ concepto: 'X', importe: 9 }] }, { maquinaria: 5, manoObra: 2 }, null,
  ];
  const recetas = [
    { rindeKg: 10, mermaPct: 0, ingredientes: [{ plu: '100', cantidad: 5, unidad: 'kg' }], insumos: [] },
    { rindeKg: 7, mermaPct: 13, ingredientes: [{ plu: '100', cantidad: 3.3, unidad: 'kg' }, { plu: '200', cantidad: 2, unidad: 'unid' }], insumos: [{ plu: '300', cantidad: 3, rol: 'bolsa' }] },
    { rindeKg: 3, mermaPct: 33.3, ingredientes: [{ plu: '200', cantidad: 1.7, unidad: 'kg' }], insumos: [] },
  ];
  for (const r of recetas) {
    for (const l of listas) {
      const esperado = back.costoReceta({ ...r, costosIndirectos: l }, p => COSTO[p]);
      const b = { ...r, rindeKg: String(r.rindeKg), mermaPct: String(r.mermaPct), costosIndirectos: ui.conceptos.aLista(l) };
      const c = costeo.calcular(b, front);
      assert.deepStrictEqual([c.indirectosKg, c.costoKg], [esperado.indirectosKg, esperado.costoKg], JSON.stringify({ r, l }));
    }
  }
  const de = { 900: { costo: 1234.56, fuente: 'fraccionado' } };
  for (const l of listas) {
    for (const manual of [null, 800, 0]) {
      const esperado = back.costoFamilia({ pluBase: '900', costoBaseManual: manual, costosEnvasado: l }, p => de[p]);
      const b = { ...famModelo.aBorrador({ ...FAMILIA, costoBaseManual: manual }), costosEnvasado: ui.conceptos.aLista(l) };
      const c = famModelo.calcular(b, de[900]);
      assert.deepStrictEqual([c.envasadoKg, c.costoKg], [esperado.envasadoKg, esperado.costoKg], JSON.stringify({ l, manual }));
    }
  }
});

// ── variantes bulto/pack como desplegable del minorista ──────────────────────────────────────────
test('variantes: agrupar, contador, alternar sin mutar, expandir todo y visibilidad', () => {
  const { codModelo: M } = cargar();
  const min = { ...COD, plu: '500', variante: null, costeo: { costo: 10 } };
  const v1 = { ...COD, plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' }, costeo: { costo: null } };
  const v2 = { ...COD, plu: '801', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'pack' }, costeo: { costo: 5 } };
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
  const v1 = { ...COD, plu: '800', tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'bulto' }, costeo: { ...costeo, costo: null }, nombres: {}, fuentes: {} };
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

test('total de ingredientes: kg y unid separados, importe y tfoot solo con filas', () => {
  const P = cargar();
  const b = P.editor.aBorrador(RECETA);
  const costos = P.costeo.costosDeReceta(RECETA);
  const ings = [{ plu: '100', cantidad: '2', unidad: 'kg' }, { plu: '100', cantidad: '3,5', unidad: 'kg' }];
  const solo = P.costeo.calcular({ ...b, ingredientes: ings }, costos).totalIng;
  assert.deepStrictEqual(plano(solo), { kg: 5.5, unid: 0, importe: 55 });
  assert.strictEqual(P.costeo.textoTotalCant(solo), '5.5 kg');
  const mezcla = P.costeo.calcular({ ...b, ingredientes: [...ings, { plu: '100', cantidad: '4', unidad: 'unid' }] }, costos).totalIng;
  assert.strictEqual(P.costeo.textoTotalCant(mezcla), '5.5 kg + 4 unid');
  const est = { borrador: b, costos, tab: 'receta', mensaje: null, guardando: false };
  assert.strictEqual((P.editor.html(est).match(/<tfoot>/g) || []).length, 1); // insumos sin total
  assert.ok(!P.editor.html({ ...est, borrador: { ...b, ingredientes: [] } }).includes('<tfoot>'));
});

// ── subrecetas como ingrediente ──────────────────────────────────────────────────────────────────
const CON_SUB = {
  ...RECETA, insumos: [],
  ingredientes: [{ plu: '100', cantidad: 5, unidad: 'kg' }, { recetaId: 'r2', cantidad: 2, unidad: 'kg' }],
  costeo: { lineas: [{ plu: '100', costoUnit: 10 }, { rol: 'receta', recetaId: 'r2', nombre: 'Salsa', cantidad: 2, unidad: 'kg', costoUnit: 4, importe: 8 }] },
};

test('subreceta: borrador desde GET y payload con recetaId (sin plu)', () => {
  const P = cargar();
  const b = P.editor.aBorrador(CON_SUB);
  assert.deepStrictEqual(plano(b.ingredientes[1]), { recetaId: 'r2', cantidad: '2', unidad: 'kg' });
  const p = P.editor.aPayload(P.editor.agregarFila(b, 'ingredientes', 'receta'));
  assert.deepStrictEqual(plano(p.ingredientes[1]), { recetaId: 'r2', cantidad: 2 });
  assert.deepStrictEqual(plano(p.ingredientes[2]), { recetaId: '', cantidad: null });
  assert.strictEqual(p.ingredientes[0].plu, '100');
});

test('subreceta: total en kg, costo en vivo con línea de costeo y "se valúa al guardar" sin ella', () => {
  const P = cargar();
  const b = P.editor.aBorrador(CON_SUB);
  const costos = P.costeo.costosDeReceta(CON_SUB);
  const c = P.costeo.calcular(b, costos);
  assert.strictEqual(c.totalIng.kg, 7);
  assert.strictEqual(c.ing[1].costoUnit, 4);
  assert.strictEqual(c.ing[1].importe, 8);
  assert.strictEqual(c.costoKg, 5.8); // (50 + 8) ÷ 10
  const cant = P.costeo.calcular({ ...b, ingredientes: [b.ingredientes[0], { ...b.ingredientes[1], cantidad: '3' }] }, costos);
  assert.strictEqual(cant.ing[1].importe, 12);
  const otra = P.costeo.calcular({ ...b, ingredientes: [b.ingredientes[0], { recetaId: 'r9', cantidad: '1', unidad: 'kg' }] }, costos, [{ id: 'r9', nombre: 'Nueva' }]);
  assert.strictEqual(otra.ing[1].conocido, false);
  assert.strictEqual(otra.costoKg, null);
  assert.deepStrictEqual([...otra.faltantesReceta], ['Nueva']);
  assert.match(P.costeo.pintar.toString(), /recetas/);
  const sinCosto = P.costeo.costosDeReceta({ ...CON_SUB, costeo: { lineas: [{ rol: 'receta', recetaId: 'r2', nombre: 'Salsa', costoUnit: null, importe: null }] } });
  assert.strictEqual(P.costeo.calcular(b, sinCosto).ing[1].costoUnit, null);
  assert.deepStrictEqual([...P.costeo.calcular(b, sinCosto).faltantesReceta], ['Salsa']);
});

test('paridad front/back con subreceta: costoKg del editor = el del back usando las líneas del GET', () => {
  const back = require('../lib/prod2_costeo');
  const P = cargar();
  const COSTO = { 100: 12.34, 200: 3.21 };
  const sub = { id: 's1', nombre: 'Salsa', rindeKg: 3, mermaPct: 7, ingredientes: [{ plu: '200', cantidad: 2.3, unidad: 'kg' }], insumos: [], costosIndirectos: [{ concepto: 'Luz', importe: 0.33 }] };
  const madre = { id: 'm1', nombre: 'Madre', rindeKg: 7, mermaPct: 13, insumos: [], costosIndirectos: [{ concepto: 'Gas', importe: 1.11 }],
    ingredientes: [{ plu: '100', cantidad: 3.3, unidad: 'kg' }, { recetaId: 's1', cantidad: 1.7, unidad: 'kg' }] };
  const costeo = back.costeadorRecetas([sub, madre], p => COSTO[p], {})('m1');
  const fuentes = { 100: { costo: COSTO[100], fuente: 'reventa' } };
  const costos = P.costeo.costosDeReceta({ ...madre, costeo, fuentes });
  const c = P.costeo.calcular(P.editor.aBorrador(madre), costos, [sub]);
  assert.ok(costeo.costoKg > 0);
  assert.strictEqual(c.costoKg, costeo.costoKg);
  assert.strictEqual(c.subtotalLote, costeo.subtotalLote);
});

test('márgenes: estadoPrecioProduccion (validado, baja, sube, igual, null)', () => {
  const { genModelo: M } = cargar();
  const c = { precioSiga: 200, validadoProduccion: null };
  assert.strictEqual(M.estadoPrecioProduccion(null, c), null, 'sin precio');
  assert.strictEqual(M.estadoPrecioProduccion(150, { precioSiga: null, validadoProduccion: null }), null, 'sin referencia');
  assert.strictEqual(M.estadoPrecioProduccion(200, c), 'igual', 'igual a SIGA sin validar');
  assert.strictEqual(M.estadoPrecioProduccion(200.004, c), 'igual', 'tolerancia < 0.005');
  assert.strictEqual(M.estadoPrecioProduccion(190, c), 'baja');
  assert.strictEqual(M.estadoPrecioProduccion(210, c), 'sube');
  const v = { precioSiga: 200, validadoProduccion: { precio: 180 } };
  assert.strictEqual(M.estadoPrecioProduccion(180, v), 'validado', 'igual al validado');
  assert.strictEqual(M.estadoPrecioProduccion(170, v), 'baja', 'la referencia es el validado, no SIGA');
  assert.strictEqual(M.estadoPrecioProduccion(190, v), 'sube', 'sube vs validado aunque esté bajo SIGA');
  assert.strictEqual(M.estadoPrecioProduccion(200, { precioSiga: null, validadoProduccion: { precio: 200 } }), 'validado', 'validado sin SIGA');
});

test('márgenes: pasar de SIGA solo advierte y la API manda forzar', async () => {
  const { genModelo: M, api } = cargar();
  const c = { ...GEN, costoVenta: 100, conIva: false, precioSiga: 150, margenProduccionMax: null };
  const chk = M.chequearSigaProduccion(c, '30', 25, 21);
  assert.strictEqual(chk.supera, true);
  assert.match(chk.texto, /^Supera el precio de SIGA/);
  assert.strictEqual(typeof api.general.validarProduccion, 'function');
  const pedidos = [];
  const ctx = { window: {}, fetch: async (u, o) => { pedidos.push({ u, b: JSON.parse(o.body) }); return { ok: true, status: 200, json: async () => ({}) }; }, console };
  vm.createContext(ctx);
  for (const n of ['prod2_ui', 'prod2_api']) vm.runInContext(leer(`public/js/${n}.js`), ctx);
  const A = ctx.window.Prod2.api.general;
  await A.margenProduccion('500', 30, 'v1', true);
  await A.margenProduccion('500', 30, 'v1');
  assert.strictEqual(pedidos[0].b.forzar, true);
  assert.strictEqual('forzar' in pedidos[1].b, false);
});

test('márgenes: fórmula con márgenes sumados, aviso por SIGA y filtrado por dueño', () => {
  const { genModelo: M } = cargar();
  const c = { ...GEN, costoVenta: 100, conIva: false, precioSiga: 200, margenProduccionMax: 75 };
  assert.strictEqual(M.precioProduccionVivo(c, '30', 25, 21), 155);
  assert.strictEqual(M.precioProduccionVivo({ ...c, conIva: true }, '30', 25, 21), 155, 'Producción no tiene IVA: conIva no cuenta');
  assert.strictEqual(M.precioProduccionVivo({ ...GEN, costoVenta: 7502.34 }, '87', 25, 21), 15904.96, 'caso real: 7502,34 × (1 + 0,87 + 0,25)');
  assert.strictEqual(M.precioProduccionVivo(c, '', 25, 21), null);
  assert.strictEqual(M.precioProduccionVivo({ ...c, costoVenta: null }, '30', 25, 21), null);
  assert.strictEqual(M.chequearSigaProduccion(c, '75', 25, 21).supera, false); // justo en el tope (precio 200)
  const sup = M.chequearSigaProduccion(c, '80', 25, 21);
  assert.strictEqual(sup.supera, true);
  assert.match(sup.texto, /^Supera el precio de SIGA · máx\. 75 %$/);
  assert.strictEqual(M.chequearSigaProduccion({ ...c, precioSiga: null }, '900', 25, 21).supera, false, 'sin SIGA se permite');
  assert.strictEqual(M.chequearSigaProduccion(c, '', 25, 21).supera, false);
  assert.strictEqual(M.chequearSigaProduccion({ ...c, precioSiga: 150, margenProduccionMax: null }, '30', 25, 21).supera, true);
  assert.deepStrictEqual(M.filtrarPorDueno([GEN, GEN_OK, GEN_BULTO], { tipo: 'receta', id: 'r1' }).map(x => x.plu), ['500', '800']);
  assert.deepStrictEqual(M.filtrarPorDueno([GEN, GEN_OK], { tipo: 'familia', id: 'f1' }).map(x => x.plu), ['900']);
  assert.strictEqual(M.parsearMargenLocales('25').valor, 25);
  assert.strictEqual(M.parsearMargenLocales('1001').ok, false);
  assert.strictEqual(M.parsearMargenLocales('-1').ok, false);
});

// ── Mayoristas con descuento sobre el minorista ──────────────────────────────────────────────────
test('descuento: parsearDescuento acepta 0 ≤ d < 100 o vacío', () => {
  const { genModelo: M } = cargar();
  assert.strictEqual(M.parsearDescuento('').ok, true);
  assert.strictEqual(M.parsearDescuento('').valor, null);
  assert.strictEqual(M.parsearDescuento('10,5').valor, 10.5);
  assert.strictEqual(M.parsearDescuento('0').valor, 0);
  for (const malo of ['-1', '100', 'abc', '150']) assert.strictEqual(M.parsearDescuento(malo).ok, false, malo);
});

test('descuento: precio en vivo de variante (base SIGA del minorista) y de mayorista exclusivo (sin IVA, margen de locales ni descuento)', () => {
  const { genModelo: M } = cargar();
  const pack = { ...GEN_BULTO, variante: { deMinorista: '500', tipo: 'pack' }, costoVenta: 100, conIva: true, margenProduccion: 99, margenProduccionEfectivo: null, precioSinDescuento: 150, baseDescuento: 'siga-minorista', descuentoPct: 10 };
  assert.strictEqual(M.precioProduccionVivo(pack, '', 25, 21), 135, '150 × 0,9, sin margenes');
  assert.strictEqual(M.precioProduccionVivo(pack, '', 25, 21, '20'), 120, 'descuento tipeado');
  assert.strictEqual(M.precioProduccionVivo(pack, '', 25, 21, ''), null, 'sin descuento');
  assert.strictEqual(M.precioProduccionVivo(pack, '', 25, 21, '100'), null, 'descuento inválido');
  assert.strictEqual(M.precioProduccionVivo({ ...pack, precioSinDescuento: null }, '', 25, 21), null, 'minorista sin precio SIGA');
  const ex = { ...GEN, tipo: 'mayorista', costoVenta: 100, conIva: true, margenProduccion: 25, descuentoPct: 10 };
  assert.strictEqual(M.precioProduccionVivo(ex, '25', 25, 21), 125, '100 × 1,25, sin margen de locales ni descuento');
  assert.strictEqual(M.precioProduccionVivo(ex, '25', 25, 21, '50'), 125, 'ignora el descuento tipeado');
  assert.strictEqual(M.precioProduccionVivo(ex, '', 25, 21), null, 'exclusivo sin margen');
  assert.strictEqual(M.precioProduccionVivo({ ...ex, conIva: false }, '25', 25, 21), 125, 'mismo precio con conIva:false');
  assert.strictEqual(M.precioProduccionVivo({ ...ex, descuentoPct: null }, '25', 25, 21), 125, 'sin descuento definido no importa');
  assert.strictEqual(M.precioProduccionVivo({ ...GEN, costoVenta: 100, descuentoPct: 50 }, '30', 25, 21), 155, 'el minorista ignora el descuento');
});

test('descuento: baseVarianteViva y precio vivo de variante con base calculada del minorista', () => {
  const { genModelo: M } = cargar();
  const min = { ...GEN, costoVenta: 100 };
  const pack = { ...GEN_BULTO, variante: { deMinorista: '500', tipo: 'pack' }, precioSinDescuento: 150, baseDescuento: 'precio-minorista', descuentoPct: 10 };
  assert.strictEqual(M.baseVarianteViva(pack, min, '30', 25, 21), 155, '100 × (1 + 0,30 + 0,25), sin IVA');
    assert.strictEqual(M.baseVarianteViva(pack, min, '33,33', 25, 21), 158.33, 'redondea a centavos');
  assert.strictEqual(M.baseVarianteViva(pack, min, 'abc', 25, 21), null, 'margen inválido');
  assert.strictEqual(M.baseVarianteViva(pack, min, '', 25, 21), null, 'margen vacío');
  assert.strictEqual(M.baseVarianteViva({ ...pack, baseDescuento: 'siga-minorista' }, min, '30', 25, 21), 150, 'base SIGA: ignora margen e IVA');
  assert.strictEqual(M.precioProduccionVivo(pack, '', 25, 21, undefined, M.baseVarianteViva(pack, min, '30', 25, 21)), 139.5, '155 × 0,9');
  assert.strictEqual(M.precioProduccionVivo(pack, '', 25, 21, undefined, null), null, 'sin base viva');
  assert.strictEqual(M.precioProduccionVivo(pack, '', 25, 21), 135, 'sin base viva pasada: usa la del servidor');
});

test('pesables: factorUnidad y base del pack/bulto por unidad', () => {
  const { genModelo: M } = cargar();
  const minKg = { ...GEN, venta: 'kg', kgMP: 0.5, costoVenta: 100 };
  const packU = { ...GEN_BULTO, variante: { deMinorista: '500', tipo: 'pack' }, venta: 'presentacion', baseDescuento: 'precio-minorista', precioSinDescuento: 77.5, descuentoPct: 10 };
  assert.strictEqual(M.factorUnidad(packU, minKg), 0.5, 'kg -> presentación: kg del paquete');
  assert.strictEqual(M.factorUnidad({ ...packU, venta: 'kg' }, { ...minKg, venta: 'presentacion' }), 2, 'presentación -> kg: 1/kgMP');
  assert.strictEqual(M.factorUnidad({ ...packU, venta: 'kg' }, minKg), 1, 'venden igual');
  assert.strictEqual(M.factorUnidad({ ...packU, venta: undefined }, { ...minKg, venta: undefined }), 1, 'venta ausente = presentación');
  assert.strictEqual(M.factorUnidad(packU, { ...minKg, kgMP: 0 }), null, 'kgMP inválido');
  assert.strictEqual(M.factorUnidad(packU, { ...minKg, kgMP: null }), null, 'kgMP ausente');
  assert.strictEqual(M.baseVarianteViva(packU, minKg, '30', 25, 21), 77.5, '100 × 1,55 × 0,5');
  assert.strictEqual(M.baseVarianteViva(packU, { ...minKg, kgMP: 0 }, '30', 25, 21), null, 'sin factor, sin base');
  assert.strictEqual(M.precioProduccionVivo(packU, '', 25, 21, undefined, M.baseVarianteViva(packU, minKg, '30', 25, 21)), 69.75, '77,5 × 0,9');
});

test('descuento: caso real, minorista costo 7.502,34/kg (mp 87, locales 25) = 15.904,96, kgMP 0,5, pack 14,91 %', () => {
  const { genModelo: M } = cargar();
  // 7502,34 × (1 + 0,87 + 0,25) = 15.904,96/kg, sin IVA; el pack (0,5 kg) parte de 7.952,48
  const minKg = { ...GEN, venta: 'kg', kgMP: 0.5, costoVenta: 7502.34 };
  const pack = { ...GEN_BULTO, variante: { deMinorista: '500', tipo: 'pack' }, venta: 'presentacion', baseDescuento: 'precio-minorista', precioSinDescuento: 7952, descuentoPct: 14.91 };
  assert.strictEqual(M.precioProduccionVivo(minKg, '87', 25, 21), 15904.96);
  const base = M.baseVarianteViva(pack, minKg, '87', 25, 21);
  assert.strictEqual(base, 7952.48);
  assert.strictEqual(M.precioProduccionVivo(pack, '', 25, 21, undefined, base), 6766.77);
  assert.strictEqual(M.precioProduccionVivo(pack, '', 25, 21, '19,39', base), 6410.49, 'bulto 19,39 %');
});

test('precioEquivalenteMinorista: precio / factor, null sin factor ni precio', () => {
  const { genModelo: M } = cargar();
  assert.strictEqual(M.precioEquivalenteMinorista(7790, 0.5), 15580);
  assert.strictEqual(M.precioEquivalenteMinorista(7790, null), null);
  assert.strictEqual(M.precioEquivalenteMinorista(null, 0.5), null);
  assert.strictEqual(M.precioEquivalenteMinorista(7790, 1), null, 'sin conversión no hay línea');
});

test('descuento: chequeo vs SIGA en mayoristas usa descuentoMin y tolerancia 0,005', () => {
  const { genModelo: M } = cargar();
  const pack = { ...GEN_BULTO, costoVenta: 100, conIva: false, precioSinDescuento: 150, descuentoPct: 10, precioSiga: 135, descuentoMin: 10 };
  assert.strictEqual(M.chequearSigaProduccion(pack, '', 25, 21).supera, false, 'justo igual a SIGA');
  assert.strictEqual(M.chequearSigaProduccion({ ...pack, precioSiga: 134.996 }, '', 25, 21).supera, false, 'dentro de 0,005');
  const sup = M.chequearSigaProduccion({ ...pack, precioSiga: 130, descuentoMin: 13.33 }, '', 25, 21);
  assert.strictEqual(sup.supera, true);
  assert.match(sup.texto, /^Supera el precio de SIGA · descuento mín\. 13,33 %$/);
  assert.strictEqual(M.chequearSigaProduccion({ ...pack, precioSiga: null }, '', 25, 21).supera, false, 'sin SIGA');
  assert.strictEqual(M.chequearSigaProduccion({ ...pack, precioSiga: 130 }, '', 25, 21, '').supera, false, 'sin descuento no hay precio');
});

test('descuento: estados sin-descuento, sin-base y snapshot viejo', () => {
  const { genModelo: M } = cargar();
  const pack = { ...GEN_BULTO, costoVenta: 100, precioSinDescuento: 150, descuentoPct: null, precioProduccion: null, precioSiga: 135 };
  assert.strictEqual(M.estadoVista(pack), 'sin-descuento');
  assert.strictEqual(M.estadoVista({ ...pack, precioSinDescuento: null }), 'sin-base', 'minorista sin precio SIGA gana');
  assert.strictEqual(M.estadoVista({ ...pack, costoVenta: null }), 'sin-costo');
  const ex = { ...GEN, tipo: 'mayorista', costoVenta: 100, descuentoPct: null };
  assert.strictEqual(M.estadoVista({ ...ex, margenProduccion: null }), 'sin-margen', 'exclusivo sin margen');
  assert.notStrictEqual(M.estadoVista({ ...ex, margenProduccion: 20, precioProduccion: 120 }), 'sin-descuento', 'exclusivo no usa descuento');
  const chkEx = M.chequearSigaProduccion({ ...ex, margenProduccion: 20, precioSiga: 100, margenProduccionMax: 0 }, '20', 25, 0);
  assert.strictEqual(chkEx.supera, true);
  assert.match(chkEx.texto, /máx\. 0 %/, 'exclusivo: mensaje de margen máximo, sin locales (precio 120)');
  assert.strictEqual(M.chequearSigaProduccion({ ...ex, precioSiga: 120 }, '20', 25, 0).supera, false, 'sin margen de locales');
  assert.strictEqual(M.estadoVista({ ...pack, descuentoPct: 0, precioProduccion: 135 }), 'sin-validar', '0 % es un descuento definido');
  assert.strictEqual(M.estadoVista({ ...pack, descuentoPct: 10, precioProduccion: 120 }), 'baja', 'vs SIGA');
  // snapshot viejo (sin descuentoPct): se ignora como referencia, se compara contra SIGA
  const viejo = { ...pack, descuentoPct: 10, precioProduccion: 135, validadoProduccion: { precio: 100, margenProduccion: 20, fecha: '2026-11-20T10:00:00.000Z' } };
  assert.strictEqual(M.estadoVista(viejo), 'sin-validar');
  const nuevo = { ...viejo, validadoProduccion: { ...viejo.validadoProduccion, precio: 135, descuentoPct: 10 } };
  assert.strictEqual(M.estadoVista(nuevo), 'validado');
  assert.strictEqual(M.ESTADOS['sin-descuento'].texto, 'Sin descuento');
  const c = M.contar([pack, GEN, { ...pack, plu: 'x', precioSinDescuento: null }, { ...GEN, plu: 'y', margenProduccion: null }]);
  assert.strictEqual(c.sinDescuento, 1);
  assert.strictEqual(c.sinBase, 1);
  assert.strictEqual(c.sinMargen, 1);
  assert.strictEqual(M.ESTADOS['sin-base'].texto, 'Sin precio minorista');
});

test('descuento: api.general.descuento hace PUT con forzar solo si corresponde', async () => {
  const pedidos = [];
  const ctx = { window: {}, fetch: async (u, o) => { pedidos.push({ u, m: o.method, b: JSON.parse(o.body) }); return { ok: true, status: 200, json: async () => ({}) }; }, console };
  vm.createContext(ctx);
  for (const n of ['prod2_ui', 'prod2_api']) vm.runInContext(leer(`public/js/${n}.js`), ctx);
  const A = ctx.window.Prod2.api.general;
  await A.descuento('800', 10, 'v1', true);
  await A.descuento('800', null, 'v1');
  assert.match(pedidos[0].u, /\/codigos\/800\/descuento$/);
  assert.strictEqual(pedidos[0].m, 'PUT');
  assert.deepStrictEqual(pedidos[0].b, { descuentoPct: 10, actualizado: 'v1', forzar: true });
  assert.deepStrictEqual(pedidos[1].b, { descuentoPct: null, actualizado: 'v1' });
});

test('descuento: Márgenes y vista general muestran columna, filtro y repintan variantes', () => {
  const mg = leer('public/js/prod2_margenes.js');
  assert.match(mg, /\['Descuento pack', R\]/);
  assert.match(mg, /'data-desc'/);
  assert.match(mg, /El minorista no tiene precio en SIGA/);
  assert.match(mg, /api\.general\.descuento\(/);
  assert.match(mg, /x\.variante\.deMinorista === plu/);
  const vista = leer('public/js/prod2_general_vista.js');
  assert.match(vista, /sinDescuento/);
  const { genVista: V, genModelo: M } = cargar();
  assert.match(V.cascara({ filtro: { texto: '', tipo: '', venta: '', dueno: '', estado: 'sin-descuento' }, tolerancia: 5, redondeo: 0 }), /<option value="sin-descuento" selected>Sin descuento<\/option>/);
  assert.match(V.fila({ ...GEN, tipo: 'mayorista', variante: { deMinorista: '500', tipo: 'pack' }, descuentoPct: 12 }), /Descuento 12 %/);
  assert.doesNotMatch(V.fila({ ...GEN, tipo: 'mayorista', descuentoPct: 12 }), /Descuento 12 %/, 'el exclusivo no muestra descuento');
  assert.ok(M.ESTADOS['sin-margen']);
});

test('Márgenes: la conversión se decide por la venta del minorista, no por f (kgMP 0,5 => ×0,5 kg)', () => {
  const src = leer('public/js/prod2_margenes.js');
  const t = src.slice(src.indexOf('const porKgDelMinorista'), src.indexOf('// Explica la conversión'));
  const ventas = { MIN_KG: 'kg', MIN_U: 'u' };
  const M = { esVariante: c => !!c.variante, ventaDe: m => ventas[m.plu], num: n => String(n).replace('.', ',') };
  const codigo = plu => ({ plu });
  const kgTxt = n => M.num(n);
  const { porKgDelMinorista, indicadorConversion } = new Function('M', 'codigo', 'kgTxt', `${t}; return { porKgDelMinorista, indicadorConversion };`)(M, codigo, kgTxt);
  const kg = { variante: { deMinorista: 'MIN_KG' } };
  const u = { variante: { deMinorista: 'MIN_U' } };
  assert.strictEqual(porKgDelMinorista(kg), true);
  assert.strictEqual(indicadorConversion(kg, 0.5), '×0,5 kg');
  assert.strictEqual(porKgDelMinorista(u), false);
  assert.strictEqual(indicadorConversion(u, 0.5), '÷2 kg');
});

test('Márgenes: agrupar pivota pack/bulto en la fila del minorista, el exclusivo y los sueltos van aparte, sin mutar la lista', () => {
  const src = leer('public/js/prod2_margenes.js');
  assert.match(src, /data-mp-codigos=/);
  assert.match(src, /data-mp-igualar=/);
  assert.match(src, /data-mp-validar=/);
  const start = src.indexOf('function agrupar(');
  const fin = src.indexOf('function filaGrupo(');
  const M = { esMayorista: c => !!c.variante || c.tipo === 'mayorista', esExclusivo: c => !c.variante && c.tipo === 'mayorista' };
  const agrupar = new Function('M', `${src.slice(start, fin)}; return agrupar;`)(M);
  const v = (plu, tipo, de) => ({ plu, variante: { tipo, deMinorista: de } });
  const lista = [v('9', 'bulto', 'A'), { plu: 'B' }, v('8', 'pack', 'A'), { plu: 'A' }, v('7', 'pack', 'Z'), v('10', 'pack', 'A'), { plu: 'X', tipo: 'mayorista' }];
  const copia = [...lista];
  const { grupos, exclusivos, sueltos } = agrupar(lista);
  assert.deepStrictEqual(grupos.map(g => [g.base.plu, g.pack && g.pack.plu, g.bulto && g.bulto.plu]), [['B', null, null], ['A', '8', '9']]);
  assert.deepStrictEqual(sueltos.map(c => c.plu), ['7', '10']);
  assert.deepStrictEqual(exclusivos.map(c => c.plu), ['X']);
  assert.deepStrictEqual(lista, copia);
});

test('Márgenes: igualar en minorista sin margen queda habilitado; en variante sin base sigue bloqueado; exclusivo como minorista', () => {
  const src = leer('public/js/prod2_margenes.js');
  const start = src.indexOf('function permisos(');
  const fin = src.indexOf('const btnIgualar');
  const M = { esMayorista: c => !!c.variante || c.tipo === 'mayorista', sinBase: c => (c.variante ? c.precioSinDescuento == null : c.margen == null), esVariante: c => !!c.variante };
  const permisos = new Function('M', 'ocup', `${src.slice(start, fin)}; return permisos;`)(M, () => false);
  const base = { costoVenta: 10, precioSiga: 20 };
  const min = permisos({ ...base, margen: null });
  assert.strictEqual(min.off, false);
  assert.strictEqual(min.offV, true, 'validar sin margen sigue bloqueado');
  const ex = permisos({ ...base, tipo: 'mayorista', margen: null });
  assert.strictEqual(ex.off, false, 'exclusivo: igualar no necesita margen');
  assert.strictEqual(ex.offV, true, 'exclusivo: validar exige margen');
  const exM = permisos({ ...base, tipo: 'mayorista', margen: 10, descuentoPct: null });
  assert.strictEqual(exM.offV, false, 'exclusivo: validar no exige descuento');
  const vr = permisos({ ...base, variante: { tipo: 'pack' }, precioSinDescuento: null });
  assert.strictEqual(vr.off, true);
  assert.strictEqual(vr.tip, 'El minorista no tiene precio en SIGA');
});

// ── Solo etiquetado ──────────────────────────────────────────────────────────────────────────────
const ETIQ = { tipo: 'etiquetado', id: 'fe1' };
const COD_ETIQ = {
  plu: '600', actualizado: 'E1', dueno: { ...ETIQ, nombre: 'Solo etiquetado' }, kgMP: null, tipo: 'minorista', margenPct: 20, venta: 'presentacion',
  costoManual: 800, manoObraMin: 2, insumos: [{ plu: '301', cantidad: 1, rol: 'etiqueta' }],
};

test('etiquetado: shell maestro-detalle con tab, lista de familias y sin sección a ancho completo', () => {
  assert.match(html, /id="p2Modo-etiquetado"[^>]*aria-selected="false"[^>]*aria-controls="p2SecEtiquetado"[^>]*tabindex="-1"[^>]*>Solo etiquetado</);
  assert.match(html, /id="p2SecEtiquetado"[^>]*class="hidden"/);
  for (const id of ['p2EtqNueva', 'p2EtqFiltro', 'p2EtqItems']) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /<label for="p2EtqFiltro"/);
  assert.doesNotMatch(html, /id="p2Etiquetado"/);
  assert.ok(html.indexOf('id="p2SecEtiquetado"') > html.indexOf('id="p2Maestro"') && html.indexOf('id="p2SecEtiquetado"') < html.indexOf('id="p2Detalle"'), 'dentro del maestro');
  assert.ok(html.indexOf('id="p2Modo-familias"') < html.indexOf('id="p2Modo-etiquetado"') && html.indexOf('id="p2Modo-etiquetado"') < html.indexOf('id="p2Modo-general"'));
  const fam = leer('public/js/prod2_familias.js');
  assert.match(fam, /MODOS = \['recetas', 'familias', 'etiquetado', 'general'\]/);
  assert.match(fam, /P\.modoEtiquetado = modo === 'etiquetado'/);
  assert.match(fam, /classList\.toggle\('hidden', modo === 'general'\)/);
  assert.doesNotMatch(fam, /A_ANCHO_COMPLETO|p2Etiquetado/);
  assert.match(leer('public/js/prod2_recetas.js'), /if \(P\.modoFamilias \|\| P\.modoEtiquetado\) return;/);
  const js = leer('public/js/prod2_etiquetado.js');
  assert.match(js, /P\.codigos\.montar\(\{ \.\.\.dueno, actualizado/);
  assert.match(js, /P\.margenes\.montar\(dueno\)/);
  assert.match(js, /tipo: 'etiquetado', id: est\.borrador\.id/);
  assert.match(js, /ArrowRight/);
  assert.doesNotMatch(js, /\b(confirm|alert|prompt)\(/);
});

test('API de familias de etiquetado: rutas, verbos y versión', () => {
  const api = leer('public/js/prod2_api.js');
  assert.match(api, /BASE_FAM_ETQ = '\/api\/precios\/prod2\/familias-etiquetado'/);
  const { api: a } = cargar();
  for (const m of ['listar', 'leer', 'crear', 'guardar', 'eliminar']) assert.strictEqual(typeof a.familiasEtiquetado[m], 'function', m);
});

test('familia de etiquetado: borrador, validación y payload', () => {
  const { etiquetado: E } = cargar();
  const f = { id: 'fe1', actualizado: 'V1', nombre: ' Miel ', costosExtra: [{ concepto: 'Caja', importe: 25 }], extrasUnid: 25, cantCodigos: 2 };
  const b = E.aBorrador(f);
  assert.deepStrictEqual(plano(b.costosExtra), [{ concepto: 'Caja', importe: '25' }]);
  assert.deepStrictEqual(plano(E.validar(b)), []);
  assert.deepStrictEqual(plano(E.validar(E.aBorrador())), ['La familia necesita un nombre.'], 'la familia es obligatoria');
  assert.match(E.validar({ ...b, costosExtra: [{ concepto: '', importe: '1' }] }).join(' '), /Costos extra/);
  assert.match(E.validar({ ...b, costosExtra: [{ concepto: 'a', importe: '-1' }] }).join(' '), /mayor o igual a 0/);
  assert.deepStrictEqual(plano(E.aPayload(b)), { nombre: 'Miel', costosExtra: [{ concepto: 'Caja', importe: 25 }], actualizado: 'V1' });
  assert.deepStrictEqual(Object.keys(plano(E.aPayload(E.aBorrador({ nombre: 'x' })))), ['nombre', 'costosExtra'], 'POST sin actualizado');
});

test('familia de etiquetado: lista con "N códigos · $ X extra/unid", filtro, carga, vacío y error', () => {
  const { etiquetado: E } = cargar();
  const base = { familias: [{ id: 'a', nombre: 'Miel', extrasUnid: 25, cantCodigos: 2 }, { id: 'b', nombre: 'Aceite', extrasUnid: 0, cantCodigos: 1 }], cargandoLista: false, errorLista: null, filtro: '', seleccion: 'a' };
  const h = E.htmlLista(base);
  assert.match(h, /2 códigos · \$ 25 extra\/unid/);
  assert.match(h, /1 código · \$ 0 extra\/unid/);
  assert.match(h, /data-efid="a" aria-current="true"/);
  assert.ok(h.indexOf('Aceite') < h.indexOf('Miel'), 'orden alfabético');
  assert.doesNotMatch(E.htmlLista({ ...base, filtro: 'mie' }), /Aceite/);
  assert.match(E.htmlLista({ ...base, filtro: 'zzz' }), /Ninguna familia coincide/);
  assert.match(E.htmlLista({ ...base, cargandoLista: true }), /Cargando familias/);
  assert.match(E.htmlLista({ ...base, familias: [] }), /Todavía no hay familias/);
  assert.match(E.htmlLista({ ...base, errorLista: 'boom' }), /role="alert"[^>]*>boom[\s\S]*data-eaccion="recargar-lista"/);
});

test('familia de etiquetado: editor con pestañas accesibles, costos extra en $/unid y acciones', () => {
  const { etiquetado: E } = cargar();
  const b = E.aBorrador({ id: 'fe1', actualizado: 'V1', nombre: 'Miel', costosExtra: [{ concepto: 'Caja', importe: 25 }] });
  const h = E.htmlEditor({ borrador: b, tab: 'familia', mensaje: null, guardando: false });
  assert.match(h, /role="tab" id="p2e-tab-familia"[^>]*aria-selected="true"[^>]*tabindex="0"/);
  assert.match(h, /id="p2e-tab-codigos"[^>]*aria-selected="false"[^>]*tabindex="-1"/);
  assert.match(h, /id="p2e-tab-margenes"/);
  assert.match(h, /<label for="p2e-nombre"/);
  assert.match(h, /Costos extra \(\$\/unid\)/);
  assert.match(h, /Importe en \$\/unid del concepto 1/);
  assert.doesNotMatch(h, /\$\/kg|data-faccion|data-ftab|data-fcampo/, 'no se cruza con el editor de familias');
  assert.match(h, /data-eaccion="eliminar"/);
  assert.match(h, /Solo etiquetado · <span data-ecalc="extra">\$ 25<\/span> extra\/unid/);
  assert.match(E.htmlEditor({ borrador: E.aBorrador(), tab: 'familia', mensaje: null, guardando: false }), /data-eaccion="descartar"/);
  const cod = E.htmlEditor({ borrador: b, tab: 'codigos', mensaje: { tipo: 'ok', texto: 'ok' }, guardando: true });
  assert.match(cod, /<div id="p2Codigos"><\/div>/);
  assert.match(cod, /data-eaccion="guardar" disabled>Guardando…/);
  assert.match(E.htmlEditor({ borrador: b, tab: 'margenes', mensaje: null, guardando: false }), /<div id="p2Margenes"><\/div>/);
});

test('etiquetado: modelo — borrador, validación y payload sin kg, fraccionado ni venta por kg', () => {
  const { codModelo: M } = cargar();
  assert.strictEqual(M.esEtiquetado(ETIQ), true);
  assert.strictEqual(M.esEtiquetado({ tipo: 'receta' }), false);
  const b = M.aBorrador(COD_ETIQ);
  assert.strictEqual(b.costoManual, '800');
  assert.strictEqual(b.manoObraMin, '2');
  assert.deepStrictEqual(plano(M.validar({ ...b, kgMP: '' }, ETIQ)), [], 'no exige kg');
  assert.ok(M.validar({ ...M.aBorrador({ plu: '600' }), manoObraMin: '-1' }, ETIQ).some(e => /negativo/.test(e)));
  assert.ok(M.validar({ ...M.aBorrador({ plu: '600' }), costoManual: 'abc' }, ETIQ).some(e => /número/.test(e)));
  assert.ok(M.validar(M.aBorrador({ plu: '600' }), { tipo: 'receta', id: 'r1' }).some(e => /kg/.test(e)), 'otros dueños siguen exigiendo kg');
  const p = plano(M.aPayload({ ...b, venta: 'kg', kgMP: '3' }, ETIQ));
  assert.strictEqual(p.kgMP, null);
  assert.strictEqual(p.venta, 'presentacion');
  assert.strictEqual(p.costoManual, 800);
  assert.strictEqual(p.manoObraMin, 2);
  assert.ok(!('fraccionado' in p));
  const vacio = plano(M.aPayload(M.aBorrador({ plu: '601' }), ETIQ));
  assert.strictEqual(vacio.costoManual, null);
  assert.strictEqual(vacio.manoObraMin, null);
  assert.deepStrictEqual(Object.keys(plano(M.aPayload(M.aBorrador(COD), { tipo: 'receta', id: 'r1' }))).includes('costoManual'), false);
});

test('etiquetado: formulario sin kg ni fraccionado; trae la fórmula de SIGA (también al salir del PLU); costo manual y mano de obra', () => {
  const f = leer('public/js/prod2_codigos_form.js');
  assert.match(f, /Costo manual \(\$\/unid, opcional\)/);
  assert.match(f, /Mano de obra \(min\/unidad\)/);
  assert.match(f, /etiq \? panel\.html\(\) : `\$\{ventaHtml/);
  assert.match(f, /'PLU del producto'[^\n]*\+\s*`<button[^`]*data-fm-traer>Traer fórmula de SIGA/);
  assert.match(f, /if \(campoPlu && !editando\) \{/);
  assert.match(f, /for="\$\{id\}"|campo\('p2CodManoObra'/);
});

test('etiquetado: vista de códigos — columna, desglose con producto, insumos y mano de obra, aviso costoHora', () => {
  const { codVista: V } = cargar();
  const costeo = {
    base: { tipo: 'propio', plu: '600', cantidad: 1, costoUnit: 800, importe: 800 },
    lineas: [{ plu: '301', cantidad: 1, rol: 'etiqueta', costoUnit: 50, importe: 50 }],
    manoObra: { cantidad: 2, costoUnit: 9000, importe: 300 }, avisos: [], faltantes: [], costo: 1150,
  };
  const c = { ...COD_ETIQ, nombre: 'Miel', costeo, fuente: { tipo: 'etiquetado', costoKg: null }, nombres: { 301: 'Etiqueta' }, fuentes: {} };
  const est = { cargando: false, error: null, lista: [c], seleccion: [], expandidos: ['600'], abiertos: [], mensaje: null, sucio: false, dueno: ETIQ };
  const h = V.html(est);
  assert.match(h, />Mano de obra</);
  assert.doesNotMatch(h, /Kg de receta|Kg de materia prima/);
  assert.match(h, /Producto 600 \(costo manual\)/);
  assert.match(h, /Etiqueta · PLU 301 · etiqueta/);
  assert.match(h, /Producto \+ insumos/);
  assert.match(h, /2 min/);
  assert.match(h, /Códigos de la familia/);
  assert.doesNotMatch(h, /Receta \(kg usados\)/);
  const extras = { familia: 'Miel', lineas: [{ concepto: 'Caja', importe: 20 }, { concepto: 'Cinta', importe: 5 }], importe: 25 };
  const conExtras = V.html({ ...est, lista: [{ ...c, dueno: { ...ETIQ, id: 'fe1', nombre: 'Miel' }, costeo: { ...costeo, extras, costo: 1175 } }] });
  assert.match(conExtras, /<summary[^>]*>Costos extra \(familia Miel\)<\/summary>/);
  assert.match(conExtras, /Caja[\s\S]*\$ 20[\s\S]*Cinta[\s\S]*\$ 5/);
  assert.match(conExtras, /\$ 25<\/td>/);
  assert.match(V.html({ ...est, lista: [{ ...c, costeo: { ...costeo, extras: { familia: 'Miel', lineas: [], importe: 0 } } }] }), />Costos extra \(familia Miel\)<\/td>/, 'sin conceptos no hay desplegable');
  assert.doesNotMatch(V.html(est), /Costos extra/, 'sin costeo.extras no hay fila');
  const sinHora = V.html({ ...est, lista: [{ ...c, costeo: { ...costeo, manoObra: { cantidad: 2, costoUnit: null, importe: 0 }, avisos: ['costoHora'] } }] });
  assert.match(sinHora, /Falta el costo por hora/);
  assert.match(V.html({ ...est, lista: [] }), /La familia todavía no tiene códigos/);
  const variante = { ...BULTO, dueno: COD_ETIQ.dueno, costeo: { base: { tipo: 'codigoBase', plu: '600', cantidad: 6, costoUnit: 1, importe: 6 }, lineas: [], costo: 6 }, fuente: { tipo: 'etiquetado' }, nombres: {}, fuentes: {} };
  assert.doesNotMatch(V.html({ ...est, lista: [c, { ...variante, variante: { deMinorista: '600', tipo: 'bulto' } }], abiertos: ['600'] }), /data-cod="venta"/, 'la variante etiquetada no cambia venta');
});

test('etiquetado: Vista general muestra el nombre de la familia y debajo "Solo etiquetado"', () => {
  const { genModelo: G } = cargar();
  const c = { plu: '600', dueno: { tipo: 'etiquetado', id: 'fe1', nombre: 'Miel' } };
  assert.strictEqual(G.duenoTexto(c), 'Solo etiquetado · Miel');
  assert.strictEqual(G.duenoNombre(c), 'Miel');
  assert.strictEqual(G.duenoTipoTexto(c.dueno), 'Solo etiquetado');
  assert.strictEqual(G.duenoTexto({ dueno: { tipo: 'familia', id: 'f', nombre: 'Secos' } }), 'Familia · Secos');
  assert.strictEqual(G.duenoTexto({ dueno: { tipo: 'receta', id: 'r', nombre: 'Base' } }), 'Receta · Base');
});

// ── Etiquetado: fuente del costo del producto ───────────────────────────────────────────────────
const BASE_FUENTE = { tipo: 'propio', plu: '600', cantidad: 1, costoUnit: 90, importe: 90, fuenteBase: 'sistema', automatico: true, costoSistema: 90, costoUltimaCompra: 120, ingresoHoy: false, fechaUltimaCompra: '2026-06-12' };

test('etiquetado: fuenteCosto en borrador, validación y payload (nunca en variantes)', () => {
  const { codModelo: M } = cargar();
  assert.strictEqual(M.aBorrador(COD_ETIQ).fuenteCosto, null);
  assert.strictEqual(M.aBorrador({ ...COD_ETIQ, fuenteCosto: 'ultimaCompra' }).fuenteCosto, 'ultimaCompra');
  assert.strictEqual(M.aPayload(M.aBorrador(COD_ETIQ), ETIQ).fuenteCosto, null);
  assert.strictEqual(M.aPayload({ ...M.aBorrador(COD_ETIQ), fuenteCosto: 'sistema' }, ETIQ).fuenteCosto, 'sistema');
  assert.deepStrictEqual(plano(M.validar({ ...M.aBorrador(COD_ETIQ), fuenteCosto: 'sistema' }, ETIQ)), []);
  assert.match(M.validar({ ...M.aBorrador(COD_ETIQ), fuenteCosto: 'otra' }, ETIQ).join(' '), /fuente del costo/);
  const v = M.aPayload(M.aBorrador({ ...BULTO, dueno: COD_ETIQ.dueno, fuenteCosto: 'sistema' }), ETIQ);
  assert.ok(!('fuenteCosto' in v));
  assert.strictEqual(M.fechaCorta('2026-06-12'), '12/06');
  assert.strictEqual(M.fechaCorta(null), '');
});

test('etiquetado: form con selector "Costo del producto" y valores de cada fuente', () => {
  const ctx = { window: {}, esc: s => String(s ?? ''), fmtMoney: n => String(n), document: {} };
  vm.createContext(ctx);
  for (const n of ['prod2_ui', 'prod2_codigos_fraccionado', 'prod2_codigos_modelo', 'prod2_codigos_formula', 'prod2_codigos_form']) vm.runInContext(leer(`public/js/${n}.js`), ctx);
  const f = ctx.window.Prod2.codForm.fuenteCostoHtml;
  const h = f(null, BASE_FUENTE);
  assert.match(h, /value="auto"[^>]*checked/);
  assert.match(h, /Sistema<\/b> <span[^>]*>— \$ 90/);
  assert.match(h, /Última compra<\/b> <span[^>]*>— \$ 120 \(12\/06\)/);
  assert.match(h, /pisa a todas/);
  assert.match(f('ultimaCompra', null), /value="ultimaCompra"[^>]*checked/);
  assert.doesNotMatch(f('sistema', null), /\$ \d/, 'sin costeo previo no hay valores');
});

test('etiquetado: desglose muestra la fuente usada, chips y cambio rápido', () => {
  const { codVista: V } = cargar();
  const arma = (base, extra = {}) => V.html({ cargando: false, error: null, seleccion: [], expandidos: ['600'], abiertos: [], mensaje: null, sucio: false, dueno: ETIQ,
    lista: [{ ...COD_ETIQ, costoManual: null, ...extra, nombre: 'Miel', costeo: { base, lineas: [], manoObra: null, avisos: [], faltantes: [], costo: 90 }, fuente: { tipo: 'etiquetado', costoKg: null }, nombres: {}, fuentes: {} }] });
  const sis = arma(BASE_FUENTE);
  assert.match(sis, /Producto 600 \(Sistema\)/);
  assert.match(sis, />auto</);
  assert.doesNotMatch(sis, />hoy</);
  assert.match(sis, /Última compra: \$ 120/);
  assert.match(sis, /data-cod="fuente-costo"[^>]*data-fuente="ultimaCompra"/);
  const uc = arma({ ...BASE_FUENTE, fuenteBase: 'ultimaCompra', automatico: false, ingresoHoy: true, costoUnit: 120 }, { fuenteCosto: 'ultimaCompra' });
  assert.match(uc, /Producto 600 \(Última compra \(12\/06\)\)/);
  assert.match(uc, />hoy</);
  assert.doesNotMatch(uc, />auto</);
  assert.match(uc, /data-fuente="ultimaCompra" aria-pressed="true"/);
  const man = arma({ ...BASE_FUENTE, fuenteBase: 'manual', automatico: false });
  assert.match(man, /Producto 600 \(costo manual\)/);
  assert.doesNotMatch(man, /fuente-costo/);
});
