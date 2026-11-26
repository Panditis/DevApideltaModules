'use strict';
// ── Costos compartidos (MO $/h y energía $/kWh) en data/costeo.json (spec docs/specs/prod2_mo_maquinas.md) ──
// Se corre A MANO, una vez por instalación (dev y prod), con el server ya en la versión nueva:
//   node scripts/migrar_costos_compartidos.js [ruta/a/costeo.json]
// Crea costeo.compartidos (con el MO y la energía de Fraccionado; si faltan, 9000 y 200) y borra la raíz costoHora y
// fraccionado.{costoHora, valorEnergiaKwh} (lib/precios_costos_compartidos migrarCostosCompartidos). Idempotente. Backup
// <ruta>.bak-costos-compartidos antes de escribir; si ya existe no se pisa (es el original). Escritura atómica (tmp + rename).
const fs = require('fs');
const path = require('path');
const { migrarCostosCompartidos } = require('../lib/precios_costos_compartidos');

function main(ruta = path.join(__dirname, '..', 'data', 'costeo.json')) {
  if (!fs.existsSync(ruta)) throw new Error(`no existe ${ruta}`);
  const actual = JSON.parse(fs.readFileSync(ruta, 'utf8')); // roto → tira antes de tocar nada
  const r = migrarCostosCompartidos(actual);
  if (!r) return 'ya migrado: sin cambios';
  const bak = `${ruta}.bak-costos-compartidos`;
  if (!fs.existsSync(bak)) fs.copyFileSync(ruta, bak);
  const tmp = `${ruta}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(r.costeo, null, 2), 'utf8');
  fs.renameSync(tmp, ruta);
  return `migrado: ${r.claves.join(', ')}; compartidos = ${JSON.stringify(r.costeo.compartidos)} (backup ${path.basename(bak)})`;
}

if (require.main === module) {
  try {
    console.log(main(process.argv[2]));
  } catch (err) {
    console.error('[migrar_costos_compartidos]', err.message);
    process.exitCode = 1;
  }
}

module.exports = { main };
