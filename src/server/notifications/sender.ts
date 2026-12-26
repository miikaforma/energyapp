import { createHash } from "crypto";
import { info, warn } from "console";
import { Client } from "pg";
import webpush, { WebPushError } from "web-push";

import type { PrismaClient } from "@energyapp/generated/client";
import { env } from "@energyapp/env";
import { buildMessage, DELIVERY, inQuietHours, type EventFacts, type PushMessage } from "@energyapp/server/notifications/texts";
import { getUserStatus } from "@energyapp/server/userStatus";

// The one notification sender (#54): runs in the WebSocket server process,
// woken by the "notification_event" channel and every 30 s as a backup.

export type PushTarget = { endpoint: string; p256dh: string; auth: string };
export type SendResult = "sent" | "gone" | "retry";
export type SendPush = (
  target: PushTarget,
  message: PushMessage,
  options: { ttlSeconds: number; urgency: "high" | "normal" },
) => Promise<SendResult>;

/** Push services allow a topic of at most 32 URL-safe characters. */
const topicOf = (tag: string) => createHash("sha256").update(tag).digest("base64url").slice(0, 32);

/** Sends one web push with the app's VAPID keys. */
export const sendWebPush: SendPush = async (target, message, { ttlSeconds, urgency }) => {
  try {
    await webpush.sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      JSON.stringify(message),
      {
        vapidDetails: { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY },
        TTL: ttlSeconds,
        urgency,
        // A newer push with the same topic replaces one still waiting on the push service.
        ...(message.tag ? { topic: topicOf(message.tag) } : {}),
      },
    );
    return "sent";
  } catch (error) {
    if (error instanceof WebPushError && (error.statusCode === 404 || error.statusCode === 410)) return "gone";
    warn(`Web push to ${new URL(target.endpoint).host} failed: ${String(error)}`);
    return "retry";
  }
};

const targetOf = (event: { deviceId: string | null; groupKey: string | null }) =>
  event.groupKey ? `group:${event.groupKey}` : event.deviceId ? `device:${event.deviceId}` : "";

/**
 * The users who get an event: their preference is on, and for a device they
 * can see it (user_effective_access); for a group it is theirs and they can
 * see every device in it.
 */
export const findRecipients = async (
  db: PrismaClient,
  event: { type: EventFacts["type"]; deviceId: string | null; groupKey: string | null; userId?: string | null },
) => {
  // An event for one user (Ruuvi alerts): only them, while they can still see the device.
  if (event.userId) {
    if (!event.deviceId) return [event.userId];
    const visible = await db.user_effective_access.count({ where: { userId: event.userId, accessId: event.deviceId } });
    return visible > 0 ? [event.userId] : [];
  }
  const preferences = await db.notificationPreference.findMany({
    where: { type: event.type, target: targetOf(event), enabled: true },
    select: { userId: true },
  });
  let userIds = [...new Set(preferences.map((preference) => preference.userId))];
  if (userIds.length === 0) return [];

  if (event.groupKey) {
    const groups = await db.shellyGroup.findMany({
      where: { groupKey: event.groupKey, userId: { in: userIds } },
      select: { userId: true, devices: { select: { accessId: true } } },
    });
    const allowed = new Set<string>();
    for (const group of groups) {
      const deviceIds = group.devices.map((device) => device.accessId);
      if (deviceIds.length === 0) continue;
      const visible = await db.user_effective_access.count({ where: { userId: group.userId, accessId: { in: deviceIds } } });
      if (visible === deviceIds.length) allowed.add(group.userId);
    }
    userIds = userIds.filter((userId) => allowed.has(userId));
  } else if (event.deviceId) {
    const visible = await db.user_effective_access.findMany({
      where: { accessId: event.deviceId, userId: { in: userIds } },
      select: { userId: true },
    });
    const allowed = new Set(visible.map((row) => row.userId));
    userIds = userIds.filter((userId) => allowed.has(userId));
  } else if (event.type === "DATAHUB_LOGIN_REQUIRED" || event.type === "DATA_SOURCE_STALE") {
    // Only to those who are still instance admins (a Keycloak role, cached).
    const admins = await Promise.all(userIds.map(async (userId) => ((await getUserStatus(db, userId)).isInstanceAdmin ? userId : null)));
    userIds = admins.filter((userId): userId is string => userId !== null);
  }
  return userIds;
};

const targetName = async (db: PrismaClient, event: { type: string; deviceId: string | null; groupKey: string | null; datahubAccountId: number | null; data: Record<string, unknown> }) => {
  if (event.groupKey) {
    const group = await db.shellyGroup.findFirst({ where: { groupKey: event.groupKey }, select: { name: true } });
    return group?.name ?? event.groupKey;
  }
  if (event.deviceId) {
    const device = await db.serviceAccess.findFirst({ where: { accessId: event.deviceId }, select: { accessName: true } });
    return device?.accessName ?? event.deviceId;
  }
  if (event.datahubAccountId !== null) {
    const account = await db.datahubAccount.findUnique({ where: { id: event.datahubAccountId }, select: { name: true } });
    if (account) return account.name;
  }
  return typeof event.data.accountName === "string" ? event.data.accountName : "";
};

/** Sends every pending event once to each subscribed endpoint of its recipients. */
export const processPendingEvents = async (db: PrismaClient, { send = sendWebPush, now = () => new Date() }: { send?: SendPush; now?: () => Date } = {}) => {
  const events = await db.notificationEvent.findMany({ where: { processedAt: null }, orderBy: { id: "asc" }, take: 100 });
  let sent = 0;

  for (const event of events) {
    const delivery = DELIVERY[event.type];
    const data = (event.data && typeof event.data === "object" && !Array.isArray(event.data) ? event.data : {}) as Record<string, unknown>;
    let retry = false;

    // Too old to be useful (the logger was behind, or sending kept failing).
    if (now().getTime() - event.occurredAt.getTime() <= delivery.ttlSeconds * 1000) {
      const userIds = await findRecipients(db, event);
      const [subscriptions, settings, delivered] = await Promise.all([
        db.userPushSubscription.findMany({ where: { userId: { in: userIds } }, select: { userId: true, endpoint: true, p256dh: true, auth: true } }),
        db.notificationSettings.findMany({ where: { userId: { in: userIds } } }),
        db.notificationDelivery.findMany({ where: { eventId: event.id }, select: { endpoint: true } }),
      ]);
      // A rule may ask to alert during quiet hours too (Ruuvi alerts).
      const quiet = new Set(
        data.ignoreQuietHours === true
          ? []
          : settings.filter((row) => inQuietHours(row.quietHoursStart, row.quietHoursEnd, now())).map((row) => row.userId),
      );
      const done = new Set(delivered.map((row) => row.endpoint));
      const message = buildMessage({ ...event, data }, await targetName(db, { ...event, data }));

      for (const subscription of subscriptions) {
        // One endpoint can be registered more than once (several rows).
        if (done.has(subscription.endpoint) || quiet.has(subscription.userId)) continue;
        done.add(subscription.endpoint);
        const result = await send(subscription, message, delivery);
        if (result === "sent") {
          sent++;
          await db.notificationDelivery.create({ data: { eventId: event.id, userId: subscription.userId, endpoint: subscription.endpoint } });
        } else if (result === "gone") {
          await db.userPushSubscription.deleteMany({ where: { endpoint: subscription.endpoint } });
        } else {
          retry = true;
        }
      }
    }

    // Failed sends are tried again on the next pass, until the TTL runs out.
    if (!retry) await db.notificationEvent.update({ where: { id: event.id }, data: { processedAt: now() } });
  }
  return { events: events.length, sent };
};

/** Starts the sender: listens for new events and polls every 30 s as a backup. */
export const startNotificationSender = (db: PrismaClient) => {
  let running = false;
  let again = false;
  const run = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        const { events, sent } = await processPendingEvents(db);
        if (events > 0) info(`Notifications: ${events} events, ${sent} pushes sent`);
      } while (again);
    } catch (error) {
      warn(`Notification sending failed: ${String(error)}`);
    } finally {
      running = false;
    }
  };

  const listen = async () => {
    const client = new Client({ connectionString: env.DATABASE_URL });
    let retrying = false;
    const retry = (message: string) => {
      if (retrying) return; // a failed connect can both reject and emit "error"
      retrying = true;
      warn(`${message}; retrying in 10 s`);
      client.removeAllListeners();
      void client.end().catch(() => undefined);
      setTimeout(() => void listen(), 10_000);
    };
    client.on("notification", () => void run());
    client.on("error", (error) => retry(`Notification listener lost its connection: ${String(error)}`));
    try {
      await client.connect();
      await client.query("LISTEN notification_event");
      void run();
    } catch (error) {
      retry(`Notification listener could not connect: ${String(error)}`);
    }
  };

  void listen();
  setInterval(() => void run(), 30_000);
  info("Notification sender started (LISTEN notification_event, polling every 30 s)");
};
