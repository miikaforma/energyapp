import { PrismaClient } from "@energyapp/generated/client";

import { PrismaPg } from "@prisma/adapter-pg";

import { env } from "@energyapp/env";

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient }

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
});

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter,
    // Every query is logged only with PRISMA_LOG_QUERIES=on: it drowns out everything else.
    log:
      env.NODE_ENV !== "development" ? ["error"]
        : env.PRISMA_LOG_QUERIES === "on" ? ["query", "error", "warn"]
          : ["error", "warn"],
  });

if (env.NODE_ENV !== "production") globalForPrisma.prisma = db;
