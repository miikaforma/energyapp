import { info } from "console";

import type { PrismaClient } from "@energyapp/generated/client";
import { currentKey, decryptSecret, encryptSecret, isEncrypted } from "@energyapp/server/credentials";
import { melCloud, MelCloudLoginError } from "@energyapp/server/integration/melcloudClient";

// Tokens for stored MELCloud credentials (ADR-0001, #43).

type Db = Pick<PrismaClient, "serviceCredential" | "serviceAccess">;

/** The credential has a stored login failure; nothing uses it until the password is updated. */
export class CredentialBlockedError extends Error {
  constructor(message: string) {
    super(`Kirjautuminen epäonnistui – päivitä salasana. (${message})`);
  }
}

/** Encrypted when a key is configured; plaintext otherwise, as before encryption. */
const protect = (value: string, key: Buffer | null) => (key ? encryptSecret(value, key) : value);

/**
 * A valid MELCloud token for the credential: the cached one, or a new login.
 * A refused login is stored on the credential and blocks it (MELCloud locks
 * accounts after repeated failures). With a key configured, plaintext left
 * from before encryption is encrypted here and the old copies on the data
 * sources are cleared.
 */
export const getCredentialToken = async (db: Db, credentialId: number): Promise<string> => {
  const credential = await db.serviceCredential.findUniqueOrThrow({ where: { id: credentialId } });
  if (credential.loginError) throw new CredentialBlockedError(credential.loginError);
  const key = currentKey();

  if (credential.token && credential.tokenExpiresAt && credential.tokenExpiresAt > new Date()) {
    const token = decryptSecret(credential.token, key);
    if (key && (!isEncrypted(credential.token) || (credential.password && !isEncrypted(credential.password)))) {
      await encryptLegacy(db, credentialId, key, credential.password, token);
    }
    return token;
  }

  if (!credential.password) throw new Error(`Credential ${credentialId} has no password`);
  const password = decryptSecret(credential.password, key);
  let login: { token: string; expiresAt: Date };
  try {
    info(`Logging in to MELCloud for credential ${credentialId}`);
    login = await melCloud().login(credential.email, password);
  } catch (error) {
    if (error instanceof MelCloudLoginError) {
      await db.serviceCredential.update({
        where: { id: credentialId },
        data: { loginError: error.message, loginErrorAt: new Date(), token: null, tokenExpiresAt: null },
      });
    }
    throw error;
  }
  await db.serviceCredential.update({
    where: { id: credentialId },
    data: { token: protect(login.token, key), tokenExpiresAt: login.expiresAt },
  });
  if (key && !isEncrypted(credential.password)) {
    await encryptLegacy(db, credentialId, key, credential.password, null);
  }
  return login.token;
};

const encryptLegacy = async (db: Db, credentialId: number, key: Buffer, password: string | null, token: string | null) => {
  info(`Encrypting stored MELCloud credential ${credentialId}`);
  await db.serviceCredential.update({
    where: { id: credentialId },
    data: {
      ...(password && !isEncrypted(password) ? { password: encryptSecret(password, key) } : {}),
      ...(token ? { token: encryptSecret(token, key) } : {}),
    },
  });
  // The pre-#43 copies on the data sources.
  await db.serviceAccess.updateMany({
    where: { credentialId },
    data: { password: null, token: null, tokenExpiresAt: null },
  });
};

/** Logs in with a password entered in the UI and stores it, encrypted; clears any login error. */
export const saveCredentialPassword = async (
  db: Db,
  credential: { householdId: number; email: string },
  password: string,
) => {
  const key = currentKey();
  const encryptedPassword = encryptSecret(password, key); // refuses without a key, before any login
  const login = await melCloud().login(credential.email, password);
  const data = {
    password: encryptedPassword,
    token: encryptSecret(login.token, key),
    tokenExpiresAt: login.expiresAt,
    loginError: null,
    loginErrorAt: null,
  };
  return db.serviceCredential.upsert({
    where: { householdId_type_email: { householdId: credential.householdId, type: "MELCLOUD", email: credential.email } },
    update: data,
    create: { householdId: credential.householdId, type: "MELCLOUD", email: credential.email, ...data },
  });
};

/** The token for a MELCloud data source. */
export const getAccessTokenByDeviceId = async (db: Db, deviceId: string) => {
  const source = await db.serviceAccess.findUnique({
    where: { accessId: deviceId, type: "MELCLOUD" },
    select: { credentialId: true },
  });
  if (!source) throw new Error("No service access found");
  if (!source.credentialId) throw new Error("MELCloud-laitteelle ei ole tallennettu tunnuksia");
  return getCredentialToken(db, source.credentialId);
};
