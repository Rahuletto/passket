import type { NextRequest } from 'next/server';
import { jsonResponse } from '../../../utils/store';
import { clearCookieHeader } from '../../../utils/session';

// POST /api/vault/lock — clears the unlocked-session cookie.
// Replaces Supabase auth.signOut() in the account menu.

export const config = { runtime: 'edge' };

export default async function handler(req: NextRequest) {
  if (req.method !== 'POST')
    return jsonResponse({ error: 'Method not allowed' }, 405);
  return jsonResponse({ status: 'locked' }, 200, {
    'set-cookie': clearCookieHeader(),
  });
}
