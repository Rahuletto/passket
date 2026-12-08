// Access Worker env + the per-vault Durable Object from route handlers.
// Follows the CodeBoard migration precedent (dynamic cloudflare:workers import).

import type { UnlockAttemptInput, UnlockAttemptResult } from "../lib/cloudflare/VaultStore";

export interface WorkerEnv {
  VAULT_STORE: {
    idFromName(name: string): unknown;
    get(id: unknown): {
      getPin(): Promise<string | null>;
      setPin(pinHash: string): Promise<void>;
      getSalt(): Promise<string | null>;
      setSalt(salt: string): Promise<void>;
      hasPin(): Promise<boolean>;
      getKeys(): Promise<
        { uid: string; provider: string; account: string; password: string; color: number }[]
      >;
      addKey(entry: {
        uid: string;
        provider: string;
        account: string;
        password: string;
        color: number;
      }): Promise<void>;
      deleteKey(uid: string): Promise<void>;
      markOwned(uid: string): Promise<void>;
      isLegacyKey(uid: string): Promise<boolean>;
      unlockAttemptState(
        key: string,
      ): Promise<{ locked: boolean; retryAfterSeconds: number }>;
      recordUnlockFailure(
        key: string,
        maxAttempts: number,
        lockSeconds: number,
      ): Promise<{ locked: boolean; retryAfterSeconds: number }>;
      clearUnlockFailures(key: string): Promise<void>;
      /** Whole unlock attempt (check + compare + counter write) in one DO call. */
      attemptUnlock(input: UnlockAttemptInput): Promise<UnlockAttemptResult>;
      clearAll(): Promise<void>;
    };
  };
  ENCRYPT_KEY: string;
  [key: string]: unknown;
}

export async function getEnv(): Promise<WorkerEnv> {
  const spec = "cloudflare:workers";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mod: any = await import(/* webpackIgnore: true */ spec);
  return mod.env as WorkerEnv;
}

export async function getVault(vaultId: string) {
  const env = await getEnv();
  const id = env.VAULT_STORE.idFromName(`vault:${vaultId}`);
  return env.VAULT_STORE.get(id);
}

export function jsonResponse(
  body: unknown,
  status = 200,
  headers?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...(headers || {}) },
  });
}
