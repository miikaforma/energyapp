# Rollout: hiding devices and groups on the Shelly timing page

Each user can hide Shelly devices and groups on Spot-ajastus (Muokkaa → eye icons). The
list is saved per user in the new table `shellyScheduleHidden`, so it follows the user
between browsers.

## 1. Migration

With `.env` pointing at production:

```powershell
npx prisma migrate deploy
```

This applies `20261229000000_shelly_schedule_hidden` (a new table only; nothing existing
changes).

## 2. energyapp

Deploy the new image. On Kulutus → Shelly → Spot-ajastus:

- "Muokkaa" turns on eye icons; clicking a chip hides or shows it; "Valmis" ends editing.
- Hidden items disappear, except ones that are selected. "N piilotettua – näytä" shows them
  for a one-off timing without unhiding.
- The hiding is the same on the phone and the PC for the same user.

## Rollback

Deploy the previous image. The table can stay; to remove it:

```sql
DROP TABLE "shellyScheduleHidden";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261229000000_shelly_schedule_hidden';
```
