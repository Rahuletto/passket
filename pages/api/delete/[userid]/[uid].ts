import type { NextRequest } from 'next/server';
import { getEnv, getVault, jsonResponse } from '../../../../utils/store';
import { sessionVaultId } from '../../../../utils/session';

// DELETE /api/delete/{userid}/{uid}
// Replaces FastAPI DELETE /api/delete/{userid}/{uid} (api/index.py, Mongo
// $pull). Requires unlocked session for the same vault (strengthened vs
// the original unauthenticated route). Response shape preserved.

export const config = { runtime: 'edge' };

export default async function handler(req: NextRequest) {
  if (req.method !== 'DELETE')
    return jsonResponse({ error: 'Method not allowed' }, 405);

  const segments = req.nextUrl.pathname.split('/').filter(Boolean);
  const uid = segments[segments.length - 1] || '';
  const userid = segments[segments.length - 2] || '';

  const env = await getEnv();
  const vaultId = await sessionVaultId(req, env.ENCRYPT_KEY);
  if (!vaultId || vaultId !== userid)
    return jsonResponse({ error: 'Vault locked' }, 401);

  const vault = await getVault(userid);
  await vault.deleteKey(uid);
  return jsonResponse({ status: 'success', code: 1 });
}
