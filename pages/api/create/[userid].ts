import type { NextRequest } from 'next/server';
import { getEnv, getVault, jsonResponse } from '../../../utils/store';
import { sessionVaultId } from '../../../utils/session';
import { isValidCiphertext } from '../../../utils/ciphertext';
import { readJson } from '../../../utils/json';

// POST /api/create/{userid} { uid, provider, account, password, color }
// `password` must already be ciphertext (v1 or v2 wire format with strict
// base64 and GCM IV/tag lengths) — plaintext is rejected with 400 so the DO
// cannot be made to store secrets in the clear. New writes are marked so a
// foreign legacy blob copied into a vault cannot be legacy-decrypted there.
// Response shape preserved: { userid, data: { userid, keys }, status, code }.

export const config = { runtime: 'edge' };

type CreateBody = {
  uid?: unknown;
  provider?: unknown;
  account?: unknown;
  password?: unknown;
  color?: unknown;
};

export default async function handler(req: NextRequest) {
  if (req.method !== 'POST')
    return jsonResponse({ error: 'Method not allowed' }, 405);

  const userid = req.nextUrl.pathname.split('/').filter(Boolean).pop() || '';
  const env = await getEnv();
  const vaultId = await sessionVaultId(req, env.ENCRYPT_KEY);
  if (!vaultId || vaultId !== userid)
    return jsonResponse({ error: 'Vault locked' }, 401);

  const body = await readJson<CreateBody>(req, {});
  const { uid, provider, account, password, color } = body || {};
  if (!uid || !provider || !account || !password)
    return jsonResponse({ error: 'Missing key fields' }, 400);

  if (!isValidCiphertext(password))
    return jsonResponse({ error: 'Password must be ciphertext' }, 400);

  const entry = {
    uid: String(uid),
    provider: String(provider),
    account: String(account),
    password: String(password),
    color: Number(color) || 0,
  };
  const vault = await getVault(userid);
  await vault.addKey(entry);
  await vault.markOwned(entry.uid);
  const keys = await vault.getKeys();
  return jsonResponse({
    userid,
    data: { userid, keys },
    status: 'success',
    code: 1,
  });
}
