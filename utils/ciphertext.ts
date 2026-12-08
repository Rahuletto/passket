// Strict parsing/validation of the Passket ciphertext wire format.
// Shared by the server-only AES helpers and the /api/create validation so a
// vault cannot be made to store arbitrary plaintext.
//
//   v1: v1:<b64 12-byte iv>:<b64 ct+tag>   legacy, global-key ciphertext
//   v2: v2:<b64 12-byte iv>:<b64 ct+tag>   vault-bound (HKDF key + AAD)
//
// There is deliberately no fallback parsing: anything that is not an exact,
// canonical v1/v2 GCM blob is rejected.

const STRICT_B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const IV_BYTES = 12;
const GCM_TAG_BYTES = 16;

export type Ciphertext = {
  version: 'v1' | 'v2';
  iv: Uint8Array;
  payload: Uint8Array;
};

export function b64encode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Base64 decode with canonical-form validation; null instead of throwing. */
export function b64decodeStrict(text: string): Uint8Array | null {
  if (!STRICT_B64.test(text) || text.length % 4 !== 0) return null;
  try {
    const bin = atob(text);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    // Round-trip rejects non-zero unused bits and other non-canonical forms.
    if (b64encode(bytes) !== text) return null;
    return bytes;
  } catch {
    return null;
  }
}

export function parseCiphertext(value: unknown): Ciphertext | null {
  if (typeof value !== 'string') return null;
  const parts = value.split(':');
  if (parts.length !== 3) return null;
  const [version, ivB64, payloadB64] = parts;
  if (version !== 'v1' && version !== 'v2') return null;
  const iv = b64decodeStrict(ivB64);
  const payload = b64decodeStrict(payloadB64);
  if (!iv || iv.length !== IV_BYTES) return null;
  if (!payload || payload.length < GCM_TAG_BYTES) return null;
  return { version, iv, payload };
}

export function isValidCiphertext(value: unknown): boolean {
  return parseCiphertext(value) !== null;
}
