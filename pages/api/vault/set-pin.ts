import type { NextRequest } from 'next/server';
import { getEnv, getVault, jsonResponse } from '../../../utils/store';
import { sessionVaultId, timingSafeEqual } from '../../../utils/session';
import { readJson } from '../../../utils/json';

// POST /api/vault/set-pin { vaultId?, pinHash, oldPinHash? }
// First set (no pin stored): body vaultId identifies the just-created vault;
//   only the client-derived PBKDF2 verifier is stored (never the raw PIN).
// Change (pin stored): requires an unlocked session cookie for that vault
//   AND oldPinHash matching the stored verifier.
// Replaces Supabase Users insert/update of the pin column.

export const config = { runtime: 'edge' };

const PIN_HASH_RE = /^[0-9a-f]{64}$/;

export default async function handler(req: NextRequest) {
  if (req.method !== 'POST')
    return jsonResponse({ error: 'Method not allowed' }, 405);

  const body = await readJson<{
    pinHash?: unknown;
    vaultId?: unknown;
    oldPinHash?: unknown;
  }>(req, {});
  const pinHash = typeof body?.pinHash === 'string' ? body.pinHash : '';
  if (!PIN_HASH_RE.test(pinHash))
    return jsonResponse({ error: 'Invalid pin hash' }, 400);

  const env = await getEnv();
  const sessionVault = await sessionVaultId(req, env.ENCRYPT_KEY);
  const vaultId =
    typeof body?.vaultId === 'string' && body.vaultId ? body.vaultId : sessionVault;
  if (!vaultId) return jsonResponse({ error: 'No vault found' }, 400);

  const vault = await getVault(vaultId);
  const existing = await vault.getPin();

  if (existing === null) {
    await vault.setPin(pinHash);
    return jsonResponse({ status: 'pin set' });
  }

  // Changing an existing PIN: session + old verifier required.
  if (!sessionVault || sessionVault !== vaultId)
    return jsonResponse({ error: 'Vault locked' }, 401);
  const oldPinHash = typeof body?.oldPinHash === 'string' ? body.oldPinHash : '';
  if (!timingSafeEqual(oldPinHash, existing))
    return jsonResponse({ error: 'Wrong Old PIN !' }, 401);

  await vault.setPin(pinHash);
  return jsonResponse({ status: 'pin changed' });
}
