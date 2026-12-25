// /api/auth — login emite access JWT + cookies refresh (httpOnly) y
// csrf (legible); refresh rota con CSRF double-submit; logout revoca.
// Port del auth de mercado-raiz adaptado a Express Router.
import { Router } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  autenticar,
  emitirRefresh,
  firmarAccessToken,
  getRefreshVigente,
  publico,
  revocarRefresh,
  rotarRefresh,
} from '../models/auth.js';
import { requireAuth } from '../middleware/auth.js';
import { loginLimiter, refreshLimiter } from '../middleware/rate-limit.js';

const router = Router();

const COOKIE_REFRESH = 'mr_refresh';
const COOKIE_CSRF = 'mr_csrf';
const REFRESH_PATH = '/api/auth';

const esProd = () => process.env.NODE_ENV === 'production';

const cookieRefresh = (valor, maxAgeSeg) =>
  `${COOKIE_REFRESH}=${valor}; HttpOnly; SameSite=Strict; Path=${REFRESH_PATH}` +
  (esProd() ? '; Secure' : '') +
  (maxAgeSeg !== undefined ? `; Max-Age=${maxAgeSeg}` : '');

// Cookie CSRF legible por el front (NO httpOnly) — el cliente la lee
// y la manda como X-CSRF-Token. Path=/ porque document.cookie solo
// expone cookies cuyo Path cubre la página. No es credencial: la
// seguridad está en el hash persistido y en SameSite=Strict.
const cookieCsrf = (valor, maxAgeSeg) =>
  `${COOKIE_CSRF}=${valor}; SameSite=Strict; Path=/` +
  (esProd() ? '; Secure' : '') +
  (maxAgeSeg !== undefined ? `; Max-Age=${maxAgeSeg}` : '');

const leerCookie = (req, nombre) => {
  const raw = req.headers.cookie ?? '';
  for (const par of raw.split(';')) {
    const [k, ...v] = par.trim().split('=');
    if (k !== nombre) continue;
    try {
      return decodeURIComponent(v.join('='));
    } catch {
      return null;
    }
  }
  return null;
};

const badRequest = (res, msg) => res.status(400).json({ error: msg });
const generica401 = (res) =>
  res.status(401).json({ error: 'credenciales inválidas' });

// POST /api/auth/login {email, password} → {access_token, usuario}
// + Set-Cookie refresh/csrf. 401 genérica idéntica ante cualquier
// fallo (sin oráculo de usuario).
router.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return badRequest(res, 'email y password son requeridos');
  }
  const usuario = await autenticar(email.trim().toLowerCase(), password);
  if (!usuario) return generica401(res);

  const { refresh, csrf } = await emitirRefresh(usuario.id, req);
  res.setHeader('Set-Cookie', [
    cookieRefresh(refresh, 7 * 86_400),
    cookieCsrf(csrf, 7 * 86_400),
  ]);
  res.json({
    access_token: await firmarAccessToken(usuario),
    usuario: publico(usuario),
  });
});

// POST /api/auth/refresh — cookie refresh + X-CSRF-Token → par rotado.
router.post('/refresh', refreshLimiter, async (req, res) => {
  try {
    const { usuario, refresh: nuevo, csrf } = await rotarRefresh(
      leerCookie(req, COOKIE_REFRESH),
      req.headers['x-csrf-token'],
      req,
    );
    res.setHeader('Set-Cookie', [
      cookieRefresh(nuevo, 7 * 86_400),
      cookieCsrf(csrf, 7 * 86_400),
    ]);
    res.json({
      access_token: await firmarAccessToken(usuario),
        usuario: publico(usuario),
    });
  } catch (e) {
    // Sesión muerta: limpiar las cookies para que no reintente.
    res.setHeader('Set-Cookie', [cookieRefresh('', 0), cookieCsrf('', 0)]);
    res.status(e.status ?? 401).json({ error: e.error ?? 'sesión expirada' });
  }
});

// POST /api/auth/logout — si el refresh está vigente exige el
// X-CSRF-Token (double-submit); sesión ya muerta → idempotente.
router.post('/logout', async (req, res) => {
  const cookieToken = leerCookie(req, COOKIE_REFRESH);
  const vigente = await getRefreshVigente(cookieToken);
  if (vigente) {
    const csrf = req.headers['x-csrf-token'];
    const hash = createHash('sha256').update(String(csrf ?? '')).digest('hex');
    const ok =
      csrf && hash.length === vigente.csrf_hash.length &&
      timingSafeEqual(Buffer.from(hash), Buffer.from(vigente.csrf_hash));
    if (!ok) return res.status(403).json({ error: 'csrf token inválido' });
  }
  await revocarRefresh(cookieToken);
  res.setHeader('Set-Cookie', [cookieRefresh('', 0), cookieCsrf('', 0)]);
  res.json({ ok: true });
});

// GET /api/auth/me — requireAuth ya dejó req.usuario.
router.get('/me', requireAuth, (req, res) => {
  res.json({ usuario: publico(req.usuario) });
});

export default router;
