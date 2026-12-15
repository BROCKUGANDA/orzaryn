// ORZARYN — mandate detail, revoke & versioned amend (Phase 3).
// Amendments create a NEW mandate version (supersedesId chain) with an
// optimistic version check — historical decisions/orders keep their snapshot.
import { z } from "zod";
import { api } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canonicalJson, sha256 } from "@/lib/crypto";
import { parseToMinor } from "@/lib/money";

export const dynamic = "force-dynamic";

export const GET = api(async (ctx) => {
  const p = await requireOrgUser();
  const id = ctx.req.nextUrl?.pathname?.split("/")[3] ?? "";
  const mandate = await db.mandate.findFirst({
    where: { id, orgId: p.orgId },
    include: { agent: true, reservations: { where: { status: "RESERVED" } } },
  });
  if (!mandate) throw new AppError("NOT_FOUND", "Mandate not found");
  return ok(mandate);
});

const revokeSchema = z.object({ action: z.literal("revoke"), reason: z.string().min(3).max(300) });
const amendSchema = z.object({
  action: z.literal("amend"),
  expectedVersion: z.number().int().min(1),
  perPurchaseLimit: z.string().regex(/^\d+(\.\d{1,6})?$/).optional(),
  dailyLimit: z.string().regex(/^\d+(\.\d{1,6})?$/).optional(),
  weeklyLimit: z.string().regex(/^\d+(\.\d{1,6})?$/).optional(),
  monthlyLimit: z.string().regex(/^\d+(\.\d{1,6})?$/).optional(),
  aggregateBudget: z.string().regex(/^\d+(\.\d{1,6})?$/).optional(),
  approvalThreshold: z.string().regex(/^\d+(\.\d{1,6})?$/).nullable().optional(),
  providerAllowlist: z.array(z.string()).optional(),
  serviceCategories: z.array(z.string()).optional(),
  validDays: z.number().int().min(1).max(365).optional(),
  maxConcurrent: z.number().int().min(1).max(20).optional(),
  maxPerHour: z.number().int().min(1).max(60).optional(),
});

export const PATCH = api(async (ctx) => {
  const p = await requireOrgUser();
  if (p.role !== "OWNER" && p.role !== "ADMIN") {
    throw new AppError("FORBIDDEN", "Only OWNER/ADMIN can change mandates");
  }
  const id = ctx.req.nextUrl?.pathname?.split("/")[3] ?? "";
  const mandate = await db.mandate.findFirst({ where: { id, orgId: p.orgId } });
  if (!mandate) throw new AppError("NOT_FOUND", "Mandate not found");
  const b = await ctx.body<unknown>();

  const revoke = revokeSchema.safeParse(b);
  if (revoke.success) {
    const updated = await db.mandate.update({
      where: { id: mandate.id },
      data: { status: "REVOKED", revokedAt: new Date(), revokeReason: revoke.data.reason },
    });
    await audit({
      orgId: p.orgId, actorType: "USER", actorId: p.userId,
      action: "mandate.revoked", resourceType: "mandate", resourceId: mandate.id,
      metadata: { reason: revoke.data.reason }, requestId: ctx.requestId,
    });
    return ok(updated);
  }

  const amend = amendSchema.safeParse(b);
  if (!amend.success) throw new AppError("VALIDATION_ERROR", "Invalid payload", amend.error.flatten().fieldErrors);
  const d = amend.data;
  if (mandate.status !== "ACTIVE") throw new AppError("INVALID_TRANSITION", `Cannot amend a ${mandate.status} mandate`);
  if (d.expectedVersion !== mandate.version) {
    throw new AppError("CONFLICT", `Stale mandate version: expected v${d.expectedVersion}, current v${mandate.version}. Reload and retry.`);
  }

  const perPurchase = d.perPurchaseLimit ? parseToMinor(d.perPurchaseLimit, mandate.asset) : mandate.perPurchaseLimit;
  const daily = d.dailyLimit ? parseToMinor(d.dailyLimit, mandate.asset) : mandate.dailyLimit;
  const weekly = d.weeklyLimit ? parseToMinor(d.weeklyLimit, mandate.asset) : mandate.weeklyLimit;
  const monthly = d.monthlyLimit ? parseToMinor(d.monthlyLimit, mandate.asset) : mandate.monthlyLimit;
  const aggregate = d.aggregateBudget ? parseToMinor(d.aggregateBudget, mandate.asset) : mandate.aggregateBudget;
  if (!(perPurchase <= daily && daily <= weekly && weekly <= monthly && monthly <= aggregate)) {
    throw new AppError("VALIDATION_ERROR", "Limits must satisfy per-purchase ≤ daily ≤ weekly ≤ monthly ≤ aggregate");
  }
  // Never shrink the aggregate below what is already committed/reserved.
  const committed = mandate.reservedTotal + mandate.spentTotal;
  if (aggregate < committed) {
    throw new AppError("VALIDATION_ERROR", `Aggregate cannot drop below reserved+spent (${committed})`);
  }

  const allowlist = d.providerAllowlist ?? (JSON.parse(mandate.providerAllowlist) as string[]);
  const categories = d.serviceCategories ?? (JSON.parse(mandate.serviceCategories) as string[]);
  const threshold = d.approvalThreshold === undefined ? mandate.approvalThreshold : d.approvalThreshold === null ? null : parseToMinor(d.approvalThreshold, mandate.asset);
  const validUntil = d.validDays ? new Date(Date.now() + d.validDays * 24 * 3_600_000) : mandate.validUntil;
  const terms = canonicalJson({
    agentId: mandate.agentId, version: mandate.version + 1, supersedesId: mandate.id,
    perPurchaseLimit: perPurchase.toString(), dailyLimit: daily.toString(), weeklyLimit: weekly.toString(),
    monthlyLimit: monthly.toString(), aggregateBudget: aggregate.toString(),
    providerAllowlist: allowlist, serviceCategories: categories,
    asset: mandate.asset, network: mandate.network,
    approvalThreshold: threshold?.toString() ?? null,
  });

  // New version supersedes the old one; available = aggregate - committed.
  const created = await db.mandate.create({
    data: {
      orgId: mandate.orgId,
      agentId: mandate.agentId,
      version: mandate.version + 1,
      supersedesId: mandate.id,
      status: "ACTIVE",
      perPurchaseLimit: perPurchase,
      dailyLimit: daily,
      weeklyLimit: weekly,
      monthlyLimit: monthly,
      aggregateBudget: aggregate,
      availableBudget: aggregate - committed,
      reservedTotal: mandate.reservedTotal,
      spentTotal: mandate.spentTotal,
      approvalThreshold: threshold,
      providerAllowlist: JSON.stringify(allowlist),
      serviceCategories: JSON.stringify(categories),
      asset: mandate.asset,
      network: mandate.network,
      validFrom: new Date(),
      validUntil,
      termsHash: sha256(terms),
      createdBy: p.userId,
      maxConcurrent: d.maxConcurrent ?? mandate.maxConcurrent,
      maxPerHour: d.maxPerHour ?? mandate.maxPerHour,
    },
  });
  await db.mandate.update({
    where: { id: mandate.id },
    data: { status: "EXPIRED" }, // superseded: history preserved, no new authority
  });
  await audit({
    orgId: p.orgId, actorType: "USER", actorId: p.userId,
    action: "mandate.amended", resourceType: "mandate", resourceId: created.id,
    metadata: { supersedesId: mandate.id, version: created.version, termsHash: created.termsHash }, requestId: ctx.requestId,
  });
  return ok(created);
});
