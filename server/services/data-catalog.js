// Data catalog: what sensitive data EXISTS, what it means, and whether
// masking can protect it. Fed by the DB (same sources the offuscator
// loads) + a static domain table — the classifier consumes the digest
// so it judges with knowledge of the data, not an abstract rubric.
// A future MCP server could wrap this module for tool-capable models.
import { poolProductos, poolAuth } from '../config/db.js';
import { log } from '../utils/logger.js';

// Sensitivity semantics per domain — descriptions are what the
// classifier needs to reason about, not just names.
const DOMAINS = [
  {
    dominio: 'proveedores',
    descripcion: 'nombres, contactos y condiciones comerciales de proveedores',
  },
  {
    dominio: 'productos',
    descripcion: 'SKUs MR#####, precios de venta y costos',
  },
  {
    dominio: 'ordenes_compra',
    descripcion: 'números OC-###, montos, estados de aprobación',
  },
  {
    dominio: 'personas',
    descripcion: 'empleados y contactos de proveedores (PII)',
  },
];

let catalog = null;

export async function loadDataCatalog() {
  const dominios = DOMAINS.map((d) => ({ ...d, ejemplos: [] }));
  try {
    const { rows } = await poolProductos.query(
      'SELECT nombre FROM proveedores ORDER BY proveedor_id LIMIT 3',
    );
    dominios.find((d) => d.dominio === 'proveedores').ejemplos = rows.map((r) => r.nombre);
  } catch (err) {
    log.error({ module: 'catalog', err: err.message }, 'no se pudo cargar muestra de proveedores');
  }
  try {
    const { rows } = await poolAuth.query('SELECT nombre FROM usuarios LIMIT 3');
    dominios.find((d) => d.dominio === 'personas').ejemplos = rows.map((r) => r.nombre);
  } catch (err) {
    log.error({ module: 'catalog', err: err.message }, 'no se pudo cargar muestra de usuarios');
  }
  catalog = dominios;
  return catalog;
}

// Compact digest for the classifier prompt — one line per domain.
// Neutral phrasing by design: an alarmist catalog pushed the model to
// over-classify ROJO (eval 87%). Reference only — rules stay the same.
export function catalogDigest() {
  if (!catalog) return '';
  return catalog
    .map((d) => {
      const ej = d.ejemplos.length ? ` (ej.: ${d.ejemplos.join(', ')})` : '';
      return `- ${d.dominio}: ${d.descripcion}${ej}`;
    })
    .join('\n');
}
