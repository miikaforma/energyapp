import { z } from "zod";
import { TRPCError } from "@trpc/server";

import { createTRPCRouter, protectedProcedure } from "@energyapp/server/api/trpc";
import { assertSourceAccess, findAccessibleSources } from "@energyapp/server/authz";
import { sendWebPush } from "@energyapp/server/notifications/sender";
import { env } from "@energyapp/env";

// The user's notification settings (#54): push on this browser, quiet hours,
// and which events they want. Recipients are checked again at send time.

const SHELLY_DEVICE_TYPES = ["SHELLY_RUN_STARTED", "SHELLY_RUN_ENDED", "SHELLY_OFFLINE", "SHELLY_ONLINE"] as const;
const SHELLY_GROUP_TYPES = ["SHELLY_RUN_STARTED", "SHELLY_RUN_ENDED"] as const;
const zodType = z.enum([...SHELLY_DEVICE_TYPES, "SPOT_PRICES_PUBLISHED", "DATAHUB_LOGIN_REQUIRED", "DATA_SOURCE_STALE"]);
const zodTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Aika muodossa HH:MM");

const userGroups = (ctx: { db: import("@energyapp/generated/client").PrismaClient }, userId: string) =>
  ctx.db.shellyGroup.findMany({
    where: { userId },
    orderBy: { name: "asc" },
    select: { groupKey: true, name: true, devices: { select: { accessId: true } } },
  });

/** Which push service an endpoint belongs to, which tells roughly what device it is. */
export const pushServiceName = (endpoint: string) => {
  let host = "";
  try {
    host = new URL(endpoint).host;
  } catch {
    return "Tuntematon";
  }
  if (host.endsWith("notify.windows.com")) return "Windows (Edge)";
  if (host.endsWith("fcm.googleapis.com") || host.endsWith("android.googleapis.com")) return "Chrome / Android";
  if (host.endsWith("push.services.mozilla.com")) return "Firefox";
  if (host.endsWith("push.apple.com")) return "Safari / iPhone";
  return host;
};

export const notificationRouter = createTRPCRouter({
  get: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const [settings, preferences, devices, groups, subscriptions] = await Promise.all([
      ctx.db.notificationSettings.findUnique({ where: { userId } }),
      ctx.db.notificationPreference.findMany({ where: { userId, enabled: true }, select: { type: true, target: true } }),
      findAccessibleSources(ctx.db, userId, "SHELLY", "VIEW", ctx.selectedHouseholdId),
      userGroups(ctx, userId),
      ctx.db.userPushSubscription.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true, endpoint: true, createdAt: true } }),
    ]);
    const visible = new Set(devices.map((device) => device.accessId));
    const on = (type: string, target = "") => preferences.some((p) => p.type === type && p.target === target);

    return {
      vapidPublicKey: env.VAPID_PUBLIC_KEY,
      subscribedEndpoints: [...new Set(subscriptions.map((s) => s.endpoint))],
      // The user's registered browsers and phones; the page marks the current one.
      subscriptions: subscriptions.map((s) => ({ id: s.id, endpoint: s.endpoint, service: pushServiceName(s.endpoint), createdAt: s.createdAt })),
      quietHoursStart: settings?.quietHoursStart ?? null,
      quietHoursEnd: settings?.quietHoursEnd ?? null,
      spotPrices: on("SPOT_PRICES_PUBLISHED"),
      isInstanceAdmin: ctx.isInstanceAdmin,
      datahubLogin: ctx.isInstanceAdmin && on("DATAHUB_LOGIN_REQUIRED"),
      dataSources: ctx.isInstanceAdmin && on("DATA_SOURCE_STALE"),
      devices: devices.map((device) => ({
        target: `device:${device.accessId}`,
        name: device.accessName ?? device.accessId,
        enabled: SHELLY_DEVICE_TYPES.filter((type) => on(type, `device:${device.accessId}`)),
      })),
      // Groups whose devices are all visible in the selected household.
      groups: groups
        .filter((group) => group.devices.length > 0 && group.devices.every((device) => visible.has(device.accessId)))
        .map((group) => ({
          target: `group:${group.groupKey}`,
          name: group.name,
          enabled: SHELLY_GROUP_TYPES.filter((type) => on(type, `group:${group.groupKey}`)),
        })),
    };
  }),

  setPreference: protectedProcedure
    .input(z.object({ type: zodType, target: z.string().max(200), enabled: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      const userId = ctx.session.user.id;
      const { type, target } = input;
      const bad = () => new TRPCError({ code: "BAD_REQUEST", message: "Tätä ilmoitusta ei voi valita tälle kohteelle" });

      if (type === "SPOT_PRICES_PUBLISHED" || type === "DATAHUB_LOGIN_REQUIRED" || type === "DATA_SOURCE_STALE") {
        if (target !== "") throw bad();
        if (type !== "SPOT_PRICES_PUBLISHED" && !ctx.isInstanceAdmin) throw new TRPCError({ code: "FORBIDDEN" });
      } else if (target.startsWith("device:")) {
        await assertSourceAccess(ctx.db, userId, target.slice("device:".length), "VIEW");
      } else if (target.startsWith("group:")) {
        if (!(SHELLY_GROUP_TYPES as readonly string[]).includes(type)) throw bad();
        const group = await ctx.db.shellyGroup.findFirst({ where: { userId, groupKey: target.slice("group:".length) } });
        if (!group) throw new TRPCError({ code: "NOT_FOUND", message: "Ryhmää ei löytynyt" });
      } else {
        throw bad();
      }

      if (input.enabled) {
        await ctx.db.notificationPreference.upsert({
          where: { userId_type_target: { userId, type, target } },
          update: { enabled: true },
          create: { userId, type, target },
        });
      } else {
        await ctx.db.notificationPreference.deleteMany({ where: { userId, type, target } });
      }
      return { success: true };
    }),

  setQuietHours: protectedProcedure
    .input(z.object({ start: zodTime, end: zodTime }).nullable())
    .mutation(async ({ input, ctx }) => {
      const userId = ctx.session.user.id;
      if (input && input.start === input.end) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Alku- ja loppuaika eivät voi olla samat" });
      }
      const data = { quietHoursStart: input?.start ?? null, quietHoursEnd: input?.end ?? null };
      await ctx.db.notificationSettings.upsert({ where: { userId }, update: data, create: { userId, ...data } });
      return { success: true };
    }),

  subscribe: protectedProcedure
    .input(z.object({ endpoint: z.string().url().max(2000), p256dh: z.string().min(1), auth: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const userId = ctx.session.user.id;
      // One browser belongs to whoever signed in on it last.
      await ctx.db.userPushSubscription.deleteMany({ where: { endpoint: input.endpoint } });
      await ctx.db.userPushSubscription.create({ data: { ...input, userId, spotPrices: false } });
      return { success: true };
    }),

  unsubscribe: protectedProcedure
    .input(z.object({ endpoint: z.string().max(2000) }))
    .mutation(async ({ input, ctx }) => {
      await ctx.db.userPushSubscription.deleteMany({ where: { endpoint: input.endpoint, userId: ctx.session.user.id } });
      return { success: true };
    }),

  removeSubscription: protectedProcedure
    .input(z.object({ id: z.number().int() }))
    .mutation(async ({ input, ctx }) => {
      await ctx.db.userPushSubscription.deleteMany({ where: { id: input.id, userId: ctx.session.user.id } });
      return { success: true };
    }),

  sendTest: protectedProcedure
    .input(z.object({ endpoint: z.string().max(2000) }))
    .mutation(async ({ input, ctx }) => {
      const subscription = await ctx.db.userPushSubscription.findFirst({
        where: { endpoint: input.endpoint, userId: ctx.session.user.id },
        select: { endpoint: true, p256dh: true, auth: true },
      });
      if (!subscription) throw new TRPCError({ code: "NOT_FOUND", message: "Tätä selainta ei ole tilattu" });
      const result = await sendWebPush(
        subscription,
        { v: 2, type: "SPOT_PRICES_PUBLISHED", title: "Testi-ilmoitus", body: "Ilmoitukset toimivat tällä laitteella.", url: "/settings/notifications", timestamp: Date.now() },
        { ttlSeconds: 300, urgency: "high" },
      );
      if (result === "gone") await ctx.db.userPushSubscription.deleteMany({ where: { endpoint: input.endpoint } });
      if (result !== "sent") {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: result === "gone" ? "Tilaus on vanhentunut, tilaa uudelleen" : "Testi-ilmoituksen lähetys epäonnistui" });
      }
      return { success: true };
    }),
});
