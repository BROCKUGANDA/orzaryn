import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

// Phase 2: SQL query logging only in development (prod log volume + param
// leakage risk, SF perimeter item).
const logLevels = process.env.NODE_ENV === "development" ? (["query"] as const) : undefined;

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(logLevels ? { log: [...logLevels] } : {}),
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db