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
