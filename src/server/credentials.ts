import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { env } from "@energyapp/env";

/**
 * Encryption for stored cloud passwords and tokens (ADR-0001, #43).
 *
 * Values are AES-256-GCM encrypted with CREDENTIALS_KEY (32 random bytes,
 * base64) and stored as "v1:" + base64(iv | auth tag | ciphertext). The
 * version prefix leaves room for a second key later. Values without the
 * prefix are legacy plaintext, readable without a key, and are encrypted the
 * next time they're used.
 */

const PREFIX = "v1:";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class CredentialsKeyMissingError extends Error {
  constructor() {
    super("CREDENTIALS_KEY is not set");
  }
}

export const parseKey = (base64: string | undefined | null): Buffer | null => {
  if (!base64) return null;
  const key = Buffer.from(base64, "base64");
  if (key.length !== 32) throw new Error("CREDENTIALS_KEY must be 32 bytes, base64-encoded");
  return key;
};

let keyForTests: Buffer | null | undefined;
/** Tests set the key here instead of through the environment; undefined restores it. */
export const setCredentialsKeyForTests = (base64: string | null | undefined) => {
  keyForTests = base64 === undefined ? undefined : parseKey(base64);
};

export const currentKey = (): Buffer | null =>
  keyForTests !== undefined ? keyForTests : parseKey(env.CREDENTIALS_KEY);

export const isEncrypted = (value: string | null | undefined) => !!value?.startsWith(PREFIX);

export const encryptSecret = (plain: string, key: Buffer | null = currentKey()): string => {
  if (!key) throw new CredentialsKeyMissingError();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
};

/** Decrypts a stored value; legacy plaintext is returned as is. */
export const decryptSecret = (value: string, key: Buffer | null = currentKey()): string => {
  if (!isEncrypted(value)) return value;
  if (!key) throw new CredentialsKeyMissingError();
  const data = Buffer.from(value.slice(PREFIX.length), "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, IV_BYTES));
  decipher.setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(data.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
};
