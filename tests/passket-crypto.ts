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

// --- Atomic unlock / brute-force cap regressions ---------------------------
// Exercise the REAL VaultStore class locally: Bun's module mock supplies the
// DurableObject base class and a bun:sqlite-backed `ctx.storage.sql`. Specifier
// strings are assembled at runtime so `tsc --noEmit` (no bun types installed)
// does not need to resolve bun-only modules.
const bunTestSpec = "bun:" + "test";
const { mock } = (await import(bunTestSpec)) as {
  mock: { module(specifier: string, factory: () => object): void };
};
mock.module("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(_ctx: unknown, _env?: unknown) {}
  },
}));
const bunSqliteSpec = "bun:" + "sqlite";
const { Database } = (await import(bunSqliteSpec)) as {
  Database: new (path: string) => {
    query(sql: string): { all(...params: unknown[]): Record<string, unknown>[] };
  };
};
const { VaultStore } = await import("../lib/cloudflare/VaultStore");

async function makeVault(pin?: string) {
  const db = new Database(":memory:");
  const sql = {
    exec(query: string, ...args: unknown[]) {
      // CF's SqlStorage.exec runs immediately and returns a cursor.
      const rows = db.query(query).all(...args);
      return { toArray: () => rows };
    },
  };
  const vault = new VaultStore({ storage: { sql } });
  if (pin !== undefined) await vault.setPin(pin);
  return { vault, db, sql };
}

const maxAttempts = 5;
const lockSeconds = 15 * 60;
const verifier = "correct-verifier";
const wrongHash = (i: number) => "w".repeat(14) + String(i).padStart(2, "0");
check("wrong-hash fixtures match verifier length", wrongHash(0).length === verifier.length);

// 20 parallel wrong guesses against one (vaultId, IP) bucket. Before the fix
// all 20 passed the lockout check in the Worker and each incremented from a
// stale count; now one serialized DO method owns the whole decision.
const { vault: racyVault, db: racyDb } = await makeVault(verifier);
const racyKey = "race-vault|1.2.3.4";
const burst = await Promise.all(
  Array.from({ length: 20 }, (_, i) =>
    racyVault.attemptUnlock({
      attemptKey: racyKey,
      pinHash: wrongHash(i),
      maxAttempts,
      lockSeconds,
    }),
  ),
);
const nonLockedWrong = burst.filter(
  (r) => r.status === "wrong" && !r.locked,
).length;
const lockedWrong = burst.filter(
  (r) => r.status === "wrong" && r.locked,
).length;
const pureLocked = burst.filter((r) => r.status === "locked").length;
check("20 parallel wrong pins: at most 5 non-locked failures", nonLockedWrong <= 5);
check("20 parallel wrong pins: exactly 5 wrong verdicts total", nonLockedWrong + lockedWrong === 5);
check("20 parallel wrong pins: 5th locks then 15 are locked", lockedWrong === 1 && pureLocked === 15);
check(
  "locked verdicts carry the 900-second Retry-After",
  burst.every((r) => r.status !== "locked" || r.retryAfterSeconds === lockSeconds),
);
const racyRow = racyDb
  .query("SELECT failures, locked_until FROM unlock_attempts WHERE key = ?")
  .all(racyKey)[0];
check("counter records exactly 5 failures under concurrency", Number(racyRow?.failures) === 5);
check("bucket is locked until now + 15 minutes", Number(racyRow?.locked_until) > Date.now());

// A burst containing the CORRECT verifier must not mint a session once the
// bucket is locked: every result is 'locked', never 'ok'.
const postLock = await Promise.all(
  Array.from({ length: 8 }, () =>
    racyVault.attemptUnlock({
      attemptKey: racyKey,
      pinHash: verifier,
      maxAttempts,
      lockSeconds,
    }),
  ),
);
check("correct pin in a post-lock burst never returns ok", postLock.every((r) => r.status === "locked"));
check("post-lock correct burst does not clear the failure counter", Number(
  racyDb.query("SELECT failures FROM unlock_attempts WHERE key = ?").all(racyKey)[0]?.failures,
) === 5);

// Success still resets an unlocked bucket (separate key, sequential).
const { vault: resetVault, db: resetDb } = await makeVault("right-pin-hash");
const resetKey = "reset-vault|5.6.7.8";
for (let i = 0; i < maxAttempts - 1; i++) {
  const r = await resetVault.attemptUnlock({
    attemptKey: resetKey,
    pinHash: "bad-pin-hash-" + i,
    maxAttempts,
    lockSeconds,
  });
  check(`sub-threshold wrong attempt ${i + 1} is a plain failure`, r.status === "wrong" && !r.locked);
}
const ok = await resetVault.attemptUnlock({
  attemptKey: resetKey,
  pinHash: "right-pin-hash",
  maxAttempts,
  lockSeconds,
});
check("correct verifier returns ok (session-mint gate)", ok.status === "ok");
check("success clears the attempt bucket", resetDb
  .query("SELECT failures FROM unlock_attempts WHERE key = ?")
  .all(resetKey).length === 0);

// No verifier stored -> the route must keep its 404 shape.
const { vault: emptyVault } = await makeVault();
const noPin = await emptyVault.attemptUnlock({
  attemptKey: "empty-vault|9.9.9.9",
  pinHash: verifier,
  maxAttempts,
  lockSeconds,
});
check("missing pin returns no-pin (404 path)", noPin.status === "no-pin");

console.log(`PASS: ${passed} checks`);
