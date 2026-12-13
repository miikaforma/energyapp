# Glossary

Domain terms used in energyapp. Use these words in code, issues and docs.

## Access and tenancy

See [ADR-0001](docs/adr/0001-household-tenancy-and-app-owned-authorization.md).

- **Household**: the tenant. Owns data sources; users get access through membership in it. _Avoid:_ tenant, organization, home (in code).
- **Household member**: a user's membership in a household, with one **household role**.
- **Household role**: `OWNER`, `ADMIN`, `MEMBER` or `VIEWER`. Maps to an access level: `OWNER`/`ADMIN` → `MANAGE`, `MEMBER` → `CONTROL`, `VIEWER` → `VIEW`. Only an `OWNER` can delete the household or change roles.
- **Data source**: one `serviceAccess` row, for example a Shelly device, MELCloud account, HomeWizard meter, Ruuvi tag or metering point. Belongs to exactly one household. _Avoid:_ service access, device (when a metering point or account is meant).
- **Access level**: `VIEW` (read measurements) < `CONTROL` (change schedules, own notification preferences) < `MANAGE` (edit credentials, share, move, remove).
- **Resource grant**: gives one user an access level on one data source, in addition to any membership. Grants only add access. _Avoid:_ user access (the old `userAccess` table).
- **Service credential**: a stored cloud login (e.g. one MELCloud account) owned by a household and shared by its data sources. The password and cached token are encrypted with `CREDENTIALS_KEY`. _Avoid:_ account (alone), credentials on the data source.
- **Restricted**: a flag on a data source. Only the household's `OWNER`/`ADMIN` and users with a resource grant can access it.
- **Effective access**: the access level a user actually has on a data source, combining role, restricted and grants. Exposed by the `user_effective_access` view.
- **Selected household**: the household whose data the data pages currently show, chosen with the household selector (only shown to users with access in more than one household).
- **Instance admin**: a user with the Keycloak instance-admin realm role. Manages households and assigns Shelly devices, but has no automatic access to household data.
- **Datahub account**: one person's Datahub login, served by its own FingridDatahubLogger instance (a URL). Global, not owned by a household; only the instance admin creates accounts and links metering points to them. A metering point without an account is not fetched.
- **Unassigned device**: a Shelly that has published to the MQTT broker but has no data source row yet. Only the instance admin sees these.
