import { Router } from 'express';
import { poolProductos, poolAuth, poolLog } from '../config/db.js';

const router = Router();
const OLLAMA_URL = process.env.OLLAMA_URL ?? 'http://localhost:11434';
const PROBE_MS = 2500;

const probe = async (name, fn) => {
  const t0 = Date.now();
  try {
    await Promise.race([
      fn(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), PROBE_MS)),
    ]);
    return [name, { ok: true, ms: Date.now() - t0 }];
  } catch (err) {
    return [name, { ok: false, ms: Date.now() - t0, error: err.message }];
  }
};

// Liveness: process is up — never probes dependencies.
router.get('/health', (_req, res) => res.json({ ok: true, uptime_s: Math.floor(process.uptime()) }));

// Readiness: every dependency the request path needs must answer.
router.get('/ready', async (_req, res) => {
  const checks = Object.fromEntries(await Promise.all([
    probe('db_productos', () => poolProductos.query('SELECT 1')),
    probe('db_auth', () => poolAuth.query('SELECT 1')),
    probe('db_log', () => poolLog.query('SELECT 1')),
    probe('ollama', async () => {
      const r = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(PROBE_MS) });
      if (!r.ok) throw new Error(`http ${r.status}`);
    }),
  ]));
  const ready = Object.values(checks).every((c) => c.ok);
  res.status(ready ? 200 : 503).json({ ready, checks });
});

export default router;
