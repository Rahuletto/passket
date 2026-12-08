# Passket — Cloudflare Workers migration notes

Branch: `boss/passket-workers-migration` (PR to `main`, no merge from the migration worker)

## What the app was (at `af6ee01`)

- Next.js Pages Router + React 18 + TypeScript + PrimeReact + Tailwind.
- **MongoDB** (Python FastAPI in `api/index.py`): one collection per userid,
  doc `{userid, keys:[{uid,provider,account,password,color}]}`.
- **Supabase**: Google OAuth identity + `Users{userid,pin}` table.
- Crypto:
  - PIN verifier: `CryptoJS.PBKDF2(pin, NEXT_PUBLIC_SALT, {keySize:512/32})`
    computed **in the browser**, compared client-side to `Users.pin`.
    Raw PIN never sent to a server. Salt was global + public.
  - Vault passwords: `CryptoJS.AES.encrypt(JSON.stringify(text), ENCRPT)`
    (OpenSSL Salted__ passphrase format) in Next API routes
    `/api/encrypt` + `/api/decrypt`; Mongo stored ciphertext only.
    Those routes were **unauthenticated** — anyone with a ciphertext blob
    could call `/api/decrypt` and get plaintext.

## What it is now

- **vinext** build (`vite.config.mts`, `cloudflare.config.ts`, worker name
  `passket`, entry `./cloudflare-entry.ts`) on React 19, deployed with
  `vinext-cloudflare deploy` (script `deploy:vinext`).
- **Durable Objects SQLite**: `VaultStore` (`lib/cloudflare/VaultStore.ts`),
  one instance per vault (`idFromName("vault:<vaultId>")`), tables
  `meta(pin,salt)` + `keys(uid,provider,account,password,color)`.
  Replaces both Mongo collections and the Supabase `Users` pin row.
- **Routes rewritten in TypeScript** (edge-style handlers, shapes preserved):
  | Route | Before | Now |
  |---|---|---|
  | `POST /api/encrypt` | CryptoJS AES passphrase | v2 AES-256-GCM WebCrypto, **session-vault bound** |
  | `POST /api/decrypt` | CryptoJS AES passphrase | v1 (ownership proof) / v2 (cryptographically vault-bound), **session-vault bound** |
  | `POST /api/create/{userid}` | FastAPI → Mongo push | VaultStore DO `addKey`, ciphertext format enforced |
  | `GET /api/fetch/{userid}` | FastAPI → Mongo read | VaultStore DO `getKeys` (+ additive `hasPin`,`salt`) |
  | `DELETE /api/delete/{userid}/{uid}` | FastAPI → Mongo `$pull` | VaultStore DO `deleteKey` |
  | `GET /api/ping` | FastAPI | TS route (parity) |
  | `POST /api/vault/create` | — (Supabase sign-up) | new DO + per-vault salt |
  | `POST /api/vault/set-pin` | Supabase `Users` insert/update | DO meta pin verifier |
  | `POST /api/vault/unlock` | client-side compare only | server compare + HttpOnly session cookie + DO lockout after 5 failures (429) |
  | `POST /api/vault/lock` | Supabase signOut | clears session cookie |
  | `GET /api/vault/session` | — | reports unlocked state after reload |

## Crypto (security model preserved, algorithms upgraded)

- **PIN verifier stays client-derived.** Browser: PBKDF2-HMAC-SHA256
  (`utils/pbkdf2.ts`, WebCrypto `crypto.subtle`), 600,000 iterations,
  256-bit output, per-vault 128-bit random salt (stored in DO meta; salts
  are not secret). Raw PIN is never sent to the server — only the derived
  verifier. Argon2id has no native WebCrypto/workerd support; a WASM KDF
  was rejected for bundle/build risk. 600k PBKDF2-SHA256 + per-vault salt
  is strictly stronger than the original global-public-salt CryptoJS
  defaults. No custom crypto anywhere.
- **Vault AES stays server-side; DO stores ciphertext only.**
  AES-256-GCM (`utils/aes.ts`, WebCrypto), fresh 96-bit IV per message.
  Two wire formats:
  - `v2:<b64 iv>:<b64 ct+tag>` — new writes. HKDF-SHA256 over the
    `ENCRYPT_KEY` Worker secret with `info` bound to the session vaultId
    derives a per-vault AES key; vaultId is also AES-GCM additional
    authenticated data (AAD). A blob from another vault fails GCM
    authentication, so cross-vault decryption is cryptographically rejected.
  - `v1:<b64 iv>:<b64 ct+tag>` — legacy global-key blobs from the original
    rollout remain readable, but only when the exact blob already exists in
    the session vault's stored keys *and* predates the v2 rollout. Newly
    stored entries are marked in the DO (`owned_keys`) so a foreign v1 blob
    copied into another vault through `/api/create` cannot be replayed as
    "owned" legacy data.
  - `utils/ciphertext.ts` enforces strict canonical base64, a 12-byte IV and
    a >=16-byte ciphertext+tag for both formats; `/api/create` rejects
    anything else with 400 so plaintext cannot be persisted in the DO.
  - `ENCRYPT_KEY` is the existing 32-byte Worker secret (name only; value
    never committed or printed). ML-KEM was not attempted — AES-256-GCM is
    the documented choice per migration brief.
- **Strengthenings vs original:** encrypt/decrypt/create/delete use only the
  vaultId from the signed HttpOnly HMAC-SHA256 session cookie
  (`utils/session.ts`); unlock compares verifiers in constant time and is
  rate-limited in the DO (5 failed attempts per `(vaultId, CF-Connecting-IP)`
  bucket → 429 with `Retry-After`, auto-expiring, reset on success);
  `NewPass` no longer falls back to storing plaintext if encryption fails;
  `Drop`/`index` no longer show or copy ciphertext as if it were the decrypted
  secret; entry uids use `crypto.getRandomValues` (was `Math.random`).
- **Known parity/gaps (documented, not hidden):**
  - `GET /api/fetch/{userid}` remains unauthenticated by necessity (client
    needs `salt`/`hasPin` before unlocking to derive the verifier locally).
    It returns ciphertext only; plaintext requires the gated `/api/decrypt`.
  - VaultId is a bearer locator stored in localStorage (original userid
    appeared in URLs the same way). Paste it on a new device via
    `/auth/signin` to access the same vault.
  - Unlock is now bounded per `(vaultId, CF-Connecting-IP)` in the vault DO;
    distributed attempts from many IPs and `/api/vault/create` abuse are not
    rate limited. The 4-digit PIN remains a convenience gate, not a strong
    authentication factor. Consider Turnstile/IP-level controls as follow-up.
  - Session cookies are still 7-day bearer tokens; `/api/vault/lock` clears
    the cookie client-side only, so a copied cookie remains valid until expiry
    (server-side revocation is a possible follow-up).
  - Old CryptoJS ciphertexts are not decryptable in the new format.

## Data

- **Fresh database.** No Mongo/Supabase export exists in the repo (and the
  parent workspace env export contains no Mongo/`ENCRPT` entries for this
  app), so there was nothing to import. Existing Vercel-era vaults are not
  carried over; users create a new vault + PIN on first visit.

## Secrets (names only — values never committed)

- `ENCRYPT_KEY` — NEW generated 32-byte AES-256/HMAC key (base64), set with
  `wrangler secret put ENCRYPT_KEY` from a 0600 temp file, shredded after.
- No Supabase/Mongo/`NEXT_PUBLIC_*` secrets are used anymore. The old
  `NEXT_PUBLIC_SALT` public-salt design is gone (per-vault salts instead).

## Left in repo, inactive on Workers

- `api/index.py` + `requirements.txt` (FastAPI/Mongo backend) — superseded
  by the TS routes above; kept untouched for reference/rollback.
- `public/middleware.ts` — stray dead Supabase middleware copy that was
  never wired at the repo root; untouched.
- Unused dependencies still listed in `package.json` (`@supabase/*`,
  `crypto-js`, `@vercel/analytics`, `next` legacy scripts) — imports were
  removed from source; dropping the packages is a follow-up cleanup PR.
- `next.config.js` — kept for the legacy `next build` path; vinext warns
  its `webpack` key is ignored (same as batch-B precedents).

## Verification / typecheck

- `bunx tsc --noEmit` is clean both before and after `bun run build:vinext`.
  Generated `.cloudflare/types` stays in `tsconfig.json` for editor support;
  all `.json()` call sites go through `utils/json.ts` typed helpers, so the
  Workers-runtime `Promise<unknown>` typing does not break the app check.

## Vercel

- Untouched by this migration (no deletes, no pauses). PR checks from
  Vercel may still run on the branch; the live Worker is the target.
