import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const env = createEnv({
  /**
   * Specify your server-side environment variables schema here. This way you can ensure the app
   * isn't built with invalid env vars.
   */
  server: {
    DATABASE_URL: z
      .string()
      .url()
      .refine(
        (str) => !str.includes("YOUR_MYSQL_URL_HERE"),
        "You forgot to change the default URL"
      ),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    NEXTAUTH_SECRET:
      process.env.NODE_ENV === "production"
        ? z.string()
        : z.string().optional(),
    NEXTAUTH_URL: z.preprocess(
      // This makes Vercel deployments not fail if you don't set NEXTAUTH_URL
      // Since NextAuth.js automatically uses the VERCEL_URL if present.
      (str) => process.env.VERCEL_URL ?? str,
      // VERCEL_URL doesn't include `https` so it cant be validated as a URL
      process.env.VERCEL ? z.string() : z.string().url()
    ),
    KEYCLOAK_CLIENT_ID: z.string(),
    KEYCLOAK_CLIENT_SECRET: z.string(),
    KEYCLOAK_ISSUER: z.string().url(),
    // Realm role that makes a user instance admin (ADR-0001).
    KEYCLOAK_ADMIN_ROLE: z.string().default("energyapp-admin"),
    // Who may create households: only the instance admin, or any user.
    HOUSEHOLD_CREATION: z.enum(["ADMIN_ONLY", "ANY_USER"]).default("ADMIN_ONLY"),
    // 32 random bytes, base64. Encrypts stored cloud passwords and tokens.
    CREDENTIALS_KEY: z.string().optional(),
    // Background fetch of MELCloud hourly data (#48).
    MELCLOUD_SYNC: z.enum(["on", "off"]).default("on"),
    // Automatic Datahub fetch per household schedule (#51); off unless switched on.
    DATAHUB_SYNC: z.enum(["on", "off"]).default("off"),
    // Log every Prisma query in development (noisy).
    PRISMA_LOG_QUERIES: z.enum(["on", "off"]).default("off"),

    ENTSOE_ENDPOINT: z.string().url(),

    VAPID_PUBLIC_KEY: z.string(),
    VAPID_PRIVATE_KEY: z.string(),
    // Contact for push services (a mailto: or https: URL).
    VAPID_SUBJECT: z.string().default("mailto:admin@localhost"),
    // The notification sender in the WebSocket process (#54).
    NOTIFICATIONS: z.enum(["on", "off"]).default("on"),
    // The Ruuvi alert check (#63) in the WS process.
    RUUVI_ALERTS: z.enum(["on", "off"]).default("on"),
    DATA_SOURCE_CHECK: z.enum(["on", "off"]).default("on"),

    CLOUDINARY_CLOUD_NAME: z.string(),
    CLOUDINARY_UPLOAD_PRESET: z.string(),
    CLOUDINARY_API_KEY: z.string(),
    CLOUDINARY_API_SECRET: z.string(),
  },

  /**
   * Specify your client-side environment variables schema here. This way you can ensure the app
   * isn't built with invalid env vars. To expose them to the client, prefix them with
   * `NEXT_PUBLIC_`.
   */
  client: {
    // NEXT_PUBLIC_CLIENTVAR: z.string(),
  },

  /**
   * You can't destruct `process.env` as a regular object in the Next.js edge runtimes (e.g.
   * middlewares) or client-side so we need to destruct manually.
   */
  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: process.env.NODE_ENV,
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
    NEXTAUTH_URL: process.env.NEXTAUTH_URL,
    KEYCLOAK_CLIENT_ID: process.env.KEYCLOAK_CLIENT_ID,
    KEYCLOAK_CLIENT_SECRET: process.env.KEYCLOAK_CLIENT_SECRET,
    KEYCLOAK_ISSUER: process.env.KEYCLOAK_ISSUER,
    KEYCLOAK_ADMIN_ROLE: process.env.KEYCLOAK_ADMIN_ROLE,
    HOUSEHOLD_CREATION: process.env.HOUSEHOLD_CREATION,
    CREDENTIALS_KEY: process.env.CREDENTIALS_KEY,
    MELCLOUD_SYNC: process.env.MELCLOUD_SYNC,
    DATAHUB_SYNC: process.env.DATAHUB_SYNC,
    PRISMA_LOG_QUERIES: process.env.PRISMA_LOG_QUERIES,
    ENTSOE_ENDPOINT: process.env.ENTSOE_ENDPOINT,
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
    VAPID_SUBJECT: process.env.VAPID_SUBJECT,
    NOTIFICATIONS: process.env.NOTIFICATIONS,
    RUUVI_ALERTS: process.env.RUUVI_ALERTS,
    DATA_SOURCE_CHECK: process.env.DATA_SOURCE_CHECK,
    CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_UPLOAD_PRESET: process.env.CLOUDINARY_UPLOAD_PRESET,
    CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
  },
  /**
   * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially
   * useful for Docker builds.
   */
  skipValidation: !!process.env.SKIP_ENV_VALIDATION,
  /**
   * Makes it so that empty strings are treated as undefined. `SOME_VAR: z.string()` and
   * `SOME_VAR=''` will throw an error.
   */
  emptyStringAsUndefined: true,
});
