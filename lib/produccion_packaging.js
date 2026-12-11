'use strict';

// ── Packaging que descuenta una carga de producción ────────────────────────────
// Envase, tapa y etiqueta no van en graneles[]: se descuentan aparte. La regla es una sola y
// la usan la conciliación y el movimiento SiGA (rutas_reservas.js); el CSV del front
// (generarCSVProduccion) la replica porque el HTML no puede requerir este módulo.
//   · envase, tapa, etiqueta e insumos (graneles y demás componentes): cada uno por separado.
//   · Qué ítem consume qué lo definen los Procesos del producto en Planificación y viaja en
//     roles[].consume. Cargas sin marcas (viejas o productos sin procesos con consumos): por
//     nombre del rol, Envasado = insumos + envase + tapa, Etiquetado = etiqueta.
//   · El alta del producto la da cualquier ítem que use envase, tapa o insumos; uno que sólo
//     usa etiqueta es "sólo etiquetado" (se etiqueta stock que ya estaba).
//   · Siempre hace falta alguien cargado en el ítem: sin persona no hay consumo.
// Desde la carga se guardan las cantidades ya calculadas con el CantPorUnidad de la fórmula
// (cantEnvase, cantTapa, etiqueta/etiquetaNombre/cantEtiqueta). Las cargas viejas no las
// tienen: envase/tapa caen a 1 por unidad y la etiqueta a la de la fórmula ACTUAL × cantidad.
// Funciones puras: no tocan SQL ni archivos.

const RE_ROL_ENVASADO    = /envasad/i;
const RE_ROL_ETIQUETADO  = /etiquetad/i;
const RE_NOMBRE_ETIQUETA = /^\s*etiquetas?\b/i;

const redondear4 = n => Math.round((Number(n) || 0) * 1e4) / 1e4;

// El rol tiene que existir Y tener a alguien cargado. roles es la clave nueva; responsables, la vieja.
function tieneRol(reg, re) {
  const roles = Array.isArray(reg && reg.roles) ? reg.roles
              : (Array.isArray(reg && reg.responsables) ? reg.responsables : []);
  return roles.some(x => re.test((x && x.rol) || '') && String((x && x.nombre) || '').trim());
}

const CONSUMOS = ['envase', 'tapa', 'etiqueta', 'insumos'];
const RE_CONSUMO_LEGACY = { insumos: RE_ROL_ENVASADO, envase: RE_ROL_ENVASADO, tapa: RE_ROL_ENVASADO, etiqueta: RE_ROL_ETIQUETADO };

// ¿La carga consume `tipo` (insumos | envase | etiqueta)? Con marcas manda roles[].consume; sin
// ninguna marca en la carga, la regla vieja por nombre del rol.
function consume(reg, tipo) {
  const roles = Array.isArray(reg && reg.roles) ? reg.roles
              : (Array.isArray(reg && reg.responsables) ? reg.responsables : []);
  const conMarcas = roles.some(x => x && Array.isArray(x.consume));
  return roles.some(x => x && String(x.nombre || '').trim() && (conMarcas
    ? Array.isArray(x.consume) && x.consume.includes(tipo)
    : RE_CONSUMO_LEGACY[tipo].test(x.rol || '')));
}

// ¿La carga da de alta el producto? Cualquier consumo de producción (no sólo la etiqueta).
const daAlta = reg => ['insumos', 'envase', 'tapa'].some(t => consume(reg, t));

// Carga sólo de Etiquetado: no da de alta producto ni consume granel/envase/tapa, pero sí la etiqueta.
function esSoloEtiquetado(reg) {
  if (String((reg && reg.plu) || '').trim().toUpperCase() === 'ACT') return false;
  return !daAlta(reg) && consume(reg, 'etiqueta');
}

// Etiqueta de la fórmula (comps de componentesFormulaPorPadre): rubro con ETIQUET o nombre "Etiqueta…".
function etiquetaDeFormula(comps) {
  return (comps || []).find(c =>
    String(c.rubro || '').toUpperCase().includes('ETIQUET') || RE_NOMBRE_ETIQUETA.test(String(c.nombre || ''))
  ) || null;
}

const guardada = v => (v === undefined || v === null || v === '' ? null : Number(v));

// Líneas de packaging que consume el registro: [{ tipo, plu, nombre, cantidad }].
// sinEtiqueta = tiene Etiquetado pero no hay etiqueta guardada ni en la fórmula.
function packagingDeRegistro(reg, comps) {
  const cant = Number(reg && reg.cantFraccionada) || 0;
  const lineas = [];
  let sinEtiqueta = false;
  for (const [tipo, campoCant] of [['envase', 'cantEnvase'], ['tapa', 'cantTapa']]) {
    if (!reg[tipo] || !consume(reg, tipo)) continue;
    const g = guardada(reg[campoCant]);
    lineas.push({ tipo, plu: String(reg[tipo]).replace(/\D/g, '') || null,
                  nombre: reg[`${tipo}Nombre`] || `PLU ${reg[tipo]}`,
                  cantidad: g != null && Number.isFinite(g) ? g : cant });
  }
  if (consume(reg, 'etiqueta')) {
    const g = guardada(reg.cantEtiqueta);
    if (g != null && Number.isFinite(g) && reg.etiqueta) {
      lineas.push({ tipo: 'etiqueta', plu: String(reg.etiqueta).replace(/\D/g, '') || null,
                    nombre: reg.etiquetaNombre || `PLU ${reg.etiqueta}`, cantidad: g });
    } else {
      const et = etiquetaDeFormula(comps);
      if (et) lineas.push({ tipo: 'etiqueta', plu: et.plu, nombre: et.nombre, cantidad: redondear4(cant * (Number(et.cantPorUnidad) || 1)) });
      else sinEtiqueta = true;
    }
  }
  return { lineas, sinEtiqueta };
}

module.exports = { RE_ROL_ENVASADO, RE_ROL_ETIQUETADO, CONSUMOS, tieneRol, consume, daAlta, esSoloEtiquetado, etiquetaDeFormula, packagingDeRegistro };
