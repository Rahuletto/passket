import type { NextRequest } from 'next/server';
import { getEnv, getVault, jsonResponse } from '../../../utils/store';
import {
  sessionCookieHeader,
  signSession,
  timingSafeEqual,
} from '../../../utils/session';
import { readJson } from '../../../utils/json';

// POST /api/vault/unlock { vaultId, pinHash }
// The browser derives pinHash = PBKDF2(pin, salt) locally (raw PIN never
// sent). Server compares against the stored verifier; on match it sets the
// HttpOnly unlocked-session cookie used by encrypt/decrypt/mutations.
// Wrong PIN -> 401 { error: 'Wrong Pin!' }.

export const config = { runtime: 'edge' };

export default async function handler(req: NextRequest) {
  if (req.method !== 'POST')
    return jsonResponse({ error: 'Method not allowed' }, 405);

  const body = await readJson<{ vaultId?: unknown; pinHash?: unknown }>(req, {});
  const vaultId = typeof body?.vaultId === 'string' ? body.vaultId : '';
  const pinHash = typeof body?.pinHash === 'string' ? body.pinHash : '';
  if (!vaultId || !pinHash)
    return jsonResponse({ error: 'No vault or pin found' }, 400);

  const vault = await getVault(vaultId);
  const stored = await vault.getPin();
  if (!stored) return jsonResponse({ error: 'No pin set for this vault' }, 404);
  if (!timingSafeEqual(pinHash, stored))
    return jsonResponse({ error: 'Wrong Pin!' }, 401);

  const env = await getEnv();
  const cookie = await signSession(vaultId, env.ENCRYPT_KEY);
  return jsonResponse({ status: 'unlocked' }, 200, {
    'set-cookie': sessionCookieHeader(cookie),
  });
}
