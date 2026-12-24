import pg from 'pg';

export const poolProductos = new pg.Pool({
  connectionString: process.env.DATABASE_URL_PRODUCTOS,
});

export const poolLog = new pg.Pool({
  connectionString: process.env.DATABASE_URL_LOG,
});

// RW sobre mercadoraiz-db, acotado a usuarios/refresh_tokens (auth).
export const poolAuth = new pg.Pool({
  connectionString: process.env.DATABASE_URL_PRODUCTOS,
});
