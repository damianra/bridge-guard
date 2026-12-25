// Genera scripts/ci-seed.sql: dataset minimo para correr `npm test` en CI
// (el dump completo pesa ~300MB; esto extrae solo lo que los tests tocan).
// Uso: node scripts/gen-ci-seed.mjs > scripts/ci-seed.sql
import pg from 'pg';

const pool = new pg.Pool({
  connectionString:
    process.env.DATABASE_URL_PRODUCTOS ??
    'postgres://mercadoraiz:dev-local-2026@localhost:5432/mercadoraiz-db',
});

const lit = (v) => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v instanceof Date) return `'${v.toISOString()}'`;
  if (Array.isArray(v))
    return v.length ? `ARRAY[${v.map(lit).join(', ')}]` : `'{}'`;
  if (typeof v === 'object') return `'${JSON.stringify(v).replaceAll("'", "''")}'`;
  return `'${String(v).replaceAll("'", "''")}'`;
};

const insert = (table, rows) =>
  rows.length
    ? rows
        .map(
          (r) =>
            `INSERT INTO ${table} (${Object.keys(r).join(', ')}) VALUES (${Object.values(r)
              .map(lit)
              .join(', ')});`,
        )
        .join('\n')
    : `-- ${table}: (sin filas)`;

const TOP_PRODUCTS_SQL = `
  (SELECT producto_id FROM ventas GROUP BY 1 ORDER BY count(*) DESC LIMIT 10)
  UNION (SELECT id FROM productos WHERE sku = 'MR00001')
  UNION (SELECT producto_id FROM ordenes_compra)`;

const { rows: topIds } = await pool.query(TOP_PRODUCTS_SQL);
const ids = topIds.map((r) => r.producto_id);

const q = async (sql, params) => (await pool.query(sql, params)).rows;

const [usuarios, proveedores, productos, pp, ventas, oc, pc] = await Promise.all([
  q('SELECT * FROM usuarios ORDER BY id'),
  q('SELECT * FROM proveedores ORDER BY id'),
  q('SELECT * FROM productos WHERE id = ANY($1)', [ids]),
  q('SELECT * FROM producto_proveedor WHERE producto_id = ANY($1)', [ids]),
  q('SELECT * FROM ventas WHERE producto_id = ANY($1)', [ids]),
  q('SELECT * FROM ordenes_compra ORDER BY id'),
  q('SELECT * FROM precios_competencia WHERE producto_id = ANY($1)', [ids]),
]);

console.log(`-- CI seed minimo para npm test — regenerar: node scripts/gen-ci-seed.mjs
BEGIN;
TRUNCATE usuarios, proveedores, productos, producto_proveedor, ventas,
        ordenes_compra, precios_competencia, refresh_tokens RESTART IDENTITY CASCADE;
${insert('usuarios', usuarios)}
${insert('proveedores', proveedores)}
${insert('productos', productos)}
${insert('producto_proveedor', pp)}
${insert('ventas', ventas)}
${insert('ordenes_compra', oc)}
${insert('precios_competencia', pc)}
COMMIT;`);

await pool.end();
