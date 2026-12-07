import type { NextRequest } from 'next/server';
import { getEnv, getVault, jsonResponse } from '../../../utils/store';
import { sessionVaultId } from '../../../utils/session';

// POST /api/create/{userid} { uid, provider, account, password, color }
// Replaces FastAPI POST /api/create/{userid} (api/index.py, Mongo push).
// `password` must already be ciphertext (from /api/encrypt) — the DO stores
// ciphertext only. Requires unlocked session for the same vault.
// Response shape preserved: { userid, data: { userid, keys }, status, code }.

export const config = { runtime: 'edge' };

export default async function handler(req: NextRequest) {
  if (req.method !== 'POST')
    return jsonResponse({ error: 'Method not allowed' }, 405);

  const userid = req.nextUrl.pathname.split('/').filter(Boolean).pop() || '';
  const env = await getEnv();
  const vaultId = await sessionVaultId(req, env.ENCRYPT_KEY);
  if (!vaultId || vaultId !== userid)
    return jsonResponse({ error: 'Vault locked' }, 401);

  const body = await req.json().catch(() => ({}));
  const { uid, provider, account, password, color } = body || {};
  if (!uid || !provider || !account || !password)
    return jsonResponse({ error: 'Missing key fields' }, 400);

  const vault = await getVault(userid);
  await vault.addKey({
    uid: String(uid),
    provider: String(provider),
    account: String(account),
    password: String(password),
    color: Number(color) || 0,
  });
  const keys = await vault.getKeys();
  return jsonResponse({
    userid,
    data: { userid, keys },
    status: 'success',
    code: 1,
  });
}
