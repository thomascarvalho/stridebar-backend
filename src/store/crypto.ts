// Random tokens, pair codes and hashes. Web Crypto only: it is what the Workers runtime provides.

/** The characters a pair code is made of: no 0/O, 1/I/L, so it reads and types without mistakes. */
export const PAIR_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PAIR_CODE_LENGTH = 6;

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A device token: 32 random bytes, base64url. The bar keeps it; the backend only keeps its hash. */
export function deviceToken(): string {
  return base64url(randomBytes(32));
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * A pair code: 6 characters drawn from PAIR_ALPHABET. Bytes of 248 and above are thrown away, so
 * each character is equally likely (248 is the largest multiple of 31 under 256).
 */
export function pairCode(): string {
  const limit = 256 - (256 % PAIR_ALPHABET.length);
  let code = "";
  while (code.length < PAIR_CODE_LENGTH) {
    for (const byte of randomBytes(PAIR_CODE_LENGTH * 2)) {
      if (byte >= limit) continue;
      code += PAIR_ALPHABET[byte % PAIR_ALPHABET.length];
      if (code.length === PAIR_CODE_LENGTH) break;
    }
  }
  return code;
}

/** What a person typed, as a pair code: upper case, without spaces or dashes; null if it cannot be one. */
export function normalizePairCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== PAIR_CODE_LENGTH) return null;
  for (const ch of code) if (!PAIR_ALPHABET.includes(ch)) return null;
  return code;
}

export function fromBase64url(text: string): Uint8Array {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

/** A person's Strava access, as it is stored: encrypted, never in clear. */
export interface StravaTokens {
  access_token: string;
  refresh_token: string;
}

async function tokenKey(keyBase64: string, usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  const raw = Uint8Array.from(atob(keyBase64), (ch) => ch.charCodeAt(0));
  if (raw.length !== 32) throw new Error("TOKEN_ENC_KEY must be 32 bytes, base64");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, [usage]);
}

/**
 * Encrypts a text with AES-GCM, a fresh 12-byte IV every time. The athlete id is authenticated
 * with it, so a row's secret cannot be moved to another athlete's row.
 * Format: "v1.<iv>.<ciphertext>", base64url.
 */
export async function sealSecret(text: string, athleteId: number, keyBase64: string): Promise<string> {
  const iv = randomBytes(12);
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(String(athleteId)) },
    await tokenKey(keyBase64, "encrypt"),
    new TextEncoder().encode(text),
  );
  return `v1.${base64url(iv)}.${base64url(new Uint8Array(sealed))}`;
}

/** The text back, or an error if the key, the athlete or the data does not match. */
export async function openSecret(sealed: string, athleteId: number, keyBase64: string): Promise<string> {
  const [version, iv, data] = sealed.split(".");
  if (version !== "v1" || iv === undefined || data === undefined) throw new Error("unknown token format");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64url(iv), additionalData: new TextEncoder().encode(String(athleteId)) },
    await tokenKey(keyBase64, "decrypt"),
    fromBase64url(data),
  );
  return new TextDecoder().decode(plain);
}

/** Encrypts an athlete's tokens: sealSecret over their JSON. */
export async function sealTokens(tokens: StravaTokens, athleteId: number, keyBase64: string): Promise<string> {
  return sealSecret(JSON.stringify(tokens), athleteId, keyBase64);
}

/** The tokens back, or an error if the key, the athlete or the data does not match. */
export async function openTokens(sealed: string, athleteId: number, keyBase64: string): Promise<StravaTokens> {
  const tokens = JSON.parse(await openSecret(sealed, athleteId, keyBase64)) as StravaTokens;
  if (typeof tokens.access_token !== "string" || typeof tokens.refresh_token !== "string")
    throw new Error("bad tokens");
  return tokens;
}

/** A random OAuth state: 32 bytes, base64url. */
export function oauthState(): string {
  return base64url(randomBytes(32));
}

/** Whether two secrets are equal, in a time that does not depend on where they differ, nor on their lengths. */
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const encode = async (text: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  const [x, y] = await Promise.all([encode(a), encode(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
