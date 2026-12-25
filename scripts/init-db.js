import 'dotenv/config';
import pg from 'pg';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const adminUrl = process.env.DATABASE_URL_PRODUCTOS ||
  'postgres://mercadoraiz:dev-local-2026@localhost:5432/mercadoraiz-db';
const logUrl = process.env.DATABASE_URL_LOG ||
  'postgres://mercadoraiz:dev-local-2026@localhost:5432/bridgeguard';

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();

const { rows } = await admin.query(
  "SELECT 1 FROM pg_database WHERE datname = 'bridgeguard'",
);
if (rows.length === 0) {
  await admin.query('CREATE DATABASE bridgeguard');
  console.log('Database bridgeguard creada');
} else {
  console.log('Database bridgeguard ya existe');
}
await admin.query(readFileSync(join(__dirname, 'views.sql'), 'utf8'));
console.log('Vistas de análisis listas en mercadoraiz-db');
await admin.end();

const logDb = new pg.Client({ connectionString: logUrl });
await logDb.connect();
await logDb.query(readFileSync(join(__dirname, 'init.sql'), 'utf8'));
console.log('Tabla consultas_log lista');
await logDb.end();
