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
  | `POST /api/encrypt` | CryptoJS AES passphrase | AES-256-GCM WebCrypto, **session required** |
  | `POST /api/decrypt` | CryptoJS AES passphrase | AES-256-GCM WebCrypto, **session required** |
  | `POST /api/create/{userid}` | FastAPI → Mongo push | VaultStore DO `addKey` |
  | `GET /api/fetch/{userid}` | FastAPI → Mongo read | VaultStore DO `getKeys` (+ additive `hasPin`,`salt`) |
  | `DELETE /api/delete/{userid}/{uid}` | FastAPI → Mongo `$pull` | VaultStore DO `deleteKey` |
  | `GET /api/ping` | FastAPI | TS route (parity) |
  | `POST /api/vault/create` | — (Supabase sign-up) | new DO + per-vault salt |
  | `POST /api/vault/set-pin` | Supabase `Users` insert/update | DO meta pin verifier |
  | `POST /api/vault/unlock` | client-side compare only | server compare + HttpOnly session cookie |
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
  AES-256-GCM (`utils/aes.ts`, WebCrypto), fresh 96-bit IV per message,
  wire format `v1:<b64 iv>:<b64 ct+tag>`, key = `ENCRYPT_KEY` Worker
  secret (new 32-byte random value generated at deploy; replaces the
  original misspelled passphrase env `ENCRPT`). ML-KEM was not attempted —
  AES-256-GCM is the documented choice per migration brief.
- **Strengthenings vs original:** encrypt/decrypt/create/delete require an
  unlocked-vault session (HMAC-SHA256 cookie signed with `ENCRYPT_KEY`,
  `utils/session.ts`); unlock compares verifiers in constant time;
  `NewPass` no longer falls back to storing plaintext if encryption fails;
  entry uids use `crypto.getRandomValues` (was `Math.random`).
- **Known parity/gaps (documented, not hidden):**
  - `GET /api/fetch/{userid}` remains unauthenticated by necessity (client
    needs `salt`/`hasPin` before unlocking to derive the verifier locally).
    It returns ciphertext only; plaintext requires the gated `/api/decrypt`.
  - VaultId is a bearer locator stored in localStorage (original userid
    appeared in URLs the same way). Paste it on a new device via
    `/auth/signin` to access the same vault.
  - No rate limiting on unlock/create attempts endpoint-side (4-digit PIN
    space is inherently small; the server-side AES key is what protects
    ciphertext at rest). Consider Turnstile/rate-limit as follow-up.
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

## Vercel

- Untouched by this migration (no deletes, no pauses). PR checks from
  Vercel may still run on the branch; the live Worker is the target.
