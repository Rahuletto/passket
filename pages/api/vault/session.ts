import type { NextRequest } from 'next/server';
import { getEnv, jsonResponse } from '../../../utils/store';
import { sessionVaultId } from '../../../utils/session';

// GET /api/vault/session -> { unlocked: boolean }
// Lets the client restore "unlocked" UI state after a reload (the session
// cookie is HttpOnly, so the client cannot read it directly).

export const config = { runtime: 'edge' };

export default async function handler(req: NextRequest) {
  if (req.method !== 'GET')
    return jsonResponse({ error: 'Method not allowed' }, 405);
  const env = await getEnv();
  const vaultId = await sessionVaultId(req, env.ENCRYPT_KEY);
  return jsonResponse({ unlocked: vaultId !== null });
}
