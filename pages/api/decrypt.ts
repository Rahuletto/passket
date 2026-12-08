import type { NextRequest } from 'next/server';
import { Decrypt } from '../../utils/aes';
import { getEnv, getVault, jsonResponse } from '../../utils/store';
import { sessionVaultId } from '../../utils/session';
import { readJson } from '../../utils/json';

// POST /api/decrypt { input } -> { input, decrypted }
// Preserved request/response shape. The session vault id from the signed
// cookie is the only vault context accepted:
//   v2 ciphertext: HKDF per-vault key + AAD cryptographically reject blobs
//                  encrypted for any other vault.
//   v1 ciphertext: legacy global-key blobs are readable only if the blob is
//                  already stored in this vault and predates the v2 rollout.
// No vault id is taken from the request body.

export const config = { runtime: 'edge' };

export default async function handler(req: NextRequest) {
  if (req.method !== 'POST')
    return jsonResponse({ error: 'Method not allowed' }, 405);

  const env = await getEnv();
  const vaultId = await sessionVaultId(req, env.ENCRYPT_KEY);
  if (!vaultId) return jsonResponse({ error: 'Vault locked' }, 401);

  const body = await readJson<{ input?: unknown }>(req, {});
  const input = body?.input;
  if (typeof input !== 'string' || !input)
    return jsonResponse({ error: 'No input found' }, 400);

  try {
    const vault = await getVault(vaultId);
    const keys = await vault.getKeys();
    const owned = keys.find((key) => key.password === input);
    const legacyOwned = owned ? await vault.isLegacyKey(owned.uid) : false;
    const decrypted = await Decrypt(input, env.ENCRYPT_KEY, vaultId, legacyOwned);
    return jsonResponse({ input, decrypted });
  } catch {
    // Deliberately uniform: format, AAD failure and ownership failure are not
    // distinguishable to the caller.
    return jsonResponse({ error: 'Could not decrypt input' }, 400);
  }
}
