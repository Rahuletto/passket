// Vault AES — SERVER ONLY (imported by pages/api routes, never by client code).
//
// Two wire formats, both AES-256-GCM via WebCrypto with a fresh 96-bit IV:
//   v1:<b64 iv>:<b64 ct+tag>  Legacy blobs under the global ENCRYPT_KEY. Kept
//                             readable for existing vaults, but only when the
//                             blob is present in the session vault's keys and
//                             was not newly stored after the v2 rollout.
//   v2:<b64 iv>:<b64 ct+tag>  Vault-bound blobs: HKDF-SHA256 derives a
//                             per-vault AES key from ENCRYPT_KEY (info bound
//                             to vaultId), and vaultId is also passed as
//                             AES-GCM additional authenticated data. A blob
//                             from another vault fails authentication.
//
// No custom crypto; all primitives come from crypto.subtle.

import { b64encode, b64decodeStrict, parseCiphertext } from './ciphertext';

const encoder = new TextEncoder();
const HKDF_SALT = encoder.encode('passket-v2-vault-key-salt-v1');

function vaultInfo(vaultId: string): Uint8Array {
  return encoder.encode(`passket:v2:aes:${vaultId}`);
}

function vaultAad(vaultId: string): Uint8Array {
  return encoder.encode(`passket:v2:aad:${vaultId}`);
}

async function rawKey(keyB64: string): Promise<Uint8Array> {
  const bytes = b64decodeStrict(keyB64);
  if (!bytes || bytes.length !== 32)
    throw new Error('invalid ENCRYPT_KEY key material');
  return bytes;
}

async function importLegacyKey(keyB64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    (await rawKey(keyB64)) as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
}

async function importVaultKey(
  keyB64: string,
  vaultId: string,
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    'raw',
    (await rawKey(keyB64)) as BufferSource,
    'HKDF',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: HKDF_SALT as BufferSource,
      info: vaultInfo(vaultId) as BufferSource,
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Encrypt for one vault. Callers must pass the vaultId from the session cookie. */
export async function Encrypt(
  text: string,
  keyB64: string,
  vaultId: string,
): Promise<string> {
  if (!vaultId) throw new Error('vault-bound encryption needs a vaultId');
  const key = await importVaultKey(keyB64, vaultId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
      additionalData: vaultAad(vaultId) as BufferSource,
    },
    key,
    encoder.encode(text) as BufferSource,
  );
  return `v2:${b64encode(iv)}:${b64encode(new Uint8Array(cipher))}`;
}

/**
 * Decrypt a blob for one vault. v2 is cryptographically bound to vaultId.
 * v1 is legacy and requires `legacyOwned` (proof the blob already belongs to
 * this vault, checked by the caller against the vault's stored keys).
 */
export async function Decrypt(
  text: string,
  keyB64: string,
  vaultId: string,
  legacyOwned: boolean,
): Promise<string> {
  const parsed = parseCiphertext(text);
  if (!parsed) throw new Error('unsupported ciphertext format');

  if (parsed.version === 'v1') {
    if (!vaultId || !legacyOwned)
      throw new Error('legacy ciphertext is not owned by this vault');
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: parsed.iv as BufferSource },
      await importLegacyKey(keyB64),
      parsed.payload as BufferSource,
    );
    return new TextDecoder().decode(plain);
  }

  if (!vaultId) throw new Error('vault-bound decryption needs a vaultId');
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: parsed.iv as BufferSource,
      additionalData: vaultAad(vaultId) as BufferSource,
    },
    await importVaultKey(keyB64, vaultId),
    parsed.payload as BufferSource,
  );
  return new TextDecoder().decode(plain);
}
