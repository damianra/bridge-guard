// Dynamic literals for the offuscator — loaded from the DB at startup
// (and by scripts/eval.js so the golden gate runs the real pipeline).
import { poolProductos, poolAuth } from '../config/db.js';
import { offuscator } from '../utils/offuscator/engine.js';
import { log } from '../utils/logger.js';

export async function loadOffuscatorLiterals() {
  // Each source degrades independently — an auth-DB failure must not
  // leave supplier literals unloaded (they'd leak to the cloud).
  let proveedores = [], contactos = [], empleados = [];
  try {
    // Sin filtro de activo: un proveedor dado de baja puede seguir
    // apareciendo en OCs históricas/pendientes — enmascararlo igual.
    const { rows } = await poolProductos.query(
      'SELECT nombre, contacto FROM proveedores',
    );
    proveedores = rows.map((r) => r.nombre);
    contactos = rows.map((r) => r.contacto);
  } catch (err) {
    log.error({ module: 'offuscator', err: err.message }, 'no se pudieron cargar proveedores');
  }
  try {
    // Employee names are PII too (T31): full name + capitalized parts
    // >=4 chars ("María López" masks whole or by surname; lowercase
    // parts like "reposición" are domain words — skipped).
    const { rows } = await poolAuth.query('SELECT nombre FROM usuarios');
    empleados = rows.flatMap((r) => {
      const partes = String(r.nombre).split(/\s+/)
        .filter((p) => p.length >= 4 && /^[A-ZÁÉÍÓÚÑ]/.test(p));
      return [r.nombre, ...partes];
    });
  } catch (err) {
    log.error({ module: 'offuscator', err: err.message }, 'no se pudieron cargar empleados');
  }
  offuscator.setDynamicData({
    proveedores,
    usuarios: [...contactos, ...empleados],
  });
  log.info({ module: 'offuscator', proveedores: proveedores.length, empleados: empleados.length }, 'literales dinámicos cargados');
}
