// ORZARYN — Policy simulator API (P0 E2E)
// Auth required, org-scoped. Simulates a quote WITHOUT reserving budget.
import { z } from "zod";
import { api } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { parseToMinor } from "@/lib/money";
import { simulatePolicy } from "@/lib/policy-simulator";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  agentId: z.string().min(1),
  mandateId: z.string().min(1),
  providerId: z.string().min(1),
  serviceId: z.string().min(1),
  amount: z.string().regex(/^\d+(\.\d{1,6})?$/),
});

export const POST = api(async (ctx) => {
  const p = await requireOrgUser();
  const b = await ctx.body<unknown>();
  const parsed = bodySchema.safeParse(b);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid simulator payload", parsed.error.flatten().fieldErrors);

  // Org scoping: mandate + agent must belong to caller's org; provider/service must be APPROVED/LISTED for quote validity.
  const mandate = await db.mandate.findFirst({ where: { id: parsed.data.mandateId, orgId: p.orgId }, include: { agent: true } });
  if (!mandate) throw new AppError("NOT_FOUND", "Mandate not found in this organisation");
  if (mandate.agentId !== parsed.data.agentId) throw new AppError("FORBIDDEN", "Mandate belongs to a different agent");

  const amountMinor = parseToMinor(parsed.data.amount);
  if (amountMinor <= 0n) throw new AppError("VALIDATION_ERROR", "Amount must be positive");

  const sim = await simulatePolicy({
    agentId: parsed.data.agentId,
    mandateId: parsed.data.mandateId,
    providerId: parsed.data.providerId,
    serviceId: parsed.data.serviceId,
    amountMinor,
  });
  return ok(sim);
});
