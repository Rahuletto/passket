import type { NextRequest } from 'next/server';
import { Decrypt } from '../../utils/aes';
import { getEnv, jsonResponse } from '../../utils/store';
import { sessionVaultId } from '../../utils/session';

// POST /api/decrypt { input } -> { input, decrypted }
// Preserved request/response shape from the Next.js original. Strengthened:
// requires an unlocked-vault session cookie (original was unauthenticated —
// anyone holding a ciphertext blob could decrypt it). The client additionally
// verifies the PIN locally-derived verifier via /api/vault/unlock first.

export const config = { runtime: 'edge' };

export default async function handler(req: NextRequest) {
  if (req.method !== 'POST')
    return jsonResponse({ error: 'Method not allowed' }, 405);

  const env = await getEnv();
  const vaultId = await sessionVaultId(req, env.ENCRYPT_KEY);
  if (!vaultId) return jsonResponse({ error: 'Vault locked' }, 401);

  const body = await req.json().catch(() => ({}));
  const input = body?.input;
  if (typeof input !== 'string' || !input)
    return jsonResponse({ error: 'No input found' }, 400);

  try {
    const decrypted = await Decrypt(input, env.ENCRYPT_KEY);
    return jsonResponse({ input, decrypted });
  } catch {
    return jsonResponse({ error: 'Could not decrypt input' }, 400);
  }
}
