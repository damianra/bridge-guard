// Auth — ported from mercado-raiz server/models/auth.model.js.
// scrypt passwords (native crypto, $scrypt$ format shared with
// mercado-raiz hashes), JWT HS256 15m via jose with token_version
// invalidation, opaque rotating refresh tokens (family reuse
// detection), login lockout with timing-oracle dummy verify.

import crypto, {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { poolAuth } from '../config/db.js';
import { log } from '../utils/logger.js';

// --- Passwords (scrypt, formato $scrypt$N,r,p$salt$hash) ---

const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 64;

export const MIN_PASSWORD_LENGTH = 12;

export function hashPassword(password) {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, KEY_LEN, SCRYPT);
  const params = `N=${SCRYPT.N},r=${SCRYPT.r},p=${SCRYPT.p}`;
  return `$scrypt$${params}$${salt.toString('base64')}$${key.toString('base64')}`;
}

// Constant-time verify. Supports $scrypt$ (native, emitted by
// hashPassword) and $argon2id$ (legacy — the usuarios table is
// shared with mercado-raiz). Malformed hash → false, never throws —
// attacker can't distinguish "user without hash" from "bad password".
const argon2Sync = crypto.argon2Sync;
export function verifyPassword(password, stored) {
  const partes = String(stored ?? '').split('$');
  // ['', 'scrypt', 'N=…,r=…,p=…', saltB64, keyB64]
  if (partes.length !== 5) return false;
  const params = Object.fromEntries(partes[2].split(',').map((kv) => kv.split('=')));
  const salt = Buffer.from(partes[3], 'base64');
  const esperado = Buffer.from(partes[4], 'base64');
  let key;
  try {
    if (partes[1] === 'scrypt') {
      key = scryptSync(password, salt, esperado.length, {
        N: Number(params.N),
        r: Number(params.r),
        p: Number(params.p),
      });
    } else if (partes[1] === 'argon2id' && argon2Sync) {
      key = argon2Sync('argon2id', {
        message: password,
        nonce: salt,
        parallelism: Number(params.p),
        tagLength: esperado.length,
        memory: Number(params.m),
        passes: Number(params.t),
      });
    } else {
      return false;
    }
  } catch {
    return false;
  }
  return key.length === esperado.length && timingSafeEqual(key, esperado);
}

// --- JWT (access token, 15 min) ---

let warnSinSecret = false;
const secret = () => {
  const s = process.env.JWT_SECRET || 'dev-only-jwt-secret-do-not-use-in-prod';
  if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET && !warnSinSecret) {
    warnSinSecret = true;
    log.warn({ module: 'auth' }, 'JWT_SECRET no configurado — usando secreto dev inseguro');
  }
  return new TextEncoder().encode(s);
};

export async function firmarAccessToken(usuario) {
  return new SignJWT({ rol: usuario.rol, token_version: usuario.token_version })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(usuario.id))
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(secret());
}

export async function verificarAccessToken(token) {
  const { payload } = await jwtVerify(token, secret());
  return payload; // { sub, rol, token_version, iat, exp }
}

// --- Refresh tokens opacos ---

const REFRESH_TTL_DIAS = 7;
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const nuevoSecreto = () => randomBytes(32).toString('base64url');
const hashEq = (a, b) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function insertarRefresh(usuarioId, familia, csrf, req) {
  const secreto = nuevoSecreto();
  await poolAuth.query(
    `INSERT INTO refresh_tokens
     (usuario_id, token_hash, familia, csrf_hash, expira_en, user_agent, ip)
     VALUES ($1, $2, $3, $4, now() + interval '${REFRESH_TTL_DIAS} days', $5, $6)`,
    [
      usuarioId,
      sha256(secreto),
      familia,
      sha256(csrf),
      req?.headers?.['user-agent'] ?? null,
      req?.ip ?? null,
    ],
  );
  // El token viaja como familia.secreto — la familia en claro permite
  // detectar reutilización sin escanear la tabla.
  return `${familia}.${secreto}`;
}

// Emite par (refresh cookie value, csrf token) para una familia nueva.
export async function emitirRefresh(usuarioId, req) {
  const familia = randomBytes(16).toString('base64url');
  const csrf = nuevoSecreto();
  return { refresh: await insertarRefresh(usuarioId, familia, csrf, req), csrf };
}

// Rota el refresh de la cookie. Devuelve {usuario, refresh, csrf} o
// lanza {status:401|403}. Reuse detection: token de familia conocida
// pero no vigente → revoca TODA la familia (alguien re-usó un token
// viejo).
export async function rotarRefresh(cookieToken, csrfHeader, req) {
  const [familia] = String(cookieToken ?? '').split('.');
  if (!familia) throw { status: 401, error: 'sesión expirada' };

  const { rows: [row] } = await poolAuth.query(
    `SELECT * FROM refresh_tokens
     WHERE token_hash = $1 AND revocado = 0 AND expira_en > now()`,
    [sha256(cookieToken.split('.')[1] ?? '')],
  );

  if (!row) {
    // ¿La familia existe? → reutilización de un token ya rotado:
    // posible robo — se revoca la familia entera.
    const { rows: [{ c }] } = await poolAuth.query(
      'SELECT COUNT(*) AS c FROM refresh_tokens WHERE familia = $1',
      [familia],
    );
    if (Number(c) > 0) {
      await poolAuth.query('UPDATE refresh_tokens SET revocado = 1 WHERE familia = $1', [familia]);
    }
    throw { status: 401, error: 'sesión expirada' };
  }

  // CSRF double-submit: el header debe matchear el hash persistido.
  if (!csrfHeader || !hashEq(sha256(csrfHeader), row.csrf_hash)) {
    throw { status: 403, error: 'csrf token inválido' };
  }

  const { rows: [usuario] } = await poolAuth.query(
    'SELECT * FROM usuarios WHERE id = $1 AND activo = 1',
    [row.usuario_id],
  );
  if (!usuario) throw { status: 401, error: 'sesión expirada' };

  // Rotación: el viejo queda revocado, entra uno nuevo de la familia.
  await poolAuth.query('UPDATE refresh_tokens SET revocado = 1 WHERE id = $1', [row.id]);
  const csrf = nuevoSecreto();
  const refresh = await insertarRefresh(usuario.id, row.familia, csrf, req);
  return { usuario, refresh, csrf };
}

export async function revocarRefresh(cookieToken) {
  if (!cookieToken) return;
  await poolAuth.query('UPDATE refresh_tokens SET revocado = 1 WHERE token_hash = $1', [
    sha256(String(cookieToken).split('.')[1] ?? ''),
  ]);
}

// Para logout con CSRF: devuelve la fila vigente del refresh de la
// cookie, o null si ya murió/nunca existió.
export async function getRefreshVigente(cookieToken) {
  if (!cookieToken) return null;
  const { rows: [row] } = await poolAuth.query(
    `SELECT * FROM refresh_tokens
     WHERE token_hash = $1 AND revocado = 0 AND expira_en > now()`,
    [sha256(String(cookieToken).split('.')[1] ?? '')],
  );
  return row ?? null;
}

// --- Login con lockout ---

const MAX_INTENTOS = 5;
const BLOQUEO_MIN = 15;
// Hash precalculado de un string aleatorio — se verifica cuando el
// email no existe o el usuario está inactivo para que la latencia
// del 401 no delate si el usuario existe (anti oráculo de timing).
const DUMMY_HASH =
  '$scrypt$N=16384,r=8,p=1$hxmrVMe2rTyjhj4OWFzMnA==$' +
  '+3p62UBKA+A6n4MUoIhpi72wziJkNrNPUqH96D9VrlIcmjYq4QZoVhV5EgtMKIELXyNGskHSACCVYuJNROWF6g==';

export async function getUsuarioPorEmail(email) {
  const { rows: [u] } = await poolAuth.query(
    'SELECT * FROM usuarios WHERE email = $1',
    [email],
  );
  return u ?? null;
}

// Devuelve el usuario autenticado o null (401 genérica afuera — sin
// oráculo de "el email existe pero la password no").
export async function autenticar(email, password) {
  const usuario = await getUsuarioPorEmail(email);
  const ahora = Date.now();

  // Bloqueo vencido → se re-arma el contador en 0.
  if (usuario?.bloqueado_hasta && new Date(usuario.bloqueado_hasta).getTime() <= ahora) {
    await poolAuth.query(
      'UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = $1',
      [usuario.id],
    );
    usuario.intentos_fallidos = 0;
    usuario.bloqueado_hasta = null;
  }

  const bloqueado =
    usuario?.bloqueado_hasta && new Date(usuario.bloqueado_hasta).getTime() > ahora;
  if (!usuario || !usuario.activo || bloqueado) {
    verifyPassword(password, DUMMY_HASH);
    return null;
  }

  if (!verifyPassword(password, usuario.password_hash)) {
    const intentos = usuario.intentos_fallidos + 1;
    const bloqueo =
      intentos >= MAX_INTENTOS ? new Date(ahora + BLOQUEO_MIN * 60_000) : null;
    await poolAuth.query(
      `UPDATE usuarios SET intentos_fallidos = $1,
       bloqueado_hasta = coalesce($2::timestamptz, bloqueado_hasta)
       WHERE id = $3`,
      [intentos, bloqueo, usuario.id],
    );
    return null;
  }

  await poolAuth.query(
    'UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL, ultimo_login = now() WHERE id = $1',
    [usuario.id],
  );
  return { ...usuario, intentos_fallidos: 0 };
}

// Usuario vigente para requireAuth: existe, activo y token_version
// al día (un cambio de rol/password invalida JWTs emitidos antes).
export async function usuarioParaToken(payload) {
  if (!payload?.sub) return null;
  const { rows: [u] } = await poolAuth.query(
    `SELECT id, email, nombre, rol, avatar_url, token_version
     FROM usuarios WHERE id = $1 AND activo = 1`,
    [Number(payload.sub)],
  );
  if (!u || u.token_version !== payload.token_version) return null;
  return u;
}

export const publico = (u) => ({
  id: u.id,
  email: u.email,
  nombre: u.nombre,
  rol: u.rol,
  avatar_url: u.avatar_url,
});
