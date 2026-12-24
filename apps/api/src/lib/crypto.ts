import crypto from "crypto";

const KEY_ID = "v1";

export class CryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CryptoError";
  }
}

export function normalizeMasterKey(masterKeyB64: string | undefined, label = "MASTER_KEY"): Buffer {
  if (!masterKeyB64) {
    throw new CryptoError(`${label} is not configured`);
  }
  const key = Buffer.from(masterKeyB64, "base64");
  if (key.length !== 32) {
    throw new CryptoError(`${label} must decode to exactly 32 bytes`);
  }
  return key;
}

function getMasterKey(): Buffer {
  return normalizeMasterKey(process.env.MASTER_KEY);
}

export function encryptWithKey(plaintext: string, key: Buffer): string {
  if (key.length !== 32) throw new CryptoError("Encryption key must be exactly 32 bytes");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${KEY_ID}:${iv.toString("base64url")}:${tag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

export function decryptWithKey(payload: string, key: Buffer): string {
  if (key.length !== 32) throw new CryptoError("Decryption key must be exactly 32 bytes");
  const parts = payload.split(":");
  if (parts.length !== 4) {
    throw new CryptoError("Invalid encrypted payload format");
  }
  const [keyId, ivB64, tagB64, ciphertextB64] = parts;

  if (keyId !== KEY_ID) {
    throw new CryptoError(`Unsupported key version: ${keyId}`);
  }

  let iv: Buffer;
  let tag: Buffer;
  let ciphertext: Buffer;
  try {
    iv = Buffer.from(ivB64, "base64url");
    tag = Buffer.from(tagB64, "base64url");
    ciphertext = Buffer.from(ciphertextB64, "base64url");
  } catch {
    throw new CryptoError("Invalid base64url encoding in encrypted payload");
  }

  if (iv.length !== 12) {
    throw new CryptoError("Invalid IV length");
  }

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);

  let plaintext: string;
  try {
    plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new CryptoError("Decryption failed: payload may be tampered or wrong key");
  }

  return plaintext;
}

export function encrypt(plaintext: string): string {
  return encryptWithKey(plaintext, getMasterKey());
}

export function decrypt(payload: string): string {
  return decryptWithKey(payload, getMasterKey());
}

export function encryptJsonWithKey(obj: unknown, key: Buffer): string {
  return encryptWithKey(JSON.stringify(obj), key);
}

export function decryptJsonWithKey<T = unknown>(payload: string, key: Buffer): T {
  return JSON.parse(decryptWithKey(payload, key)) as T;
}

export function encryptJson(obj: unknown): string {
  return encryptJsonWithKey(obj, getMasterKey());
}

export function decryptJson<T = unknown>(payload: string): T {
  return JSON.parse(decryptWithKey(payload, getMasterKey())) as T;
}
