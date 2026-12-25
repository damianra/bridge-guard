import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

async function importFresh(key) {
  vi.resetModules();
  if (key === undefined) delete process.env.AUDIT_ENCRYPTION_KEY;
  else process.env.AUDIT_ENCRYPTION_KEY = key;
  return import('../utils/audit-crypto.js');
}

describe('audit-crypto (T35)', () => {
  afterEach(() => { delete process.env.AUDIT_ENCRYPTION_KEY; });

  it('encripta y desencripta con round-trip exacto', async () => {
    const { encryptField, decryptField } = await importFresh(KEY);
    const enc = encryptField('prompt con datos sensibles y $1.450');
    expect(enc).toMatch(/^enc:v1:/);
    expect(enc).not.toContain('sensibles');
    expect(decryptField(enc)).toBe('prompt con datos sensibles y $1.450');
  });

  it('IVs aleatorios: mismo input produce ciphertexts distintos', async () => {
    const { encryptField } = await importFresh(KEY);
    expect(encryptField('x')).not.toBe(encryptField('x'));
  });

  it('sin key: passthrough plaintext (dev)', async () => {
    const { encryptField, decryptField } = await importFresh(undefined);
    expect(encryptField('texto')).toBe('texto');
    expect(decryptField('texto')).toBe('texto');
  });

  it('desencripta plaintext legacy tal cual (migración)', async () => {
    const { decryptField } = await importFresh(KEY);
    expect(decryptField('fila vieja en claro')).toBe('fila vieja en claro');
  });

  it('clave incorrecta devuelve marcador, no rompe', async () => {
    const mod1 = await importFresh(KEY);
    const enc = mod1.encryptField('dato');
    const mod2 = await importFresh('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff');
    expect(mod2.decryptField(enc)).toContain('<cifrado:');
  });
});
