import type { NextRequest } from 'next/server';
import { Encrypt } from '../../utils/aes';
import { getEnv, jsonResponse } from '../../utils/store';
import { sessionVaultId } from '../../utils/session';

// POST /api/encrypt { input } -> { input, encrypted }
// Preserved request/response shape from the Next.js original. Strengthened:
// requires an unlocked-vault session cookie (original was unauthenticated).
// Encryption is AES-256-GCM with the ENCRYPT_KEY Worker secret (utils/aes.ts).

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

  const encrypted = await Encrypt(input, env.ENCRYPT_KEY);
  return jsonResponse({ input, encrypted });
}
