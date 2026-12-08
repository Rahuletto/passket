import type { NextRequest } from 'next/server';
import { getVault, jsonResponse } from '../../../utils/store';

// GET /api/fetch/{userid} -> { keys, hasPin, salt }
// Replaces FastAPI GET /api/fetch/{userid} (api/index.py, Mongo read).
// Parity note: like the original, this returns the vault data without a
// session because the client needs `salt` (public, per-vault) and `hasPin`
// BEFORE unlocking in order to derive the PIN verifier locally. The keys
// returned contain ciphertext only (`password` is AES-256-GCM ciphertext);
// plaintext is only available from /api/decrypt, which now requires an
// unlocked session. `hasPin`/`salt` are additive fields vs the original
// { keys } shape.

export const config = { runtime: 'edge' };

export default async function handler(req: NextRequest) {
  if (req.method !== 'GET')
    return jsonResponse({ error: 'Method not allowed' }, 405);

  const userid = req.nextUrl.pathname.split('/').filter(Boolean).pop() || '';
  if (!userid || userid === 'undefined')
    return jsonResponse({ status: 'fail', code: 0, keys: [] });

  const vault = await getVault(userid);
  const keys = await vault.getKeys();
  const pin = await vault.getPin();
  const salt = await vault.getSalt();
  return jsonResponse({ keys, hasPin: pin !== null, salt });
}
