import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import productosRouter from './routes/productos.js';
import aiRouter from './routes/ai.js';
import authRouter from './routes/auth.js';
import metricsRouter from './routes/metrics.js';
import healthRouter from './routes/health.js';
import { log } from './utils/logger.js';
import { poolProductos, poolAuth, poolLog } from './config/db.js';
import { offuscator } from './utils/offuscator/engine.js';

const PORT = process.env.PORT ?? 4000;
const app = express();

// Security headers — CSP off: the API serves no HTML (Vite serves the
// frontend separately); defaults (HSTS-ready for TLS-terminated prod).
app.use(helmet({ contentSecurityPolicy: false }));
app.use(
  cors({
    origin: (process.env.CORS_ORIGIN ?? 'http://localhost:5173')
      .split(',')
      .map((s) => s.trim()),
    credentials: true,
  }),
);
app.use(express.json({ limit: '64kb' }));
app.use('/api/auth', authRouter);
app.use('/api/productos', productosRouter);
app.use('/api/ai', aiRouter);
app.use('/api/metrics', metricsRouter);
app.use('/', healthRouter);

// Self-contained container (T38): serve the built frontend when
// dist/ exists — dev still uses the Vite server on :5173.
app.use(express.static('dist'));
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
  res.sendFile('index.html', { root: 'dist' }, (err) => err && next());
});

async function loadDynamicData() {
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

// Audit retention (T35): rows older than AUDIT_RETENTION_DAYS are
// purged at startup and once a day — audit data is sensitive too.
const RETENTION_DAYS = Number(process.env.AUDIT_RETENTION_DAYS ?? 90);
async function purgeOldAuditRows() {
  try {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000);
    const { rowCount } = await poolLog.query(
      'DELETE FROM consultas_log WHERE created_at < $1',
      [cutoff],
    );
    if (rowCount) log.info({ module: 'audit', rows: rowCount, retention_days: RETENTION_DAYS }, 'filas de consultas_log purgadas');
  } catch (err) {
    log.error({ module: 'audit', err: err.message }, 'purge falló');
  }
}

app.listen(PORT, () => {
  log.info({ module: 'api', port: PORT }, `BridgeGuard API en http://localhost:${PORT}`);
  loadDynamicData();
  purgeOldAuditRows();
  setInterval(purgeOldAuditRows, 24 * 60 * 60 * 1000).unref();
});
