# Rollout: Shellys behind a range extender

energyapp #66 and ShellyLogger #3. A Shelly that is connected to another Shelly's access point
gets an address in that access point's subnet (192.168.33.x), which can't be reached from the
LAN. With the range extender on, the access point device forwards a port on its own LAN IP to
each client. ShellyLogger finds that port and stores it; energyapp uses it for schedules.

No database migration. Everything goes into `serviceAccess.customData`:

- `ipAddress`: unchanged, what the device reports (192.168.33.x for the extended device);
- `httpAddress`: the access point device's IP and the forwarded port, e.g. `10.0.5.40:3002`;
- `viaDeviceId`: the access point device.

## 1. Shelly settings

On the Shelly that acts as the access point: Wi-Fi → Access point on, with a password, and
"Range extender" on. Connect the far device to that access point.

## 2. ShellyLogger

Needs `EnergyApp:Enabled: true` (already on in production). The logger now also:

- publishes RPC calls to `<device>/rpc` and subscribes to `<Mqtt:ClientId>-rpc/rpc` for the
  replies. If the broker has ACLs, allow both for the logger's user.

Build and deploy the new image from `main`. Within a minute of the start the log should show:

```
Range extender on device <access point id> (10.0.5.x): 1 access point client(s)
Shelly device <device id> is reachable through range extender <access point id> at 10.0.5.x:30xx
```

`Access point client ... matches no known Shelly yet` means the client's MAC didn't match any
device id and its IP isn't known; check that the device has a `serviceAccess` row and sends
`status/wifi`.

Check in the database:

```powershell
'SELECT "accessId", "customData"->>''ipAddress'' AS ip, "customData"->>''httpAddress'' AS http, "customData"->>''viaDeviceId'' AS via FROM "serviceAccess" WHERE type = ''SHELLY'' ORDER BY 1;' | npx prisma db execute --stdin
```

(`db execute` prints no rows; run the same SQL in HeidiSQL to see them.)

## 3. energyapp

Deploy the new image. Then:

- Shelly → Laitteet: the extended device shows "Kantaman laajentimen kautta: <access point name>".
- Shelly → Ajastus: the extended device can be selected, and the current schedules load.
  A device on an access point without a forwarded port is listed under "Toisen Shellyn
  tukiaseman takana ilman välitettyä porttia".

## Rollback

Deploy the previous images. The extra `customData` keys are ignored by the old versions; to
remove them:

```sql
UPDATE "serviceAccess" SET "customData" = "customData" - 'httpAddress' - 'viaDeviceId' WHERE type = 'SHELLY';
```
