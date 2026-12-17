import { createHash, randomBytes } from 'crypto';

import { base64UrlEncode, createPkce, createState, isValidVerifier, type PkceCrypto } from '@/core/pkce';

export const nodeCrypto: PkceCrypto = {
  randomBytes: length => new Uint8Array(randomBytes(length)),
  sha256: async text => new Uint8Array(createHash('sha256').update(text, 'ascii').digest()),
};

describe('PKCE S256', () => {
  it('codifica base64url sin relleno igual que Node', () => {
    for (const length of [0, 1, 2, 3, 4, 5, 31, 32, 48]) {
      const bytes = new Uint8Array(randomBytes(length));
      expect(base64UrlEncode(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
    }
  });

  it('cumple el ejemplo del RFC 7636 (apéndice B)', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(base64UrlEncode(await nodeCrypto.sha256(verifier))).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('genera un verificador válido de 64 caracteres y su reto', async () => {
    const pkce = await createPkce(nodeCrypto);
    expect(pkce.method).toBe('S256');
    expect(pkce.verifier).toHaveLength(64);
    expect(isValidVerifier(pkce.verifier)).toBe(true);
    expect(pkce.challenge).toBe(base64UrlEncode(await nodeCrypto.sha256(pkce.verifier)));
    expect(pkce.challenge).not.toMatch(/[=+/]/);
  });

  it('usa estados distintos en cada intento', () => {
    expect(createState(nodeCrypto)).not.toBe(createState(nodeCrypto));
  });

  it('rechaza verificadores fuera del rango del RFC', () => {
    expect(isValidVerifier('corto')).toBe(false);
    expect(isValidVerifier('a'.repeat(129))).toBe(false);
    expect(isValidVerifier('a'.repeat(43))).toBe(true);
  });
});
