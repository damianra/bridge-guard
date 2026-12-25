import pg from 'pg';

export const poolProductos = new pg.Pool({
  connectionString: process.env.DATABASE_URL_PRODUCTOS,
});

export const poolLog = new pg.Pool({
  connectionString: process.env.DATABASE_URL_LOG,
});
