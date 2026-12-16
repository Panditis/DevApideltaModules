'use strict';
// Validación pura de Producción v2. Devuelve objetos nuevos normalizados o tira ErrorProd2 (400).
// La existencia en SIGA la resuelven las rutas pasando `plusValidos` (Set o función plu → bool).
const { ErrorProd2 } = require('./prod2_store');
const { conceptosDe, esSubreceta } = require('./prod2_costeo');
const { descuentoValido } = require('./prod2_precio');

const UNIDADES = ['kg', 'unid'];
const ROLES = ['envase', 'tapa', 'bolsa', 'etiqueta', 'otro'];
const MAX_CONCEPTOS = 30;
const MAX_CONCEPTO = 60;

const falla = msg => { throw new ErrorProd2(msg, 400); };

function plu(v, donde) {
  const s = String(v ?? '').trim();
  if (!/^\d+$/.test(s)) falla(`${donde}: PLU inválido "${v ?? ''}"`);
  return s;
}
function positivo(v, donde) {
  const n = Number(v);
  if (!(Number.isFinite(n) && n > 0)) falla(`${donde}: debe ser un número mayor a 0`);
  return n;
}

function sinRepetidos(lista, donde) {
  const vistos = new Set();
  for (const i of lista) { if (vistos.has(i.plu)) falla(`${donde}: PLU ${i.plu} repetido`); vistos.add(i.plu); }
  return lista;
}

// Fila PLU { plu, cantidad, unidad } o subreceta { recetaId, cantidad (kg) }. recetas (ctx) = todas las guardadas: sin pasar
// no se chequea existencia de la subreceta (el ciclo y la autorreferencia los ve subrecetas()).
function ingredientes(lista, recetas) {
  if (!Array.isArray(lista) || !lista.length) falla('La receta necesita al menos un ingrediente');
  const nombreDe = id => { const r = (recetas || []).find(x => x.id === id); return r ? `"${r.nombre}"` : id; };
  const filas = lista.map((i, n) => {
    const donde = `Ingrediente ${n + 1}`;
    if (esSubreceta(i)) {
      const recetaId = String(i.recetaId).trim();
      if (!recetaId) falla(`${donde}: elegí la receta`);
      if (recetas && !recetas.some(r => r.id === recetaId)) falla(`${donde}: la receta ${recetaId} no existe`);
      return { recetaId, cantidad: positivo(i.cantidad, `${donde} (receta ${nombreDe(recetaId)})`), unidad: 'kg' };
    }
    if (!UNIDADES.includes(i.unidad)) falla(`${donde}: unidad debe ser kg o unid`);
    return { plu: plu(i.plu, donde), cantidad: positivo(i.cantidad, donde), unidad: i.unidad };
  });
  sinRepetidos(filas.filter(i => !esSubreceta(i)), 'Ingredientes');
  const vistas = new Set();
  for (const i of filas.filter(esSubreceta)) {
    if (vistas.has(i.recetaId)) falla(`Ingredientes: la receta ${nombreDe(i.recetaId)} está repetida`);
    vistas.add(i.recetaId);
  }
  return filas;
}

// Autorreferencia y ciclos (directos o indirectos) contra todas las recetas, con la receta nueva en lugar de la guardada.
// Receta sin id (alta) no puede cerrar un ciclo: nadie la referencia todavía.
function subrecetas(receta, recetas = []) {
  if (!receta.id) return;
  const porId = new Map([...recetas.map(r => [r.id, r]), [receta.id, receta]]);
  const nombre = id => (porId.get(id) || {}).nombre ?? id;
  const hijos = id => ((porId.get(id) || {}).ingredientes || []).filter(esSubreceta).map(i => i.recetaId);
  if (hijos(receta.id).includes(receta.id)) falla(`La receta "${receta.nombre}" no puede usarse a sí misma como ingrediente`);
  const visitadas = new Set();
  const camino = id => { // DFS: camino desde id hasta receta.id, o null
    if (id === receta.id) return [id];
    if (visitadas.has(id)) return null;
    visitadas.add(id);
    for (const h of hijos(id)) { const c = camino(h); if (c) return [id, ...c]; }
    return null;
  };
  for (const h of hijos(receta.id)) {
    const c = camino(h);
    if (c) falla(`No se puede usar "${nombre(h)}" en "${receta.nombre}": se forma un ciclo (${[receta.id, ...c].map(nombre).join(' → ')})`);
  }
}

function insumos(lista = []) {
  if (!Array.isArray(lista)) falla('Insumos debe ser una lista');
  return sinRepetidos(lista.map((i, n) => {
    const donde = `Insumo ${n + 1}`;
    if (!ROLES.includes(i.rol)) falla(`${donde}: rol debe ser ${ROLES.join('|')}`);
    return { plu: plu(i.plu, donde), cantidad: positivo(i.cantidad, donde), rol: i.rol };
  }), 'Insumos');
}

function importacion(imp) {
  if (imp == null) return null;
  if (Number.isNaN(Date.parse(imp.fecha))) falla('Importación: fecha inválida');
  if (!Array.isArray(imp.copia)) falla('Importación: falta la copia de la fórmula');
  const kg = imp.kg == null ? 1 : Number(imp.kg); // recetas viejas sin kg → 1
  if (!(Number.isFinite(kg) && kg > 0)) falla('Importación: kg inválido');
  return { pluOrigen: plu(imp.pluOrigen, 'Importación'), kg, fecha: imp.fecha, copia: imp.copia.map(c => ({ ...c })) };
}

// costosIndirectos (receta) / costosEnvasado (familia): lista única [{ concepto, importe $/kg >= 0 }], conceptos sin
// repetir (sin distinguir mayúsculas). null → []; objeto de forma vieja (guardado, p. ej. al aplicar importación) → conceptosDe.
// unidad = la del importe en el mensaje ($/kg; costosExtra de familias de etiquetado: $/unid).
function conceptos(v, donde, unidad = '$/kg') {
  if (v == null) return [];
  if (!Array.isArray(v)) {
    if (typeof v !== 'object') falla(`${donde}: debe ser una lista`);
    return conceptos(conceptosDe(v), donde, unidad);
  }
  if (v.length > MAX_CONCEPTOS) falla(`${donde}: máximo ${MAX_CONCEPTOS} conceptos`);
  const vistos = new Set();
  return v.map((i, n) => {
    const concepto = String((i || {}).concepto ?? '').trim();
    if (!concepto) falla(`${donde} ${n + 1}: falta el concepto`);
    if (concepto.length > MAX_CONCEPTO) falla(`${donde} ${n + 1}: concepto de más de ${MAX_CONCEPTO} caracteres`);
    const clave = concepto.toLowerCase();
    if (vistos.has(clave)) falla(`${donde}: concepto "${concepto}" repetido`);
    vistos.add(clave);
    const importe = i.importe === '' || i.importe == null ? NaN : Number(i.importe);
    if (!(Number.isFinite(importe) && importe >= 0)) falla(`${donde} "${concepto}": importe debe ser un ${unidad} >= 0`);
    return { concepto, importe };
  });
}

// Horas de MO y máquinas (por lote en la receta, cada 100 kg en la familia). Vacío o 0 = sin concepto: manoObraHoras null y la
// máquina no se guarda. maquinaId repetido → 400 (aunque tenga 0 h); inexistente → 400 si se pasa maquinas (costeo.fraccionado.maquinas).
// Campo tiemposMaquina (no `maquinas`: lib/precios_permisos lo oculta y se pisarían las horas al guardar sin precios-config).
const MAX_MAQUINAS = 30;
function horas(v, donde) {
  if (v == null || v === '') return 0;
  const n = Number(v);
  if (!(Number.isFinite(n) && n >= 0)) falla(`${donde}: horas debe ser un número >= 0`);
  return n;
}
function tiempos(entrada, maquinas) {
  const lista = entrada.tiemposMaquina == null ? [] : entrada.tiemposMaquina;
  if (!Array.isArray(lista)) falla('Máquinas: debe ser una lista');
  if (lista.length > MAX_MAQUINAS) falla(`Máquinas: máximo ${MAX_MAQUINAS}`);
  const vistas = new Set();
  const conHoras = lista.map((m, n) => {
    const donde = `Máquina ${n + 1}`;
    const maquinaId = typeof (m || {}).maquinaId === 'string' ? m.maquinaId.trim() : '';
    if (!maquinaId) falla(`${donde}: elegí la máquina`);
    if (vistas.has(maquinaId)) falla(`Máquinas: ${maquinaId} repetida`);
    vistas.add(maquinaId);
    if (maquinas && !maquinas.some(x => x && x.id === maquinaId)) falla(`${donde}: la máquina ${maquinaId} no existe en el costeo de Fraccionado`);
    return { maquinaId, horas: horas(m.horas, donde) };
  }).filter(m => m.horas > 0);
  return { manoObraHoras: horas(entrada.manoObraHoras, 'Mano de obra') || null, tiemposMaquina: conHoras };
}

function existeEnSiga(validos, p) {
  if (!validos) return true;
  return typeof validos === 'function' ? validos(p) : validos.has(p);
}

// entrada → receta normalizada { id?, actualizado?, nombre, ingredientes, rindeKg, mermaPct, insumos, costosIndirectos,
// manoObraHoras, tiemposMaquina, importacion }. maquinas (ctx) = costeo.fraccionado.maquinas (sin pasar → no se chequea que existan).
// recetas (ctx) = todas las guardadas: existencia de subrecetas; autorreferencia y ciclos se chequean siempre (contra [] sin pasar).
function validarReceta(entrada, { plusValidos, maquinas, recetas } = {}) {
  const nombre = String(entrada.nombre ?? '').trim();
  if (!nombre) falla('La receta necesita un nombre');
  const merma = Number(entrada.mermaPct ?? 0);
  if (!(Number.isFinite(merma) && merma >= 0 && merma < 100)) falla('Merma %: debe estar entre 0 y menos de 100');
  const receta = {
    ...(entrada.id ? { id: entrada.id } : {}),
    ...(entrada.actualizado ? { actualizado: entrada.actualizado } : {}),
    nombre,
    ingredientes: ingredientes(entrada.ingredientes, recetas),
    rindeKg: positivo(entrada.rindeKg, 'Rinde kg'),
    mermaPct: merma,
    insumos: insumos(entrada.insumos),
    costosIndirectos: conceptos(entrada.costosIndirectos, 'Costos indirectos'),
    ...tiempos(entrada, maquinas),
    importacion: importacion(entrada.importacion),
  };
  subrecetas(receta, recetas);
  const inexistentes = [...receta.ingredientes, ...receta.insumos].filter(i => !esSubreceta(i)).map(i => i.plu).filter(p => !existeEnSiga(plusValidos, p));
  if (inexistentes.length) falla(`PLU inexistentes en SIGA: ${inexistentes.join(', ')}`);
  return receta;
}

// Regla: un PLU de v2 (plusProd2()) no puede ser ingrediente de otra receta v2.
function validarReglasReceta(receta, plusV2) {
  const prohibidos = receta.ingredientes.filter(i => !esSubreceta(i)).map(i => i.plu).filter(p => plusV2.has(p));
  if (prohibidos.length) falla(`Son productos de Producción v2 y no pueden ser ingredientes: ${prohibidos.join(', ')}`);
}

// ── Códigos ──
// codigo = { plu, dueno:{tipo:'receta'|'familia'|'etiquetado', id}, kgMP, tipo, insumos, margenPct, margenProduccion, venta:'kg'|'presentacion', variante?,
//   descuentoPct (solo mayorista), costoManual + manoObraMin + fuenteCosto (solo etiquetado base) }
// Solo etiquetado: dueño { tipo:'etiquetado', id } de familiasEtiquetado, kgMP null (se ignora), venta presentacion (kg → 400), sin fraccionado.
// Variante bulto/pack: tipo mayorista, dueño heredado del minorista, kgMP null, sin insumos (costo = costo del minorista; `unidades` viejo se ignora).
const TIPOS_CODIGO = ['minorista', 'mayorista'];
const TIPOS_VARIANTE = ['bulto', 'pack'];
const DUENOS = ['receta', 'familia', 'etiquetado'];
const ETIQUETADO = 'etiquetado';
const VENTAS = ['kg', 'presentacion']; // fraccionado (por peso) | producto final (por presentación)

function margen(v, etiqueta = 'Margen %') {
  if (v == null || v === '') return null; // sin definir: lo gestiona la E4
  const n = Number(v);
  if (!(Number.isFinite(n) && n > -100)) falla(`${etiqueta}: debe ser un número mayor a -100`);
  return n;
}

// Descuento % sobre el precio minorista (solo mayoristas): 0 ≤ d < 100, o null (sin definir).
function descuento(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!descuentoValido(n)) falla('Descuento %: debe ser un número entre 0 y menos de 100');
  return n;
}

function venta(v) {
  if (v == null) return 'presentacion';
  if (!VENTAS.includes(v)) falla('venta: debe ser kg o presentacion');
  return v;
}

function dueno(d, datos) {
  if (!d || !DUENOS.includes(d.tipo)) falla('El código necesita un dueño (receta, familia o etiquetado)');
  const id = String(d.id ?? '');
  if (d.tipo === ETIQUETADO && !(datos.familiasEtiquetado || []).some(f => f.id === id)) falla('Familia inexistente');
  if (d.tipo === 'receta' && !datos.recetas.some(r => r.id === id)) falla('Receta dueña inexistente');
  if (d.tipo === 'familia' && !(datos.familias || []).some(f => f.id === id)) falla('Familia inexistente');
  return { tipo: d.tipo, id };
}

function variante(v, datos) {
  if (!TIPOS_VARIANTE.includes(v.tipo)) falla('Variante: tipo debe ser bulto o pack');
  const deMinorista = plu(v.deMinorista, 'Variante');
  const min = datos.codigos.find(c => c.plu === deMinorista);
  if (!min || min.tipo !== 'minorista' || min.variante) falla(`Variante: ${deMinorista} no es un código minorista`);
  return { variante: { deMinorista, tipo: v.tipo }, dueno: { ...min.dueno } };
}

// Dueño único: el PLU no puede ser otro código, ni ingrediente/insumo de una receta v2, ni insumo de otro código.
function reglasPlu(c, datos, esEdicion) {
  if (!esEdicion && datos.codigos.some(o => o.plu === c.plu)) falla(`El PLU ${c.plu} ya es un código de Producción v2`);
  const enReceta = datos.recetas.find(r => [...(r.ingredientes || []), ...(r.insumos || [])].some(i => i.plu != null && String(i.plu) === c.plu));
  if (enReceta) falla(`El PLU ${c.plu} es ingrediente o insumo de una receta v2`);
  if ((datos.familias || []).some(f => f.pluBase === c.plu)) falla(`El PLU ${c.plu} es la materia prima de una familia v2`);
  if (datos.codigos.some(o => o.plu !== c.plu && !o.variante && (o.insumos || []).some(i => i.plu === c.plu))) falla(`El PLU ${c.plu} es insumo de otro código`);
  const plusCod = new Set([c.plu, ...datos.codigos.map(o => o.plu)]);
  const malos = c.insumos.map(i => i.plu).filter(p => plusCod.has(p));
  if (malos.length) falla(`Son códigos de Producción v2 y no pueden ser insumos: ${malos.join(', ')}`);
}

// Un minorista con variantes no puede cambiar de dueño ni dejar de ser minorista (las variantes heredan de él).
function reglasEdicion(c, datos) {
  const previo = datos.codigos.find(o => o.plu === c.plu);
  if (!previo || !datos.codigos.some(o => o.variante && o.variante.deMinorista === c.plu)) return;
  const mismoDueno = previo.dueno && previo.dueno.tipo === c.dueno.tipo && previo.dueno.id === c.dueno.id;
  if (c.tipo !== 'minorista' || c.variante || !mismoDueno) falla(`El código ${c.plu} tiene variantes; sacalas antes de cambiar tipo o dueño`);
}

// fraccionado opcional del código base: { tipo:'maquina', maquinaId, minutos } | { tipo:'manual', minutos, insumo:'propios'|'bolsa' }.
// maquinas = costeo.fraccionado.maquinas (sin pasar → no se chequea que exista). Sin dato → null (no suma nada).
const INSUMOS_MANUAL = ['propios', 'bolsa'];
function fraccionado(f, esVariante, maquinas) {
  if (f == null || f === '') return null;
  if (esVariante) falla('Fraccionado: las variantes bulto/pack no llevan fraccionado');
  if (typeof f !== 'object' || !['maquina', 'manual'].includes(f.tipo)) falla('Fraccionado: tipo debe ser maquina o manual');
  const minutos = f.minutos === '' || f.minutos == null ? NaN : Number(f.minutos);
  if (!(Number.isFinite(minutos) && minutos >= 0)) falla('Fraccionado: minutos debe ser un número >= 0');
  if (f.tipo === 'manual') {
    if (!INSUMOS_MANUAL.includes(f.insumo)) falla('Fraccionado: insumo debe ser propios o bolsa');
    return { tipo: 'manual', minutos, insumo: f.insumo };
  }
  const maquinaId = typeof f.maquinaId === 'string' ? f.maquinaId.trim() : '';
  if (!maquinaId) falla('Fraccionado: elegí la máquina');
  if (maquinas && !maquinas.some(m => m && m.id === maquinaId)) falla(`Fraccionado: la máquina ${maquinaId} no existe en el costeo de Fraccionado`);
  return { tipo: 'maquina', maquinaId, minutos };
}

// null | '' → null; si no, número >= 0 (costoManual $/unid, manoObraMin min/unid).
function noNegativoONull(v, donde) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!(Number.isFinite(n) && n >= 0)) falla(`${donde}: debe ser un número >= 0`);
  return n;
}

// fuenteCosto del PLU propio de un etiquetado: null | '' → null (automático); si no, 'sistema' o 'ultimaCompra'.
const FUENTES_COSTO_ETIQUETADO = ['sistema', 'ultimaCompra'];
function fuenteCosto(v) {
  if (v == null || v === '') return null;
  if (!FUENTES_COSTO_ETIQUETADO.includes(v)) falla('Fuente del costo: debe ser sistema o ultimaCompra');
  return v;
}

// Reglas propias de Solo etiquetado. → campos extra del código base (las variantes no llevan ninguno).
function etiquetado(entrada, esVariante) {
  if (entrada.venta === 'kg') falla('venta: Solo etiquetado se vende por presentación');
  if (entrada.fraccionado != null && entrada.fraccionado !== '') falla('Fraccionado: Solo etiquetado no lleva fraccionado');
  if (esVariante) return {};
  return {
    costoManual: noNegativoONull(entrada.costoManual, 'Costo manual $/unid'), manoObraMin: noNegativoONull(entrada.manoObraMin, 'Mano de obra min/unid'),
    fuenteCosto: fuenteCosto(entrada.fuenteCosto),
  };
}

// entrada → código normalizado. ctx = { plusValidos?, datos: { recetas, familias, codigos }, maquinas? }.
function validarCodigo(entrada, { plusValidos, datos, maquinas } = {}) {
  const tipo = entrada.tipo;
  if (!TIPOS_CODIGO.includes(tipo)) falla('Tipo debe ser minorista o mayorista');
  if (entrada.variante && tipo === 'minorista') falla('Un minorista no puede ser variante bulto/pack');
  const base = entrada.variante ? variante(entrada.variante, datos) : { dueno: dueno(entrada.dueno, datos) };
  const etiq = base.dueno.tipo === ETIQUETADO ? etiquetado(entrada, Boolean(base.variante)) : null;
  const c = {
    plu: plu(entrada.plu, 'Código'),
    ...(entrada.actualizado ? { actualizado: entrada.actualizado } : {}),
    dueno: base.dueno,
    kgMP: entrada.variante || etiq ? null : positivo(entrada.kgMP, 'kg de MP'),
    tipo,
    insumos: entrada.variante ? [] : insumos(entrada.insumos), // variante: los insumos que lleguen se descartan
    margenPct: margen(entrada.margenPct),
    margenProduccion: margen(entrada.margenProduccion, 'Margen de producción %'),
    venta: venta(entrada.venta), // propio de cada código: las variantes no lo heredan
    ...(tipo === 'mayorista' ? { descuentoPct: descuento(entrada.descuentoPct) } : {}), // en minorista se ignora
    ...(base.variante ? { variante: base.variante } : {}),
    ...etiq,
  };
  const fr = fraccionado(entrada.fraccionado, Boolean(base.variante), maquinas);
  if (fr) c.fraccionado = fr;
  const esEdicion = Boolean(entrada.actualizado);
  reglasPlu(c, datos, esEdicion);
  if (esEdicion) reglasEdicion(c, datos);
  // validadoProduccion solo lo escribe POST /validar-produccion: se toma del guardado, nunca de la entrada.
  const guardado = esEdicion && datos && datos.codigos ? datos.codigos.find(o => o.plu === c.plu) : null;
  if (guardado && guardado.validadoProduccion) c.validadoProduccion = guardado.validadoProduccion;
  const inexistentes = [c.plu, ...c.insumos.map(i => i.plu)].filter(p => !existeEnSiga(plusValidos, p));
  if (inexistentes.length) falla(`PLU inexistentes en SIGA: ${inexistentes.join(', ')}`);
  return c;
}

// ── Familias (solo envasado) ──
// familia = { id?, actualizado?, nombre, pluBase, costoBaseManual: null|$/kg, costosEnvasado: [{ concepto, importe }] $/kg,
//   manoObraHoras, tiemposMaquina (horas cada 100 kg) }

// ctx = { plusValidos? (existencia SIGA), plusV2? (Set de PLU de códigos v2: no pueden ser pluBase), maquinas? (como en la receta) }.
function validarFamilia(entrada, { plusValidos, plusV2, maquinas } = {}) {
  const nombre = String(entrada.nombre ?? '').trim();
  if (!nombre) falla('La familia necesita un nombre');
  const manual = entrada.costoBaseManual;
  const costoBaseManual = manual == null || manual === '' ? null : Number(manual);
  if (costoBaseManual != null && !(Number.isFinite(costoBaseManual) && costoBaseManual >= 0)) falla('Costo base manual: debe ser un $/kg >= 0');
  const familia = {
    ...(entrada.id ? { id: entrada.id } : {}),
    ...(entrada.actualizado ? { actualizado: entrada.actualizado } : {}),
    nombre,
    pluBase: plu(entrada.pluBase, 'PLU base'),
    costoBaseManual,
    costosEnvasado: conceptos(entrada.costosEnvasado, 'Costos de envasado'),
    ...tiempos(entrada, maquinas),
  };
  if (!existeEnSiga(plusValidos, familia.pluBase)) falla(`PLU inexistentes en SIGA: ${familia.pluBase}`);
  if (plusV2 && plusV2.has(familia.pluBase)) falla(`El PLU ${familia.pluBase} es un código de Producción v2 y no puede ser materia prima`);
  return familia;
}

// ── Familias de Solo etiquetado ──
// familia = { id?, actualizado?, nombre, costosExtra: [{ concepto, importe $/unid >= 0 }] } (compartidos por sus códigos).
function validarFamiliaEtiquetado(entrada) {
  const nombre = String(entrada.nombre ?? '').trim();
  if (!nombre) falla('La familia necesita un nombre');
  return {
    ...(entrada.id ? { id: entrada.id } : {}),
    ...(entrada.actualizado ? { actualizado: entrada.actualizado } : {}),
    nombre,
    costosExtra: conceptos(entrada.costosExtra, 'Costos extra', '$/unid'),
  };
}

module.exports = { validarReceta, validarReglasReceta, validarCodigo, validarFamilia, validarFamiliaEtiquetado, validarInsumos: insumos, UNIDADES, ROLES };
