import { describe, it, expect, beforeEach, afterEach } from "vitest";
import crypto from "crypto";
import { encrypt, decrypt, encryptJson, decryptJson, CryptoError } from "../lib/crypto";

const TEST_MASTER_KEY = crypto.randomBytes(32).toString("base64");

const originalMasterKey = process.env.MASTER_KEY;

beforeEach(() => {
  process.env.MASTER_KEY = TEST_MASTER_KEY;
});

afterEach(() => {
  process.env.MASTER_KEY = originalMasterKey;
});

describe("crypto", () => {
  it("round trip encrypt/decrypt", () => {
    const plaintext = "hello world";
    const payload = encrypt(plaintext);
    expect(decrypt(payload)).toBe(plaintext);
  });

  it("different IV each time", () => {
    const plaintext = "same plaintext";
    const p1 = encrypt(plaintext);
    const p2 = encrypt(plaintext);
    expect(p1).not.toBe(p2);
    expect(decrypt(p1)).toBe(plaintext);
    expect(decrypt(p2)).toBe(plaintext);
  });

  it("tampering ciphertext fails", () => {
    const payload = encrypt("test data");
    const parts = payload.split(":");
    const ct = Buffer.from(parts[3], "base64url");
    ct[0] ^= 0xff; // flip a bit
    parts[3] = ct.toString("base64url");
    expect(() => decrypt(parts.join(":"))).toThrow(CryptoError);
  });

  it("tampering tag fails", () => {
    const payload = encrypt("test data");
    const parts = payload.split(":");
    const tag = Buffer.from(parts[2], "base64url");
    tag[0] ^= 0xff; // flip a bit
    parts[2] = tag.toString("base64url");
    expect(() => decrypt(parts.join(":"))).toThrow(CryptoError);
  });

  it("tampering IV fails", () => {
    const payload = encrypt("test data");
    const parts = payload.split(":");
    const iv = Buffer.from(parts[1], "base64url");
    iv[0] ^= 0xff; // flip a bit
    parts[1] = iv.toString("base64url");
    expect(() => decrypt(parts.join(":"))).toThrow(CryptoError);
  });

  it("wrong key fails", () => {
    const payload = encrypt("test data");
    process.env.MASTER_KEY = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="; // different 32-byte key
    expect(() => decrypt(payload)).toThrow(CryptoError);
  });

  it("invalid format fails", () => {
    expect(() => decrypt("not-a-valid-payload")).toThrow(CryptoError);
    expect(() => decrypt("v1:only:two:parts")).toThrow(CryptoError);
  });

  it("unicode text round trip", () => {
    const plaintext = "héllo wörld 🔑";
    const payload = encrypt(plaintext);
    expect(decrypt(payload)).toBe(plaintext);
  });

  it("encryptJson/decryptJson round trip", () => {
    const obj = { foo: "bar", num: 42, nested: { deep: true } };
    const payload = encryptJson(obj);
    expect(decryptJson(payload)).toEqual(obj);
  });

  it("decryptJson returns typed object", () => {
    interface MyObj { name: string; value: number }
    const payload = encryptJson({ name: "test", value: 123 });
    const result = decryptJson<MyObj>(payload);
    expect(result.name).toBe("test");
    expect(result.value).toBe(123);
  });
});
