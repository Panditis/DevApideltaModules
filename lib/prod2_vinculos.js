'use strict';
// Candidatos bulto/pack de un minorista v2: productos de SIGA del rubro 'Almacen Bultos/Cajas' cuya fórmula activa tiene
// un único componente = el minorista. `vinculos` = salida de armarVinculos (lib/precios_pack_bulto, puro); en el server
// la arma vinculosPackBulto de lib/precios_consultas (query SIGA + armarVinculos), inyectada como dep.
// Respaldo manual: crear el código variante a mano con PLU + unidades.
function candidatosVariante(pluMinorista, vinculos, plusCargados = new Set()) {
  return (vinculos || [])
    .filter(v => v.basePlu === String(pluMinorista) && !v.granel)
    .map(v => ({ plu: v.plu, nombre: v.nombre, tipo: v.tipo, unidades: v.cantidad, yaCargado: plusCargados.has(v.plu) }));
}

module.exports = { candidatosVariante };
