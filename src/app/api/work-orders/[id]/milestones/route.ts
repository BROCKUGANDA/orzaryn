// ORZARYN — Milestones API (P0 E2E)
// CRUD + accept/release per-milestone with Settlement Safety checks + evidence link.
import { z } from "zod";
import { api, idempotentGuard, idempotentStore } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { parseToMinor } from "@/lib/money";
import { post, ledgerIdempotencyKey } from "@/lib/ledger";
import { assertSettlementSafety } from "@/lib/settlement-safety";
import { audit } from "@/lib/audit";
import { receiptPublicId } from "@/lib/ids";
import { getChainProvider } from "@/lib/chain";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

async function resolveWo(p: { orgId: string }, publicId: string) {
  const wo = await db.workOrder.findFirst({ where: { publicId, orgId: p.orgId } });
  if (!wo) throw new AppError("NOT_FOUND", "Work order not found");
  return wo;
}

function publicIdFrom(ctx: { req: { nextUrl?: URL | null } }) {
  const parts = ctx.req.nextUrl?.pathname.split("/") ?? [];
  // /api/work-orders/:id/milestones
  return parts[3] ?? "";
}

export const GET = api(async (ctx) => {
  const p = await requireOrgUser();
  const wo = await resolveWo(p, publicIdFrom(ctx));
  const milestones = await db.milestone.findMany({ where: { workOrderId: wo.id }, orderBy: { sequence: "asc" } });
  return ok({ workOrder: { publicId: wo.publicId, amount: wo.amount, state: wo.state, fundingStatus: wo.fundingStatus }, milestones });
});

const createSchema = z.object({
  title: z.string().min(2).max(120),
  description: z.string().max(2000).optional(),
  amount: z.string().regex(/^\d+(\.\d{1,6})?$/),
  sequence: z.number().int().min(1).default(1),
});

export const POST = api(async (ctx) => {
  const p = await requireOrgUser();
  if (p.role === "VIEWER") throw new AppError("FORBIDDEN", "Viewers cannot manage milestones");
  const wo = await resolveWo(p, publicIdFrom(ctx));
  const b = await ctx.body<unknown>();
  const parsed = createSchema.safeParse(b);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid milestone payload", parsed.error.flatten().fieldErrors);
  const guard = await idempotentGuard(ctx, "work-orders.milestones.create", parsed.data);
  if (guard.replay && guard.previous) {
    return new Response(guard.previous.body, { status: guard.previous.status, headers: { "content-type": "application/json" } });
  }

  const amount = parseToMinor(parsed.data.amount, wo.asset);
  if (amount <= 0n) throw new AppError("VALIDATION_ERROR", "Milestone amount must be positive");
  if (amount > wo.amount) throw new AppError("VALIDATION_ERROR", "Milestone amount exceeds work-order amount");
  // Phase 3 invariant: the SUM of milestone amounts may never exceed the
  // work-order amount (partial releases must stay within escrow).
  const existingSum = await db.milestone.aggregate({
    _sum: { amount: true },
    where: { workOrderId: wo.id },
  });
  const sumSoFar = (existingSum._sum.amount ?? 0n) as bigint;
  if (sumSoFar + amount > wo.amount) {
    throw new AppError("VALIDATION_ERROR", `Milestone sum would exceed work-order amount (${sumSoFar} + ${amount} > ${wo.amount})`);
  }

  const milestone = await db.milestone.create({
    data: {
      workOrderId: wo.id,
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      amount,
      sequence: parsed.data.sequence,
      status: "PENDING",
    },
  });
  await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "milestone.created", resourceType: "milestone", resourceId: milestone.id, requestId: ctx.requestId });
  await idempotentStore(ctx, 200, milestone);
  return ok(milestone);
});

export const PUT = api(async (ctx) => {
  const p = await requireOrgUser();
  if (p.role === "VIEWER") throw new AppError("FORBIDDEN", "Viewers cannot manage milestones");
  const wo = await resolveWo(p, publicIdFrom(ctx));
  const b = await ctx.body<{ milestoneId: string; action: string; evidenceLink?: string; note?: string }>();
  if (!b?.milestoneId || !b?.action) throw new AppError("VALIDATION_ERROR", "milestoneId and action required");

  const m = await db.milestone.findFirst({ where: { id: b.milestoneId, workOrderId: wo.id } });
  if (!m) throw new AppError("NOT_FOUND", "Milestone not found");

  if (b.action === "submit_evidence") {
    if (!b.evidenceLink) throw new AppError("VALIDATION_ERROR", "evidenceLink required");
    const updated = await db.milestone.update({ where: { id: m.id }, data: { status: "SUBMITTED", evidenceLink: b.evidenceLink } });
    return ok(updated);
  }

  if (b.action === "accept") {
    if (m.status !== "SUBMITTED") throw new AppError("CONFLICT", `Milestone is ${m.status}; accept requires SUBMITTED`);
    const updated = await db.milestone.update({ where: { id: m.id }, data: { status: "ACCEPTED" } });
    await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "milestone.accepted", resourceType: "milestone", resourceId: m.id, requestId: ctx.requestId });
    return ok(updated);
  }

  if (b.action === "release") {
    if (m.status !== "ACCEPTED") throw new AppError("CONFLICT", `Milestone is ${m.status}; release requires ACCEPTED`);
    // Idempotency: already released → return existing state without double-settling
    if (m.releasedAt) return ok(m);

    // Safety gate (partial-release scope)
    await assertSettlementSafety({ workOrderId: wo.id, action: "milestone_release", amountMinor: m.amount });

    const chain = getChainProvider(wo.network);
    const feeBps = env.PLATFORM_FEE_BPS;
    const fee = (m.amount * BigInt(feeBps)) / 10000n;
    const net = m.amount - fee;
    const submit = await chain.submitTransaction(Buffer.from(`milestone-release:${wo.id}:${m.id}:${net}`).toString("base64"));

    const updated = await db.milestone.update({ where: { id: m.id }, data: { status: "RELEASED", releasedAt: new Date() } });

    // Ledger: partial release legs (idempotent per milestone)
    await post({
      orgId: wo.orgId, workOrderId: wo.id, entryType: "RELEASED", direction: "CREDIT",
      account: `provider:${wo.providerId}:payable`, amount: net, sourceType: "WORK_ORDER", sourceId: m.id,
      memo: `Milestone ${m.sequence} release (${submit.mode === "demo" ? "DEMO" : "live"})`, idempotencyKey: ledgerIdempotencyKey(["RELEASED", m.id]),
    });
    if (fee > 0n) {
      await post({
        orgId: wo.orgId, workOrderId: wo.id, entryType: "FEE", direction: "CREDIT",
        account: "platform:fee", amount: fee, sourceType: "WORK_ORDER", sourceId: m.id,
        memo: `Milestone ${m.sequence} fee ${feeBps} bps`, idempotencyKey: ledgerIdempotencyKey(["FEE", m.id]),
      });
    }
    await post({
      orgId: wo.orgId, workOrderId: wo.id, entryType: "ESCROWED", direction: "DEBIT",
      account: `escrow:${wo.id}`, amount: m.amount, sourceType: "WORK_ORDER", sourceId: m.id,
      memo: `Milestone ${m.sequence} debited from escrow`, idempotencyKey: ledgerIdempotencyKey(["MILESTONE_DEBIT", m.id]),
    });

    // If all milestones are released, close the work order as settled.
    const remaining = await db.milestone.count({ where: { workOrderId: wo.id, status: { not: "RELEASED" } } });
    let receipt: Awaited<ReturnType<typeof db.settlementReceipt.create>> | null = null;
    if (remaining === 0) {
      receipt = await db.settlementReceipt.create({
        data: {
          publicId: receiptPublicId(), workOrderId: wo.id, grossAmount: wo.amount, feeAmount: (wo.amount * BigInt(feeBps)) / 10000n, netAmount: wo.amount - (wo.amount * BigInt(feeBps)) / 10000n,
          asset: wo.asset, network: wo.network, kind: "RELEASE", chainRef: submit.reference,
        },
      });
      await db.workOrder.update({ where: { id: wo.id }, data: { state: "COMPLETED", fundingStatus: "RELEASED", settlementState: "SETTLED", evidenceState: "ACCEPTED" } });
    }

    await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "milestone.released", resourceType: "milestone", resourceId: m.id, metadata: { net: net.toString(), fee: fee.toString(), chainRef: submit.reference }, requestId: ctx.requestId });
    return ok({ milestone: updated, receipt, chainRef: submit.reference, simulated: submit.simulated });
  }

  throw new AppError("VALIDATION_ERROR", `Unknown milestone action ${b.action}`);
});

export const DELETE = api(async (ctx) => {
  const p = await requireOrgUser();
  if (p.role === "VIEWER") throw new AppError("FORBIDDEN", "Viewers cannot manage milestones");
  const wo = await resolveWo(p, publicIdFrom(ctx));
  const milestoneId = ctx.req.nextUrl?.searchParams.get("milestoneId");
  if (!milestoneId) throw new AppError("VALIDATION_ERROR", "milestoneId query param required");
  const m = await db.milestone.findFirst({ where: { id: milestoneId, workOrderId: wo.id } });
  if (!m) throw new AppError("NOT_FOUND", "Milestone not found");
  if (m.status === "RELEASED") throw new AppError("CONFLICT", "Released milestones cannot be deleted");
  await db.milestone.delete({ where: { id: m.id } });
  await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "milestone.deleted", resourceType: "milestone", resourceId: m.id, requestId: ctx.requestId });
  return ok({ deleted: m.id });
});
