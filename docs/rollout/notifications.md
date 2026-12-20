# Production rollout: notifications

Steps to take the notification redesign (#44) to production. energyapp's WebSocket process becomes the only sender of web pushes; ShellyLogger and DayAheadPrices only write events to `notificationEvent`. Add steps here as #55–#58 need them.

**#54, #55 and #57 go out in the same release.** If the new energyapp runs while the old ShellyLogger or DayAheadPrices still send their own pushes, users get the Shelly and price notifications twice; if the new ones run without the new energyapp, nobody gets them.

## 1. Before you start

- Back up the production database.
- Check that the energyapp commit you deploy includes `prisma/migrations/20261218000000_notifications` and `20261219000000_shelly_runs`.
- Have the new ShellyLogger (#55) and DayAheadPrices (#57) images ready.

## 2. Stop the old senders

Stop the ShellyLogger and DayAheadPrices services, so that nothing sends while the database changes.

## 3. Apply the migration

```
npx prisma migrate status
npx prisma migrate deploy
```

`migrate status` should list `20261218000000_notifications` and `20261219000000_shelly_runs` as pending. The first adds `notificationEvent` (with a trigger that wakes the sender), `notificationPreference`, `notificationSettings` and `notificationDelivery`, and moves the existing choices:

- every **enabled** Shelly preference becomes a per-user choice: power started/stopped → "Kulutus alkoi/loppui", offline/online as before, for the same device or group;
- quiet hours: the first enabled ones of each user apply to all of their notifications;
- users with any push subscription that had spot prices on get "Huomisen hinnat julkaistu".

Cooldowns are gone. The second migration (#55) adds `shelly_run` (runs of consumption, written by ShellyLogger) and `shellyDeviceSettings`, and moves the power thresholds and offline delays from the old preferences there: per device, the highest value any user had set. Household OWNER/ADMIN can change them on the device page with the "Asetukset" button (#56); empty uses the logger's default. It also adds `shelly_device_state.is_output_on`, `output_changed_at` and `shelly_device_output_event` with `IF NOT EXISTS`: production already has them from ShellyLogger's old script.

The third migration (#52), `20261221000000_datahub_login_notice`, adds `datahubAccount.loginNotifiedAt`: when the admins were last told that an account needs a login. The first 401 notifies them, a reminder follows every 24 hours (with `DATAHUB_SYNC=on`), and a working fetch clears it. Instance admins turn the push on at Asetukset → Ilmoitukset → Ylläpito.

**Production (2026-12-20):** the first two migrations were already applied to the production database by mistake, so `migrate status` lists only `20261221000000_datahub_login_notice` as pending. Their data moves ran then: choices changed in the old app after that aren't carried over.

You check the moved choices on Asetukset → Ilmoitukset in step 5.

## 4. Environment

energyapp:

- `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` stay as they are. Browsers subscribed with these keys keep working.
- New `VAPID_SUBJECT`: a contact for the push services, `mailto:you@example.com` or the app's `https://` address. Without it the default `mailto:admin@localhost` is used, which Apple's push service may refuse.
- `NOTIFICATIONS` is on by default; `NOTIFICATIONS=off` stops the sender (e.g. in a second environment that shares the database).

ShellyLogger (#55), new image from `main`:

- `EnergyApp__Enabled=true`: groups, device settings and notification events come from energyapp's tables. Without it the logger records device runs only and writes no events.
- Remove `PushNotifications__*` (VAPID keys, dispatch interval), `ShellyState__ConsumptionStopThresholdWatts` and `ShellyState__ConsumptionRequiredSamples`: no longer used. A device now consumes from the first reading at or above its threshold.
- `ShellyState__ConsumptionStartThresholdWatts` is the threshold for devices without their own setting (default 10 W). `ShellyState__RunMergeSeconds` (default 120): a run that starts again this soon continues the same run.

DayAheadPrices (#57), new image from `main`:

- `EnergyApp__Enabled=true`: it writes a "prices published" event instead of sending the push itself.
- Remove `PushNotification__*` (Enabled, Subject, PublicKey, PrivateKey): no longer used.

## 5. Deploy and check

Deploy energyapp, then start the new ShellyLogger and DayAheadPrices.

- The WebSocket server logs `Notification sender started` at startup, and `Notifications: N events, M pushes sent` when something is sent.
- Asetukset → Ilmoitukset: **Ota käyttöön** on each phone and computer that should get notifications, then **Testaa**. The app no longer asks for notification permission on every page load; browsers that were already subscribed stay subscribed and are re-registered when the user opens the app.
- Check your Shelly and price choices on the same page.
- When a Shelly starts consuming, the push arrives within seconds; when it stops, the "Kulutus loppui" push replaces the start push on the phone. Runs appear in `shelly_run`. A device that was consuming during the deploy gets a run from when it started, without a push.

## 6. Rollback

Roll back energyapp, ShellyLogger and DayAheadPrices together. The migration only adds tables, so the old versions keep working with it; the old Shelly tables are untouched until #58.
