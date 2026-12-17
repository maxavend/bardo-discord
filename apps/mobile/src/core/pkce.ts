// PKCE S256 (RFC 7636) para el inicio de sesión de la app. El verificador tiene
// 64 caracteres [A-Za-z0-9_-] (el servidor acepta 43-128) y el reto es
// base64url(SHA-256(verificador)), sin relleno.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url sin relleno (RFC 4648 §5). Sin Buffer ni btoa: funciona en Hermes. */
export function base64UrlEncode(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63] + ALPHABET[(n >> 6) & 63] + ALPHABET[n & 63];
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i] << 16;
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63];
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63] + ALPHABET[(n >> 6) & 63];
  }
  return out;
}

export interface PkceCrypto {
  /** Bytes aleatorios criptográficos. */
  randomBytes(length: number): Uint8Array;
  /** SHA-256 de un texto ASCII. */
  sha256(text: string): Promise<Uint8Array>;
}

export interface Pkce {
  verifier: string;
  challenge: string;
  method: 'S256';
}

export async function createPkce(crypto: PkceCrypto): Promise<Pkce> {
  const verifier = base64UrlEncode(crypto.randomBytes(48));
  const challenge = base64UrlEncode(await crypto.sha256(verifier));
  return { verifier, challenge, method: 'S256' };
}

export function createState(crypto: PkceCrypto): string {
  return base64UrlEncode(crypto.randomBytes(24));
}

export const isValidVerifier = (value: string) => /^[A-Za-z0-9\-._~]{43,128}$/.test(value);
