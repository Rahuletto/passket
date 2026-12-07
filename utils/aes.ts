// Vault AES — SERVER ONLY (imported by pages/api routes, never by client code).
//
// Replaces the original CryptoJS passphrase AES (utils/aes.ts @ af6ee01:
// CryptoJS.AES.encrypt(JSON.stringify(text), process.env.ENCRPT), OpenSSL
// Salted__ / EVP_BytesToKey-MD5 format) with AES-256-GCM via WebCrypto:
//   key  = ENCRYPT_KEY Worker secret (32 random bytes, base64) — NEW value,
//          generated at deploy time, never committed.
//   iv   = fresh random 96-bit IV per message (crypto.getRandomValues).
//   wire = "v1:<base64 iv>:<base64 ciphertext+tag>".
// The Durable Object stores only this ciphertext (see lib/cloudflare/VaultStore.ts).
// Old CryptoJS ciphertexts are NOT decryptable under this format — the
// migration starts from a fresh DO database (no Mongo export exists in repo).

function b64encode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function b64decode(text: string): Uint8Array {
  const bin = atob(text);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function importKey(keyB64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    b64decode(keyB64) as BufferSource,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function Encrypt(text: string, keyB64: string): Promise<string> {
  const key = await importKey(keyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    new TextEncoder().encode(text),
  );
  return `v1:${b64encode(iv)}:${b64encode(new Uint8Array(cipher))}`;
}

export async function Decrypt(text: string, keyB64: string): Promise<string> {
  const parts = text.split(":");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new Error("unsupported ciphertext format");
  }
  const key = await importKey(keyB64);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64decode(parts[1]) as BufferSource },
    key,
    b64decode(parts[2]) as BufferSource,
  );
  return new TextDecoder().decode(plain);
}
