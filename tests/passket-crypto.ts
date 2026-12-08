// Targeted, secret-free regression checks for the vault-bound ciphertext
// format. Run with: bun tests/passket-crypto.ts
// No network, no Worker env, no test-framework dependency.

import { Encrypt, Decrypt } from '../utils/aes';
import { parseCiphertext, isValidCiphertext, b64encode } from '../utils/ciphertext';

let passed = 0;
function check(name: string, condition: boolean): void {
  if (!condition) throw new Error(`FAIL: ${name}`);
  passed++;
  console.log(`ok - ${name}`);
}
async function rejects(name: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch {
    check(name, true);
    return;
  }
  throw new Error(`FAIL: ${name} (expected rejection)`);
}

// Deterministic 32-byte test key — not a secret, never deployed.
const keyB64 = b64encode(new Uint8Array(32).map((_, i) => i));
const vaultA = '11111111-1111-4111-8111-111111111111';
const vaultB = '22222222-2222-4222-8222-222222222222';
const secret = 'correct horse battery staple';

// Strict wire-format validation (also used by /api/create).
check('valid v2 blob accepted', isValidCiphertext('v2:' + btoa('000000000000') + ':' + btoa('x'.repeat(16))));
check('plaintext rejected', !isValidCiphertext('hunter2'));
check('unknown version rejected', !isValidCiphertext('v3:' + btoa('000000000000') + ':' + btoa('x'.repeat(16))));
check('short IV rejected', !isValidCiphertext('v2:' + btoa('short') + ':' + btoa('x'.repeat(16))));
check('short tag rejected', !isValidCiphertext('v2:' + btoa('000000000000') + ':' + btoa('x'.repeat(8))));
check('non-canonical base64 rejected', !isValidCiphertext('v2:' + btoa('000000000000') + ':' + 'AAAAAAAAAAAAAAAAAAAAAA==x'));
check('parse rejects numeric input', parseCiphertext(123) === null);

// v2 is bound to the session vault.
const ctA = await Encrypt(secret, keyB64, vaultA);
check('v2 wire prefix', ctA.startsWith('v2:'));
check('v2 decrypts in own vault', (await Decrypt(ctA, keyB64, vaultA, false)) === secret);
await rejects('v2 rejected in another vault', () => Decrypt(ctA, keyB64, vaultB, false));
await rejects('v2 rejected with tampered payload', async () => {
  const parts = ctA.split(':');
  const raw = atob(parts[2]);
  const tampered = ('A' + raw.slice(1));
  return Decrypt(`v2:${parts[1]}:${btoa(tampered)}`, keyB64, vaultA, false);
});

// Legacy v1 remains readable only with explicit ownership proof.
const parsed = parseCiphertext(ctA);
if (!parsed) throw new Error('FAIL: expected parsed ciphertext');
const legacyKey = await crypto.subtle.importKey(
  'raw',
  Uint8Array.from(atob(keyB64), (c) => c.charCodeAt(0)) as BufferSource,
  { name: 'AES-GCM', length: 256 },
  false,
  ['encrypt'],
);
const iv = crypto.getRandomValues(new Uint8Array(12));
const encrypted = await crypto.subtle.encrypt(
  { name: 'AES-GCM', iv: iv as BufferSource },
  legacyKey,
  new TextEncoder().encode(secret) as BufferSource,
);
const ctV1 = `v1:${b64encode(iv)}:${b64encode(new Uint8Array(encrypted))}`;
check('v1 accepted by wire validator', isValidCiphertext(ctV1));
check('v1 decrypts with ownership proof', (await Decrypt(ctV1, keyB64, vaultA, true)) === secret);
await rejects('v1 rejected without ownership proof', () => Decrypt(ctV1, keyB64, vaultA, false));

console.log(`PASS: ${passed} checks`);
