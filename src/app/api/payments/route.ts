// ORZARYN — payment intents (ADR-009): observed-on-chain deposits. Nothing is
// credited on trust; syncPaymentIntents() reconciles intents against the chain.
import { z } from "zod";
import { api } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { parseToMinor } from "@/lib/money";
import { NETWORK_IDS, allNetworkAvailability } from "@/lib/chain/registry";
import { createPaymentIntent, describeNetwork } from "@/lib/payments";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  asset: z.string().min(1).max(16),
  network: z.string().refine((v) => (NETWORK_IDS as readonly string[]).includes(v), "Unknown network"),
  amount: z.string().min(1),
  memo: z.string().max(280).optional(),
});

// GET /api/payments — list intents for the active org (newest first).
// GET ?networks=1 — network/asset availability catalogue for the deposit UI.
export const GET = api(async (ctx) => {
  const p = await requireOrgUser();
  const url = new URL(ctx.req.url);
  if (url.searchParams.get("networks") === "1") {
    return ok({
      networks: NETWORK_IDS.map((id) => describeNetwork(id)),
      availability: allNetworkAvailability(),
    });
  }
  const status = url.searchParams.get("status");
  const intents = await db.paymentIntent.findMany({
    where: { orgId: p.orgId, ...(status ? { status } : {}) },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return ok({ intents });
});

// POST /api/payments — create a deposit intent. The client then sends funds
// to destinationAddress; the worker credits only after on-chain observation.
export const POST = api(async (ctx) => {
  const p = await requireOrgUser();
  if (p.role !== "OWNER" && p.role !== "TREASURER" && p.role !== "ADMIN") {
    throw new AppError("FORBIDDEN", "Only OWNER/TREASURER/ADMIN can create deposit intents");
  }
  const body = await ctx.body<unknown>();
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid payment intent payload", parsed.error.flatten().fieldErrors);
  const amountMinor = parseToMinor(parsed.data.amount, parsed.data.asset.toUpperCase());
  if (amountMinor <= 0n) throw new AppError("VALIDATION_ERROR", "Amount must be positive");
  const intent = await createPaymentIntent({
    orgId: p.orgId,
    asset: parsed.data.asset.toUpperCase(),
    network: parsed.data.network,
    amountMinor,
    createdBy: p.userId,
    memo: parsed.data.memo,
  });
  return ok({ intent }, { status: 201 });
});
