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

    // Newly stored entries are marked so a foreign v1 blob copied into
    // another vault cannot be replayed as "owned" legacy data.
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS owned_keys (
         uid TEXT PRIMARY KEY
       )`,
    );
  }

  async getPin(): Promise<string | null> {
    const rows = this.sql
      .exec("SELECT value FROM meta WHERE key = 'pin'")
      .toArray();
    if (rows.length === 0) return null;
    return (rows[0].value as string) ?? null;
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

  async clearAll(): Promise<void> {
    this.sql.exec("DELETE FROM keys");
    this.sql.exec("DELETE FROM meta WHERE key = 'pin'");
  }
}