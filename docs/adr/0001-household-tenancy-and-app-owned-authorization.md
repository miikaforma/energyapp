# 0001: Household tenancy and app-owned authorization

- Status: Accepted
- Date: 2026-12-12

## Context

Access to data sources (Shelly, MELCloud, HomeWizard, Ruuvi, metering points, ...) is granted through a Keycloak user attribute `access-id` (a list of `{id, type}`). On sign-in, `updateUserAccesses` in `src/server/auth.ts` copies it into the `userAccess` table, which the routers query. `METERING_POINT` rows are the exception: the app already manages them.

Problems:

- Grants are edited in Keycloak, away from the data they describe, and a change only applies at the user's next sign-in. With database sessions that last 30 days, a revoked user can keep access for weeks.
- `userAccess` is a flat user ↔ data source link with no ownership or level, so "can view" and "can change schedules" can't be told apart, and nothing says who owns a device.
- There is no tenant concept, so one instance can't host several homes that keep their data apart.
- `serviceAccess` rows, including plaintext credentials, are created by hand in the database.
- The Solarman router only checks that the user is logged in.

## Decision

### Identity vs. authorization

- Keycloak handles authentication only. The one authorization fact kept there is the **instance admin** realm role.
- The admin role is checked **live** through the Keycloak Admin API, using a service account on the energyapp client with `view-users`. The check returns the user's composite realm roles and their `enabled` flag, cached for about 5 minutes. A user disabled in Keycloak loses their app session within that window. We don't use refresh tokens for this, because Keycloak's SSO session lifetime is much shorter than the app's 30-day sessions.
- The admin API is called with the energyapp client's own service account (client credentials). The realm and URL come from `KEYCLOAK_ISSUER`, and the role name is `energyapp-admin` (`KEYCLOAK_ADMIN_ROLE` can override it). The service account needs `view-users`: in the `master` realm it's under the `master-realm` client, in other realms under `realm-management`.
- If Keycloak can't be reached, normal requests are let through (fail open), so a Keycloak outage doesn't take the app down. The user is treated as *not* instance admin (fail closed).
- The `access-id` attribute sync is removed. All grants live in the app database.

### Tenancy model

- **Household** is the tenant. Every **data source** (`serviceAccess` row, metering points included) belongs to exactly one household (`serviceAccess.householdId`, required).
- **Household member**: a user's membership with a **household role**: `OWNER`, `ADMIN`, `MEMBER` or `VIEWER`. A user can belong to several households.
- **Access levels**, in order: `VIEW` (read measurements) < `CONTROL` (change Shelly schedules, set own notification preferences) < `MANAGE` (edit name/credentials/device image, share, move, remove).
- Metering points: reading contracts needs `VIEW`, editing contracts `CONTROL`, editing, sharing or deleting the metering point `MANAGE`. Only a household `OWNER`/`ADMIN` can create one, and it goes to their household. Sharing a metering point in its form creates `MANAGE` grants.
- Role → level: `OWNER`/`ADMIN` → `MANAGE`, `MEMBER` → `CONTROL`, `VIEWER` → `VIEW`. Only an `OWNER` can delete the household or change other members' roles.
- **Resource grant**: (data source, user, level). Grants only *add* access, either to users outside the household or above a member's role level. There are no deny rules.
- **Restricted** data source (`serviceAccess.restricted`): only the household's `OWNER`/`ADMIN` and users with a resource grant can access it.
- **Effective access** for (user, data source) = the highest of (role level, if a member and the source is not restricted, or if the member is `OWNER`/`ADMIN`) and (resource grant level).
- The instance admin can create households and assign or replace owners. They get **no** automatic access to household data and must become a member, which is visible to the household.
- Household creation is controlled by the env var `HOUSEHOLD_CREATION=ADMIN_ONLY|ANY_USER` (default `ADMIN_ONLY`).
- Members are added by email and must have signed in at least once. Invite links are future work.
- A data source can be **moved** to another household by someone who is `OWNER`/`ADMIN` in both, or by the instance admin. Resource grants are kept.
- **Removing** a data source sets `availableTo` (soft disable). History stays readable. No hard delete for now.
- **Selected household**: data pages show one household at a time. A user who can access data in more than one household gets a household selector in the app bar; with one household, nothing is shown. The choice is stored in a cookie so server-rendered pages see it too. A household appears in the selector if the user is a member of it or has a resource grant on any of its data sources (a shared device appears under its own household). This keeps device lists, "all devices" totals and "first device" defaults within one home. Seeing two households side by side is not supported. Management pages are per household and don't depend on the selection.
- Shared reference data (spot prices, Fingrid, Tankille, Cbase forecasts) stays global for any signed-in user.

### Enforcement

- The rules live in one Postgres view, `user_effective_access(userId, accessId, type, level)`. The app and external services (collectors, notification senders) read it, so the rules are implemented once.
- A single TypeScript module (`src/server/authz.ts`) wraps the view: `listAccessible(userId, type, minLevel)` and `assertAccess(userId, accessId, minLevel)`, which throws `FORBIDDEN`. Every router uses it, replacing the direct `userAccess` queries and adding real checks to Solarman. The combination rules (role × restricted × grant) are covered by `node:test` tests.
- `userAccess` is dropped once nothing reads it.

### Data sources and credentials

- A cloud login is a **service credential** (`serviceCredential`: household, type, email, password, cached token, login error). Data sources point to it with `serviceAccess.credentialId`, so one account's password is stored and changed in one place. Moving a data source to another household gives the target household its own copy of the credential.
- Passwords and cached tokens are encrypted at rest with AES-256-GCM, using the env var `CREDENTIALS_KEY` (32 random bytes, base64). Values are stored as `v1:…`, so a second key can be added later; there's no rotation tooling yet. Emails stay plaintext. Without the key the app still runs, but credentials can't be added or changed. Losing the key means re-entering the passwords.
- The API never returns passwords; the UI shows only "set / not set". They are checked with a real login to the provider on save.
- Only energyapp reads MELCloud credentials (MELCloudLogger uses its own, from its env), so no side-by-side column rollout is needed: the migration copies the existing per-device logins into credentials as they are, and the app encrypts each one on first use and clears the old copies on `serviceAccess`. A later migration drops the old credential columns from `serviceAccess`.
- A login the provider refuses is stored on the credential, and nothing uses it until someone saves a working password, because MELCloud locks accounts after repeated failures. Network and server errors are just retried later.
- MELCloud hourly data is fetched in the background (#48): the WebSocket server process runs a job at startup and every 6 hours that fetches, one request at a time, the days of the last 13 (plus today) that aren't stored completely, for every active MELCloud data source. `MELCLOUD_SYNC=off` disables it.
- Self-service in v1: **MELCloud only**, because it is the only integration that uses plain cloud credentials.
- Shelly devices publish to our own MQTT broker, so a device ID proves nothing. Devices that have published but have no `serviceAccess` row appear in an **unassigned devices** list that only the instance admin sees, and the admin assigns them to a household.
- Datahub sessions belong to one person, so each Datahub account is its own FingridDatahubLogger instance (#49). The instance admin creates accounts and links metering points to them; for that they see metering point EANs and household names, as with unassigned Shellys.
- HomeWizard, Sofar ("Solarman") and Ruuvi data sources are still created by the admin. Their collectors read device config from their own settings.

### Migration

1. Create one household that owns every existing `serviceAccess`, with the current maintainer as `OWNER`.
2. Turn every other user's existing `userAccess` rows into resource grants at `CONTROL` (`MANAGE` for metering points, which anyone with access could already edit, share and delete), so nobody gains or loses access. The owner is added with `prisma/scripts_manual/household_owner.sql`.
3. Remove the `access-id` sync. Data sources that belong to another home (e.g. one MELCloud) are moved afterwards with the move action.

### Delivery

1. **Foundation**: schema, `user_effective_access` view, `authz` module and tests, migration, routers switched, Keycloak sync removed. Users see no change.
2. **Households UI**: Keycloak Admin API admin check, household creation and members, resource grants, restricted flag, move action, unassigned Shelly devices.
3. **Self-service data sources**: service credentials with encryption, MELCloud add/edit, and the MELCloud background fetch (#48).

## Consequences

- Access changes take effect immediately, and revoking access no longer waits for a sign-in.
- One instance can host several homes, with sharing across homes and restrictions within one.
- External services must read `user_effective_access` instead of copying access rules.
- Known gap until the notification redesign: ShellyLogger's `PushNotificationDispatcher` picks recipients from notification preferences without checking access, so a user who loses access may still get pushes.
- Manual database edits remain for local-device data sources and Shelly IDs until the follow-up work below.

## Future work (separate issues)

- Redesign notifications, which are currently sent from several apps, on top of `user_effective_access`.
- Per-household MQTT credentials or topics so households can claim their own Shellys.
- Collectors (HomeWizard, Sofar, Ruuvi) read their device list from `serviceAccess`, removing manual database edits.
- Invite links for users who haven't signed in yet.
