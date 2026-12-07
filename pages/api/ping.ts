import type { NextRequest } from 'next/server';
import { jsonResponse } from '../../utils/store';

// GET /api/ping -> { message: "Pong" }
// Parity with the old FastAPI route (api/index.py). Also useful as a
// post-deploy env sanity check (no secrets involved).

export const config = { runtime: 'edge' };

export default async function handler(req: NextRequest) {
  if (req.method !== 'GET')
    return jsonResponse({ error: 'Method not allowed' }, 405);
  return jsonResponse({ message: 'Pong' });
}
