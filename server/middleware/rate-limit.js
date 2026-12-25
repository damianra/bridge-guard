import { rateLimit } from 'express-rate-limit';

const json429 = (msg) => (_req, res) => res.status(429).json({ error: msg });

// Login: the per-account lockout (5 attempts → 15 min) stops targeted
// brute force; this caps distributed spraying across accounts/IPs.
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  // Only failed attempts count — demo users share an IP (localhost) and
  // successful logins shouldn't burn quota; spraying is what we throttle.
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  handler: json429('Demasiados intentos de login. Probá de nuevo en unos minutos.'),
});

// Refresh: lax cap against token-spray DoS — invalid attempts are cheap
// (one query + 401) but unbounded floods shouldn't be free.
export const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  handler: json429('Demasiadas solicitudes de refresh. Probá de nuevo en unos minutos.'),
});

// AI endpoints: LLM calls are expensive (Ollama CPU + Devin spawn).
// 60/min per IP is generous for interactive use, caps bursts/abuse.
export const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: json429('Demasiadas consultas. Esperá un momento y reintentá.'),
});
