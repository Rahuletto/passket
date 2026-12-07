import type { NextRequest } from 'next/server';
import { getVault, jsonResponse } from '../../../utils/store';

// POST /api/vault/create -> { vaultId, salt }
// Creates an empty per-vault Durable Object with a fresh per-vault PBKDF2
// salt (128-bit random, base64; salts are not secret). The client then
// derives the PIN verifier locally (utils/pbkdf2.ts) and calls set-pin.
// Replaces Supabase sign-up + Users row creation.

export const config = { runtime: 'edge' };

function randomSaltB64(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export default async function handler(req: NextRequest) {
  if (req.method !== 'POST')
    return jsonResponse({ error: 'Method not allowed' }, 405);

  const vaultId = crypto.randomUUID();
  const salt = randomSaltB64();
  const vault = await getVault(vaultId);
  await vault.setSalt(salt);
  return jsonResponse({ vaultId, salt });
}
