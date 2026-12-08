/**
 * VaultStore — Durable Object (SQLite) backing Passket's per-user vault.
 *
 * Replaces MongoDB `passket.<userid>` collections and Supabase `Users` pin row.
 * One DO instance per user (keyed by user id). Stores:
 *   - pin hash (PBKDF2-derived, client-verified) in meta table
 *   - vault entries (uid, provider, account, password=ciphertext, color)
 *
 * Server-side encryption key (ENCRYPT_KEY) is a Worker secret and is NOT
 * stored here. This DO stores only ciphertext produced by /api/encrypt.
 */

import { DurableObject } from "cloudflare:workers";
import { timingSafeEqual } from "../../utils/session";

/** Input for the single-RPC, serialized unlock attempt. */
export interface UnlockAttemptInput {
  attemptKey: string;
  pinHash: string;
  maxAttempts: number;
  lockSeconds: number;
}

/** Discriminated outcome of an unlock attempt; the Worker mints a cookie only on "ok". */
export type UnlockAttemptResult =
  | { status: "ok" }
  | { status: "wrong"; locked: boolean; retryAfterSeconds: number }
  | { status: "locked"; retryAfterSeconds: number }
  | { status: "no-pin" };

interface SqlCursor {
  toArray(): Record<string, unknown>[];
}
interface SqlStorage {
  exec(query: string, ...args: unknown[]): SqlCursor;
}
interface DurableObjectCtx {
  storage: { sql: SqlStorage };
}

export class VaultStore extends DurableObject {
  private sql: SqlStorage;
  // Explicit in-DO serialization. A Durable Object input gate serializes
  // *calls*, but an awaited storage operation could still let a later RPC
  // interleave a check with its write. Every lockout-related RPC chains onto
  // this tail so one attempt reads state, compares, and writes the counter
  // without another attempt observing a half-updated bucket.
  private unlockTail: Promise<unknown> = Promise.resolve();

  private serializeUnlock<T>(work: () => T | Promise<T>): Promise<T> {
    const result = this.unlockTail.then(work);
    this.unlockTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  constructor(ctx: DurableObjectCtx, env?: unknown) {
    super(ctx as never, env as never);
    this.sql = ctx.storage.sql;
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS meta (
         key TEXT PRIMARY KEY,
         value TEXT
       )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS keys (
         uid TEXT PRIMARY KEY,
         provider TEXT NOT NULL,
         account TEXT NOT NULL,
         password TEXT NOT NULL,
         color INTEGER NOT NULL DEFAULT 0
       )`,
    );
    // Additive tables. `owned_keys` marks entries written after the v2
    // rollout: only unmarked (pre-existing) v1 rows may be legacy-decrypted,
    // so copying a foreign v1 blob into another vault via /api/create cannot
    // turn it into an "owned" legacy blob. `unlock_attempts` holds bounded,
    // expiring per-(vaultId, IP) lockout state — no unbounded in-memory maps.
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS owned_keys (
         uid TEXT PRIMARY KEY
       )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS unlock_attempts (
         key TEXT PRIMARY KEY,
         failures INTEGER NOT NULL DEFAULT 0,
         locked_until INTEGER NOT NULL DEFAULT 0,
         updated_at INTEGER NOT NULL
       )`,
    );
  }

  private readPin(): string | null {
    const rows = this.sql
      .exec("SELECT value FROM meta WHERE key = 'pin'")
      .toArray();
    if (rows.length === 0) return null;
    return (rows[0].value as string) ?? null;
  }

  async getPin(): Promise<string | null> {
    return this.readPin();
  }

  async setPin(pinHash: string): Promise<void> {
    this.sql.exec(
      `INSERT INTO meta (key, value) VALUES ('pin', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      pinHash,
    );
  }

  async getSalt(): Promise<string | null> {
    const rows = this.sql
      .exec("SELECT value FROM meta WHERE key = 'salt'")
      .toArray();
    if (rows.length === 0) return null;
    return (rows[0].value as string) ?? null;
  }

  async setSalt(salt: string): Promise<void> {
    this.sql.exec(
      `INSERT INTO meta (key, value) VALUES ('salt', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      salt,
    );
  }

  async hasPin(): Promise<boolean> {
    return (await this.getPin()) !== null;
  }

  async getKeys(): Promise<
    { uid: string; provider: string; account: string; password: string; color: number }[]
  > {
    const rows = this.sql
      .exec("SELECT uid, provider, account, password, color FROM keys")
      .toArray();
    return rows.map((r) => ({
      uid: r.uid as string,
      provider: r.provider as string,
      account: r.account as string,
      password: r.password as string,
      color: (r.color as number) ?? 0,
    }));
  }

  async addKey(entry: {
    uid: string;
    provider: string;
    account: string;
    password: string;
    color: number;
  }): Promise<void> {
    this.sql.exec(
      `INSERT INTO keys (uid, provider, account, password, color)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(uid) DO UPDATE SET
         provider = excluded.provider,
         account = excluded.account,
         password = excluded.password,
         color = excluded.color`,
      entry.uid,
      entry.provider,
      entry.account,
      entry.password,
      entry.color,
    );
  }

  async deleteKey(uid: string): Promise<void> {
    this.sql.exec("DELETE FROM keys WHERE uid = ?", uid);
    this.sql.exec("DELETE FROM owned_keys WHERE uid = ?", uid);
  }

  /** Mark a newly written entry as post-v2 (not eligible for legacy decrypt). */
  async markOwned(uid: string): Promise<void> {
    this.sql.exec(
      `INSERT INTO owned_keys (uid) VALUES (?)
       ON CONFLICT(uid) DO NOTHING`,
      uid,
    );
  }

  /** True only for rows that predate the v2 rollout (no ownership marker). */
  async isLegacyKey(uid: string): Promise<boolean> {
    const rows = this.sql
      .exec("SELECT uid FROM owned_keys WHERE uid = ?", uid)
      .toArray();
    return rows.length === 0;
  }

  private pruneAttempts(now: number): void {
    // Lockouts expire after their window; stale counters expire after 24h.
    // This keeps the table bounded instead of growing per failed request.
    this.sql.exec(
      `DELETE FROM unlock_attempts
       WHERE (locked_until > 0 AND locked_until <= ?)
          OR updated_at < ?`,
      now,
      now - 24 * 60 * 60 * 1000,
    );
  }

  private readAttempt(
    key: string,
    now: number,
  ): { failures: number; lockedUntil: number } {
    this.pruneAttempts(now);
    const rows = this.sql
      .exec(
        "SELECT failures, locked_until FROM unlock_attempts WHERE key = ?",
        key,
      )
      .toArray();
    return {
      failures: Number(rows[0]?.failures ?? 0),
      lockedUntil: Number(rows[0]?.locked_until ?? 0),
    };
  }

  private writeAttempt(
    key: string,
    failures: number,
    lockedUntil: number,
    now: number,
  ): void {
    this.sql.exec(
      `INSERT INTO unlock_attempts (key, failures, locked_until, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         failures = excluded.failures,
         locked_until = excluded.locked_until,
         updated_at = excluded.updated_at`,
      key,
      failures,
      lockedUntil,
      now,
    );
  }

  async unlockAttemptState(
    key: string,
  ): Promise<{ locked: boolean; retryAfterSeconds: number }> {
    return this.serializeUnlock(() => {
      const now = Date.now();
      const { lockedUntil } = this.readAttempt(key, now);
      return {
        locked: lockedUntil > now,
        retryAfterSeconds:
          lockedUntil > now ? Math.ceil((lockedUntil - now) / 1000) : 0,
      };
    });
  }

  async recordUnlockFailure(
    key: string,
    maxAttempts: number,
    lockSeconds: number,
  ): Promise<{ locked: boolean; retryAfterSeconds: number }> {
    return this.serializeUnlock(() => {
      const now = Date.now();
      const { failures } = this.readAttempt(key, now);
      const next = failures + 1;
      const lockedUntil = next >= maxAttempts ? now + lockSeconds * 1000 : 0;
      this.writeAttempt(key, next, lockedUntil, now);
      return {
        locked: lockedUntil > now,
        retryAfterSeconds: lockedUntil > now ? lockSeconds : 0,
      };
    });
  }

  async clearUnlockFailures(key: string): Promise<void> {
    return this.serializeUnlock(() => {
      this.sql.exec("DELETE FROM unlock_attempts WHERE key = ?", key);
    });
  }

  /**
   * One serialized DO call performs the entire unlock attempt: lockout check,
   * constant-time verifier comparison, failure increment/clear and the result
   * that decides whether the Worker may mint a session. Splitting these steps
   * into separate RPCs allowed a parallel burst to share a stale "unlocked"
   * observation and bypass the failure cap.
   */
  async attemptUnlock(input: UnlockAttemptInput): Promise<UnlockAttemptResult> {
    return this.serializeUnlock(() => {
      const now = Date.now();
      const { failures, lockedUntil } = this.readAttempt(
        input.attemptKey,
        now,
      );
      if (lockedUntil > now) {
        return {
          status: "locked" as const,
          retryAfterSeconds: Math.ceil((lockedUntil - now) / 1000),
        };
      }
      const stored = this.readPin();
      if (stored === null) return { status: "no-pin" as const };
      if (!timingSafeEqual(input.pinHash, stored)) {
        const next = failures + 1;
        const newLockedUntil =
          next >= input.maxAttempts ? now + input.lockSeconds * 1000 : 0;
        this.writeAttempt(input.attemptKey, next, newLockedUntil, now);
        return {
          status: "wrong" as const,
          locked: newLockedUntil > now,
          retryAfterSeconds: newLockedUntil > now ? input.lockSeconds : 0,
        };
      }
      // Success clears the bucket; no failure from this (vaultId, IP) carries
      // forward into later attempts.
      this.sql.exec("DELETE FROM unlock_attempts WHERE key = ?", input.attemptKey);
      return { status: "ok" as const };
    });
  }

  async clearAll(): Promise<void> {
    this.sql.exec("DELETE FROM keys");
    this.sql.exec("DELETE FROM meta WHERE key = 'pin'");
  }
}