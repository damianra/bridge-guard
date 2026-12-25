import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { log } from './logger.js';

// AES-256-GCM at-rest encryption for sensitive audit columns
// (prompt_original, respuesta_final). Format: enc:v1:<iv>:<tag>:<ct> b64.
// Without AUDIT_ENCRYPTION_KEY values are stored plaintext — dev default;
// production must set a 64-hex-char key (or any string, hashed to 32B).
const PREFIX = 'enc:v1:';
const KEY_ENV = process.env.AUDIT_ENCRYPTION_KEY;

const key = KEY_ENV
  ? KEY_ENV.length === 64 && /^[0-9a-f]+$/i.test(KEY_ENV)
    ? Buffer.from(KEY_ENV, 'hex')
    : createHash('sha256').update(KEY_ENV).digest()
  : null;

if (!key) {
  log.warn({ module: 'audit-crypto' }, 'AUDIT_ENCRYPTION_KEY no configurada — consultas_log se guarda en texto plano (solo dev)');
}

export function encryptField(plain) {
  if (!key || typeof plain !== 'string') return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `${PREFIX}${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ct.toString('base64')}`;
}

export function decryptField(value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
  if (!key) return '<cifrado: falta AUDIT_ENCRYPTION_KEY>';
  const [iv, tag, ct] = value.slice(PREFIX.length).split(':').map((p) => Buffer.from(p, 'base64'));
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return '<cifrado: clave incorrecta o datos corruptos>';
  }
}
