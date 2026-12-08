import type { NextRequest } from 'next/server';
import { getEnv, getVault, jsonResponse } from '../../../utils/store';
import {
  sessionCookieHeader,
  signSession,
} from '../../../utils/session';
import { readJson } from '../../../utils/json';

// POST /api/vault/unlock { vaultId, pinHash }
// The browser derives pinHash = PBKDF2(pin, salt) locally (raw PIN never
// sent). Server compares against the stored verifier; on match it sets the
// HttpOnly unlocked-session cookie used by encrypt/decrypt/mutations.
// Wrong PIN -> 401; after 5 failures the (vaultId, CF-Connecting-IP) bucket
// returns 429. The lockout check, verifier comparison and counter update all
// happen in ONE Durable Object method (attemptUnlock) so parallel requests
// cannot race the cap; the cookie is minted here only on success.

export const config = { runtime: 'edge' };

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 15 * 60;

const LOCKED_MESSAGE = 'Too many failed unlock attempts. Please try again later.';

export default async function handler(req: NextRequest) {
  if (req.method !== 'POST')
    return jsonResponse({ error: 'Method not allowed' }, 405);

  const body = await readJson<{ vaultId?: unknown; pinHash?: unknown }>(req, {});
  const vaultId = typeof body?.vaultId === 'string' ? body.vaultId : '';
  const pinHash = typeof body?.pinHash === 'string' ? body.pinHash : '';
  if (!vaultId || !pinHash)
    return jsonResponse({ error: 'No vault or pin found' }, 400);

  // CF sets CF-Connecting-IP; X-Forwarded-For is not trusted as a client key.
  const clientIp = req.headers.get('cf-connecting-ip') || '-';
  const attemptKey = `${vaultId}|${clientIp}`;

  const vault = await getVault(vaultId);
  const attempt = await vault.attemptUnlock({
    attemptKey,
    pinHash,
    maxAttempts: MAX_FAILED_ATTEMPTS,
    lockSeconds: LOCKOUT_SECONDS,
  });

  if (attempt.status === 'locked')
    return jsonResponse(
      { error: LOCKED_MESSAGE },
      429,
      { 'retry-after': String(attempt.retryAfterSeconds) },
    );
  if (attempt.status === 'no-pin')
    return jsonResponse({ error: 'No pin set for this vault' }, 404);
  if (attempt.status === 'wrong')
    return jsonResponse(
      { error: attempt.locked ? LOCKED_MESSAGE : 'Wrong Pin!' },
      attempt.locked ? 429 : 401,
      attempt.locked ? { 'retry-after': String(attempt.retryAfterSeconds) } : undefined,
    );

  // status === 'ok' — the only branch that mints a session.
  const env = await getEnv();
  const cookie = await signSession(vaultId, env.ENCRYPT_KEY);
  return jsonResponse({ status: 'unlocked' }, 200, {
    'set-cookie': sessionCookieHeader(cookie),
  });
}
