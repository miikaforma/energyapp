# Production rollout: notifications

Steps to take the notification redesign (#44) to production. energyapp's WebSocket process becomes the only sender of web pushes; ShellyLogger and DayAheadPrices only write events to `notificationEvent`. Add steps here as #55–#58 need them.

**#54, #55 and #57 go out in the same release.** If the new energyapp runs while the old ShellyLogger or DayAheadPrices still send their own pushes, users get the Shelly and price notifications twice; if the new ones run without the new energyapp, nobody gets them.

## 1. Before you start

- Back up the production database.
- Check that the energyapp commit you deploy includes `prisma/migrations/20261218000000_notifications`.
- Have the new ShellyLogger (#55) and DayAheadPrices (#57) images ready.

## 2. Stop the old senders

Stop the ShellyLogger and DayAheadPrices services, so that nothing sends while the database changes.

## 3. Apply the migration

```
npx prisma migrate status
npx prisma migrate deploy
```

`migrate status` should list `20261218000000_notifications` as pending. It adds `notificationEvent` (with a trigger that wakes the sender), `notificationPreference`, `notificationSettings` and `notificationDelivery`, and moves the existing choices:

- every **enabled** Shelly preference becomes a per-user choice: power started/stopped → "Kulutus alkoi/loppui", offline/online as before, for the same device or group;
- quiet hours: the first enabled ones of each user apply to all of their notifications;
- users with any push subscription that had spot prices on get "Huomisen hinnat julkaistu".

Power thresholds, offline delays and cooldowns are not moved: thresholds and offline delays become device settings in #55, cooldowns are gone.

You check the moved choices on Asetukset → Ilmoitukset in step 5.

## 4. Environment

energyapp:

- `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` stay as they are. Browsers subscribed with these keys keep working.
- New `VAPID_SUBJECT`: a contact for the push services, `mailto:you@example.com` or the app's `https://` address. Without it the default `mailto:admin@localhost` is used, which Apple's push service may refuse.
- `NOTIFICATIONS` is on by default; `NOTIFICATIONS=off` stops the sender (e.g. in a second environment that shares the database).

ShellyLogger and DayAheadPrices no longer need their VAPID settings (see #55, #57).

## 5. Deploy and check

Deploy energyapp, then start the new ShellyLogger and DayAheadPrices.

- The WebSocket server logs `Notification sender started` at startup, and `Notifications: N events, M pushes sent` when something is sent.
- Asetukset → Ilmoitukset: **Ota käyttöön** on each phone and computer that should get notifications, then **Testaa**. The app no longer asks for notification permission on every page load; browsers that were already subscribed stay subscribed and are re-registered when the user opens the app.
- Check your Shelly and price choices on the same page.

## 6. Rollback

Roll back energyapp, ShellyLogger and DayAheadPrices together. The migration only adds tables, so the old versions keep working with it; the old Shelly tables are untouched until #58.
