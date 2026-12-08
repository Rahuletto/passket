import type { NextRequest } from 'next/server';
import { Encrypt } from '../../utils/aes';
import { getEnv, jsonResponse } from '../../utils/store';
import { sessionVaultId } from '../../utils/session';
import { readJson } from '../../utils/json';

// POST /api/encrypt { input } -> { input, encrypted }
// Preserved request/response shape from the Next.js original. New ciphertext
// is v2, bound to the vaultId from the signed session cookie: HKDF per-vault
// AES key + vaultId as AES-GCM AAD. UI request/response shapes are unchanged.

export const config = { runtime: 'edge' };

export default async function handler(req: NextRequest) {
  if (req.method !== 'POST')
    return jsonResponse({ error: 'Method not allowed' }, 405);

  const env = await getEnv();
  const vaultId = await sessionVaultId(req, env.ENCRYPT_KEY);
  if (!vaultId) return jsonResponse({ error: 'Vault locked' }, 401);

  const body = await readJson<{ input?: unknown }>(req, {});
  const input = body?.input;
  if (typeof input !== 'string' || !input)
    return jsonResponse({ error: 'No input found' }, 400);

  const encrypted = await Encrypt(input, env.ENCRYPT_KEY, vaultId);
  return jsonResponse({ input, encrypted });
}
