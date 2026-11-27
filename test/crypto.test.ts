import { describe, expect, it } from "vitest";
import { deviceToken, normalizePairCode, PAIR_ALPHABET, pairCode, sha256Hex } from "../src/store/crypto.ts";

describe("crypto", () => {
  it("draws 6-character codes from the alphabet, every character in use", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const code = pairCode();
      expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
      for (const ch of code) seen.add(ch);
    }
    expect(seen.size).toBe(PAIR_ALPHABET.length);
  });

  it("makes 32-byte base64url device tokens, all different", () => {
    const tokens = new Set(Array.from({ length: 200 }, deviceToken));
    expect(tokens.size).toBe(200);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("hashes with SHA-256", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("reads a typed code whatever the case, spaces and dashes", () => {
    expect(normalizePairCode(" k7f 29q ")).toBe("K7F29Q");
    expect(normalizePairCode("K7F-29Q")).toBe("K7F29Q");
    expect(normalizePairCode("K7F29")).toBeNull();
    expect(normalizePairCode("K0F29Q")).toBeNull();
    expect(normalizePairCode("K7F29QX")).toBeNull();
  });
});
