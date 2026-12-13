import { z } from "zod";
import { TRPCError } from "@trpc/server";

import { createTRPCRouter, protectedProcedure } from "@energyapp/server/api/trpc";
import { assertManager } from "@energyapp/server/api/routers/household";
import { type IContext } from "@energyapp/shared/interfaces";
import { CredentialsKeyMissingError } from "@energyapp/server/credentials";
import { melCloud, MelCloudLoginError, type MelCloudDevice } from "@energyapp/server/integration/melcloudClient";
import { getCredentialToken, saveCredentialPassword } from "@energyapp/server/melcloudCredentials";

// Stored cloud logins (MELCloud) and adding their devices (ADR-0001, #43).
// Only a household's OWNER/ADMIN sees or changes them; passwords never leave
// the server.

const zodEmail = z.string().trim().toLowerCase().email();
const zodPassword = z.string().min(1).max(200);

/** Turns login/key problems into messages the form can show. */
const asUserError = (error: unknown): never => {
  if (error instanceof CredentialsKeyMissingError) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Palvelimelta puuttuu salausavain (CREDENTIALS_KEY), joten tunnuksia ei voi tallentaa.",
    });
  }
  if (error instanceof MelCloudLoginError) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Kirjautuminen MELCloudiin epäonnistui: ${error.message}` });
  }
  if (error instanceof TRPCError) throw error;
  throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "MELCloudiin ei saatu yhteyttä. Yritä myöhemmin uudelleen.", cause: error });
};

const getCredential = async (ctx: IContext, id: number) => {
  const credential = await ctx.db.serviceCredential.findUnique({ where: { id } });
  if (!credential) throw new TRPCError({ code: "NOT_FOUND", message: "Tunnuksia ei löytynyt" });
  await assertManager(ctx, credential.householdId);
  return credential;
};

/** The account's devices, with whether each can still be added to the household. */
const withStatus = async (ctx: IContext, householdId: number, devices: MelCloudDevice[]) => {
  const existing = await ctx.db.serviceAccess.findMany({
    where: { accessId: { in: devices.map((d) => d.deviceId) } },
    select: { accessId: true, householdId: true, availableTo: true },
  });
  const byId = new Map(existing.map((e) => [e.accessId, e]));
  return devices.map((device) => {
    const found = byId.get(device.deviceId);
    const status = !found ? "available"
      : found.householdId !== householdId ? "otherHousehold"
        : found.availableTo ? "inactive" : "added";
    return { ...device, status } as const;
  });
};

const listAccountDevices = async (ctx: IContext, credentialId: number) => {
  try {
    return await melCloud().listDevices(await getCredentialToken(ctx.db, credentialId));
  } catch (error) {
    return asUserError(error);
  }
};

export const credentialRouter = createTRPCRouter({
  /** The household's stored MELCloud logins and their devices. */
  list: protectedProcedure
    .input(z.object({ householdId: z.number() }))
    .query(async ({ input, ctx }) => {
      await assertManager(ctx, input.householdId);
      const credentials = await ctx.db.serviceCredential.findMany({
        where: { householdId: input.householdId },
        orderBy: { email: "asc" },
        select: {
          id: true,
          type: true,
          email: true,
          password: true,
          loginError: true,
          loginErrorAt: true,
          serviceAccesses: {
            select: { accessId: true, accessName: true, availableTo: true },
            orderBy: { accessName: "asc" },
          },
        },
      });
      return credentials.map(({ password, serviceAccesses, ...credential }) => ({
        ...credential,
        hasPassword: !!password,
        devices: serviceAccesses.map(({ availableTo, ...device }) => ({ ...device, active: !availableTo })),
      }));
    }),

  /** Checks the login, stores it (encrypted) and lists the account's devices. */
  connectMelcloud: protectedProcedure
    .input(z.object({ householdId: z.number(), email: zodEmail, password: zodPassword }))
    .mutation(async ({ input, ctx }) => {
      await assertManager(ctx, input.householdId);
      let credential;
      try {
        credential = await saveCredentialPassword(ctx.db, { householdId: input.householdId, email: input.email }, input.password);
      } catch (error) {
        return asUserError(error);
      }
      const devices = await listAccountDevices(ctx, credential.id);
      return { credentialId: credential.id, devices: await withStatus(ctx, input.householdId, devices) };
    }),

  /** The devices of a stored account, for adding more of them later. */
  accountDevices: protectedProcedure
    .input(z.object({ credentialId: z.number() }))
    .query(async ({ input, ctx }) => {
      const credential = await getCredential(ctx, input.credentialId);
      return withStatus(ctx, credential.householdId, await listAccountDevices(ctx, credential.id));
    }),

  /** Adds (or reactivates) devices of the account as data sources of the household. */
  addMelcloudDevices: protectedProcedure
    .input(z.object({ credentialId: z.number(), deviceIds: z.array(z.string()).min(1) }))
    .mutation(async ({ input, ctx }) => {
      const credential = await getCredential(ctx, input.credentialId);
      // Names come from MELCloud, and only the account's own devices can be added.
      const devices = new Map((await listAccountDevices(ctx, credential.id)).map((d) => [d.deviceId, d]));
      for (const deviceId of input.deviceIds) {
        const device = devices.get(deviceId);
        if (!device) throw new TRPCError({ code: "BAD_REQUEST", message: `Laite ${deviceId} ei kuulu tähän MELCloud-tiliin` });
        const existing = await ctx.db.serviceAccess.findUnique({ where: { accessId: deviceId } });
        if (existing && (existing.householdId !== credential.householdId || existing.type !== "MELCLOUD")) {
          throw new TRPCError({ code: "CONFLICT", message: `${device.name} kuuluu jo toiseen kotitalouteen` });
        }
        if (existing) {
          await ctx.db.serviceAccess.update({
            where: { accessId: deviceId },
            data: { credentialId: credential.id, email: credential.email, availableTo: null },
          });
        } else {
          await ctx.db.serviceAccess.create({
            data: {
              accessId: deviceId,
              accessName: device.name,
              type: "MELCLOUD",
              householdId: credential.householdId,
              credentialId: credential.id,
              email: credential.email,
            },
          });
        }
      }
      return { success: true };
    }),

  /** Replaces the password after checking it with MELCloud; clears a stored login failure. */
  updatePassword: protectedProcedure
    .input(z.object({ credentialId: z.number(), password: zodPassword }))
    .mutation(async ({ input, ctx }) => {
      const credential = await getCredential(ctx, input.credentialId);
      try {
        await saveCredentialPassword(ctx.db, credential, input.password);
      } catch (error) {
        return asUserError(error);
      }
      return { success: true };
    }),

  /** Removes a stored login that no active data source uses. */
  remove: protectedProcedure
    .input(z.object({ credentialId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      await getCredential(ctx, input.credentialId);
      const active = await ctx.db.serviceAccess.count({ where: { credentialId: input.credentialId, availableTo: null } });
      if (active > 0) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Poista ensin tilin laitteet käytöstä" });
      }
      await ctx.db.serviceCredential.delete({ where: { id: input.credentialId } });
      return { success: true };
    }),
});
