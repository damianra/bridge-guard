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
import { poolLog } from './config/db.js';
import { loadDataCatalog } from './services/data-catalog.js';
import { loadOffuscatorLiterals } from './services/dynamic-data.js';

const PORT = process.env.PORT ?? 4000;
const app = express();

// T59: behind the internal reverse proxy every request arrives with
// the proxy's IP — rate limiters (login/AI/refresh) would collapse to
// a single client. TRUST_PROXY=1 trusts the first X-Forwarded-For hop;
// unset keeps direct-connection semantics. N must equal the REAL hop
// count — higher re-opens XFF spoofing.
const trustProxy = Number(process.env.TRUST_PROXY);
if (trustProxy > 0) {
  app.set('trust proxy', Math.floor(trustProxy));
  log.info({ module: 'api', trust_proxy: Math.floor(trustProxy) }, 'trust proxy habilitado');
} else if (process.env.TRUST_PROXY && Number.isNaN(trustProxy)) {
  log.warn({ module: 'api', value: process.env.TRUST_PROXY }, 'TRUST_PROXY no numérico — ignorado');
}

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
  loadOffuscatorLiterals();
  loadDataCatalog();
  purgeOldAuditRows();
  setInterval(purgeOldAuditRows, 24 * 60 * 60 * 1000).unref();
});
