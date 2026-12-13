import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { CredentialsKeyMissingError, decryptSecret, encryptSecret, isEncrypted, parseKey } from "./credentials";

const key = parseKey(randomBytes(32).toString("base64"));
const otherKey = parseKey(randomBytes(32).toString("base64"));

test("round trip, with a fresh IV every time", () => {
  const a = encryptSecret("salasana ÄÖ", key);
  const b = encryptSecret("salasana ÄÖ", key);
  assert.ok(a.startsWith("v1:") && isEncrypted(a));
  assert.notEqual(a, b);
  assert.equal(decryptSecret(a, key), "salasana ÄÖ");
});

test("legacy plaintext passes through, even without a key", () => {
  assert.equal(decryptSecret("old-password", null), "old-password");
  assert.equal(isEncrypted("old-password"), false);
});

test("wrong key or tampered value fails instead of returning garbage", () => {
  const value = encryptSecret("secret", key);
  assert.throws(() => decryptSecret(value, otherKey));
  const tampered = value.slice(0, -2) + (value.endsWith("A") ? "BB" : "AA");
  assert.throws(() => decryptSecret(tampered, key));
});

test("no key: encrypting or decrypting an encrypted value is refused", () => {
  assert.throws(() => encryptSecret("x", null), CredentialsKeyMissingError);
  assert.throws(() => decryptSecret(encryptSecret("x", key), null), CredentialsKeyMissingError);
});

test("the key must be 32 bytes", () => {
  assert.equal(parseKey(undefined), null);
  assert.throws(() => parseKey(randomBytes(16).toString("base64")));
});
