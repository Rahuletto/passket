// Unlocked-vault session cookie — SERVER ONLY.
//
// Strengthening vs original: /api/encrypt, /api/decrypt and the vault
// mutation routes were unauthenticated (anyone holding a ciphertext blob
// could call /api/decrypt). Now unlock (POST /api/vault/unlock, PIN verifier
// compared server-side) mints an HttpOnly cookie:
//   passket_session = <vaultId>.<expiresUnix>.<hmac-sha256 hex>
// HMAC key material derives from the ENCRYPT_KEY Worker secret via WebCrypto
// importKey("raw", ..., {name:"HMAC", hash:"SHA-256"}) — no custom crypto.

const COOKIE_NAME = "passket_session";
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

function b64decode(text: string): Uint8Array {
  const bin = atob(text);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function hmacKey(keyB64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    b64decode(keyB64) as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signSession(
  vaultId: string,
  keyB64: string,
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payload = `${vaultId}.${exp}`;
  const sig = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(keyB64),
    new TextEncoder().encode(payload),
  );
  return `${payload}.${hex(sig)}`;
}

export async function verifySession(
  cookieValue: string | null | undefined,
  keyB64: string,
): Promise<string | null> {
  if (!cookieValue) return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 3) return null;
  const [vaultId, expText, sig] = parts;
  const exp = Number(expText);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
  const expected = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(keyB64),
    new TextEncoder().encode(`${vaultId}.${expText}`),
  );
  return timingSafeEqual(sig, hex(expected)) ? vaultId : null;
}

export function sessionCookieHeader(value: string): string {
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}`;
}

export function clearCookieHeader(): string {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function readSessionCookie(req: Request): string | null {
  const header = req.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE_NAME) return rest.join("=");
  }
  return null;
}

export async function sessionVaultId(
  req: Request,
  keyB64: string,
): Promise<string | null> {
  return verifySession(readSessionCookie(req), keyB64);
}
