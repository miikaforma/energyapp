import type { PrismaClient } from "@energyapp/generated/client";
import { env } from "@energyapp/env";

/**
 * Live user status from Keycloak (ADR-0001): is the user still enabled, and
 * do they have the instance-admin realm role. Checked on every protected
 * tRPC call and cached for a few minutes per user.
 *
 * If Keycloak can't be reached, requests are let through (fail open) but the
 * user is not treated as instance admin (fail closed).
 */

export type KeycloakUserStatus =
  | { state: "active"; roles: string[] }
  /** Deleted or disabled in Keycloak. */
  | { state: "gone" }
  /** Keycloak couldn't be asked (down, misconfigured, ...). */
  | { state: "unknown" };

export type UserStatus = { active: boolean; isInstanceAdmin: boolean };

const ACTIVE_TTL_MS = 5 * 60_000;
const UNKNOWN_TTL_MS = 30_000;
const TIMEOUT_MS = 3_000;

const adminRole = () => env.KEYCLOAK_ADMIN_ROLE ?? "energyapp-admin";
// http://host/realms/x -> http://host/admin/realms/x
const adminBaseUrl = () => env.KEYCLOAK_ISSUER.replace("/realms/", "/admin/realms/");

let serviceToken: { value: string; expiresAt: number } | null = null;

const getServiceToken = async (): Promise<string> => {
  if (serviceToken && serviceToken.expiresAt > Date.now()) return serviceToken.value;
  const response = await fetch(`${env.KEYCLOAK_ISSUER}/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: env.KEYCLOAK_CLIENT_ID,
      client_secret: env.KEYCLOAK_CLIENT_SECRET,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Keycloak token request failed: ${response.status}`);
  const body = (await response.json()) as { access_token: string; expires_in: number };
  // Renew 30 s before it expires.
  serviceToken = { value: body.access_token, expiresAt: Date.now() + (body.expires_in - 30) * 1000 };
  return serviceToken.value;
};

/** Asks Keycloak's admin API about one Keycloak user. */
export const fetchKeycloakUserStatus = async (keycloakUserId: string): Promise<KeycloakUserStatus> => {
  try {
    const token = await getServiceToken();
    const get = (path: string) =>
      fetch(`${adminBaseUrl()}/users/${encodeURIComponent(keycloakUserId)}${path}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

    const userResponse = await get("");
    if (userResponse.status === 404) return { state: "gone" };
    if (!userResponse.ok) throw new Error(`Keycloak user request failed: ${userResponse.status}`);
    const user = (await userResponse.json()) as { enabled?: boolean };
    if (user.enabled === false) return { state: "gone" };

    const rolesResponse = await get("/role-mappings/realm/composite");
    if (!rolesResponse.ok) throw new Error(`Keycloak roles request failed: ${rolesResponse.status}`);
    const roles = (await rolesResponse.json()) as { name: string }[];
    return { state: "active", roles: roles.map((role) => role.name) };
  } catch (error) {
    console.warn("Keycloak user status unavailable:", error instanceof Error ? error.message : error);
    return { state: "unknown" };
  }
};

let statusSource = fetchKeycloakUserStatus;

/** Tests replace Keycloak with a function of their own. */
export const setKeycloakStatusSourceForTests = (source: typeof fetchKeycloakUserStatus) => {
  statusSource = source;
  cache.clear();
};

const cache = new Map<string, { status: UserStatus; expiresAt: number }>();

type Db = Pick<PrismaClient, "account" | "session">;

/** The app user's status, from cache or Keycloak. Deletes the sessions of users gone from Keycloak. */
export const getUserStatus = async (db: Db, userId: string): Promise<UserStatus> => {
  const cached = cache.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached.status;

  const account = await db.account.findFirst({
    where: { userId, provider: "keycloak" },
    select: { providerAccountId: true },
  });
  const keycloak: KeycloakUserStatus = account
    ? await statusSource(account.providerAccountId)
    : { state: "unknown" };

  let status: UserStatus;
  let ttl = ACTIVE_TTL_MS;
  if (keycloak.state === "active") {
    status = { active: true, isInstanceAdmin: keycloak.roles.includes(adminRole()) };
  } else if (keycloak.state === "gone") {
    status = { active: false, isInstanceAdmin: false };
    await db.session.deleteMany({ where: { userId } });
  } else {
    status = { active: true, isInstanceAdmin: false };
    ttl = UNKNOWN_TTL_MS;
  }

  cache.set(userId, { status, expiresAt: Date.now() + ttl });
  return status;
};
