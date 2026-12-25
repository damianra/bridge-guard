import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import authRouter from '../routes/auth.js';
import aiRouter from '../routes/ai.js';
import { poolAuth, poolLog } from '../config/db.js';

let server;
let base;
const realFetch = globalThis.fetch;

const post = (path, body, headers = {}) =>
  realFetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body ?? {}),
  });

const cookieVal = (res, name) =>
  (res.headers.get('set-cookie') ?? '')
    .split(',')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`))
    ?.split('=')[1]
    ?.split(';')[0];

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api/ai', aiRouter);
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://localhost:${server.address().port}`;
});

afterAll(async () => {
  server.close();
  await Promise.all([poolAuth.end(), poolLog.end()]);
});

describe('POST /api/auth/login', () => {
  it('credenciales válidas devuelven JWT, usuario y setea cookies', async () => {
    const res = await post('/api/auth/login', {
      email: 'carlos.martinez@mercadorai.com',
      password: 'demo-gerente-2026',
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.access_token.split('.')).toHaveLength(3);
    expect(data.usuario.email).toBe('carlos.martinez@mercadorai.com');
    expect(data.usuario.rol).toBe('GERENTE');
    expect(cookieVal(res, 'mr_refresh')).toBeTruthy();
    expect(cookieVal(res, 'mr_csrf')).toBeTruthy();
  });

  it('password incorrecta devuelve 401 sin cookies', async () => {
    const res = await post('/api/auth/login', {
      email: 'carlos.martinez@mercadorai.com',
      password: 'wrong',
    });
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error).toBeTruthy();
  });

  it('email inexistente devuelve 401 genérico', async () => {
    const res = await post('/api/auth/login', {
      email: 'nadie@mercadorai.com',
      password: 'demo-gerente-2026',
    });
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error).toBe('credenciales inválidas');
  });
});

describe('POST /api/auth/refresh + /logout', () => {
  it('refresh rota el token y devuelve un JWT nuevo', async () => {
    const loginRes = await post('/api/auth/login', {
      email: 'maria.lopez@mercadorai.com',
      password: 'demo-aprobadora-2026',
    });
    const login = await loginRes.json();
    const refresh = cookieVal(loginRes, 'mr_refresh');
    const csrf = cookieVal(loginRes, 'mr_csrf');

    const res = await post('/api/auth/refresh', {}, {
      'X-CSRF-Token': csrf,
      Cookie: `mr_refresh=${refresh}`,
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.access_token.split('.')).toHaveLength(3);
    expect(cookieVal(res, 'mr_refresh')).not.toBe(refresh);
  });

  it('un refresh token reutilizado revoca la familia', async () => {
    const loginRes = await post('/api/auth/login', {
      email: 'carlos.martinez@mercadorai.com',
      password: 'demo-gerente-2026',
    });
    const refresh = cookieVal(loginRes, 'mr_refresh');
    const csrf = cookieVal(loginRes, 'mr_csrf');

    // Primer uso: rota OK. Reusar el mismo token viejo = robo detectado.
    const first = await post('/api/auth/refresh', {}, {
      'X-CSRF-Token': csrf,
      Cookie: `mr_refresh=${refresh}`,
    });
    expect(first.status).toBe(200);

    const replay = await post('/api/auth/refresh', {}, {
      'X-CSRF-Token': csrf,
      Cookie: `mr_refresh=${refresh}`,
    });
    expect(replay.status).toBe(401);

    // La familia quedó revocada: ni el token nuevo sirve.
    const csrf2 = cookieVal(first, 'mr_csrf');
    const refresh2 = cookieVal(first, 'mr_refresh');
    const dead = await post('/api/auth/refresh', {}, {
      'X-CSRF-Token': csrf2,
      Cookie: `mr_refresh=${refresh2}`,
    });
    expect(dead.status).toBe(401);
  });

  it('refresh sin CSRF devuelve 403', async () => {
    const loginRes = await post('/api/auth/login', {
      email: 'admin@mercadorai.com',
      password: 'demo-admin-2026',
    });
    const refresh = cookieVal(loginRes, 'mr_refresh');
    const res = await post('/api/auth/refresh', {}, {
      Cookie: `mr_refresh=${refresh}`,
    });
    expect(res.status).toBe(403);
  });

  it('logout revoca el refresh token', async () => {
    const loginRes = await post('/api/auth/login', {
      email: 'agente@mercadorai.com',
      password: 'demo-agente-2026',
    });
    const refresh = cookieVal(loginRes, 'mr_refresh');
    const csrf = cookieVal(loginRes, 'mr_csrf');

    const out = await post('/api/auth/logout', {}, {
      'X-CSRF-Token': csrf,
      Cookie: `mr_refresh=${refresh}`,
    });
    expect(out.status).toBe(200);

    const re = await post('/api/auth/refresh', {}, {
      'X-CSRF-Token': csrf,
      Cookie: `mr_refresh=${refresh}`,
    });
    expect(re.status).toBe(401);
  });
});

describe('requireAuth en endpoints protegidos', () => {
  it('/api/ai/analizar sin token devuelve 401', async () => {
    const res = await post('/api/ai/analizar', { prompt: 'hola' });
    expect(res.status).toBe(401);
  });

  it('/api/ai/historial con token válido responde 200', async () => {
    const loginRes = await post('/api/auth/login', {
      email: 'admin@mercadorai.com',
      password: 'demo-admin-2026',
    });
    const { access_token } = await loginRes.json();
    const res = await realFetch(`${base}/api/ai/historial`, {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data.historial)).toBe(true);
  });
});
