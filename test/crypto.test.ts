import { describe, expect, it } from "vitest";
import {
  deviceToken,
  normalizePairCode,
  openSecret,
  openTokens,
  PAIR_ALPHABET,
  pairCode,
  sealSecret,
  sealTokens,
  sha256Hex,
} from "../src/store/crypto.ts";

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

describe("token sealing", () => {
  const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
  const tokens = { access_token: "a", refresh_token: "r" };

  it("opens what it sealed, with a fresh IV every time", async () => {
    const one = await sealTokens(tokens, 1, KEY);
    const two = await sealTokens(tokens, 1, KEY);
    expect(one).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
    expect(one).not.toBe(two);
    expect(await openTokens(one, 1, KEY)).toEqual(tokens);
  });

  it("refuses another athlete's row, another key or a changed byte", async () => {
    const sealed = await sealTokens(tokens, 1, KEY);
    await expect(openTokens(sealed, 2, KEY)).rejects.toThrow();
    await expect(openTokens(sealed, 1, btoa("x".repeat(32)))).rejects.toThrow();
    const flipped = `${sealed.slice(0, -2)}${sealed.endsWith("A") ? "B" : "A"}${sealed.slice(-1)}`;
    await expect(openTokens(flipped, 1, KEY)).rejects.toThrow();
    await expect(sealTokens(tokens, 1, btoa("short"))).rejects.toThrow(/32 bytes/);
  });

  it("seals a secret text, bound to its athlete, with a fresh IV each time", async () => {
    const key = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
    const text = "https://cal.runna.com/abc.ics";
    const a = await sealSecret(text, 42, key);
    const b = await sealSecret(text, 42, key);
    expect(a).toMatch(/^v1\./);
    expect(a).not.toBe(b);
    expect(await openSecret(a, 42, key)).toBe(text);
    await expect(openSecret(a, 43, key)).rejects.toThrow();
  });
});
