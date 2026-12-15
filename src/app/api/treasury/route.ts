// ORZARYN — treasury (Stage 15, Phase 4 honest deposits): accounts and
// observed-on-chain deposits. MANUAL deposits no longer credit the balance:
// they create a PaymentIntent and the balance moves only when the transfer
// is observed on-chain at the required confirmation depth (payments.ts).
import { z } from "zod";
import { api } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { parseToMinor } from "@/lib/money";
import { createPaymentIntent } from "@/lib/payments";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export const GET = api(async () => {
  const p = await requireOrgUser();
  const accounts = await db.treasuryAccount.findMany({
    where: { orgId: p.orgId },
    include: { transactions: { orderBy: { createdAt: "desc" }, take: 50 } },
  });
  const escrowedAgg = await db.workOrder.aggregate({
    _sum: { amount: true }, _count: true,
    where: { orgId: p.orgId, fundingStatus: "ESCROWED" },
  });
  const pendingAgg = await db.workOrder.aggregate({
    _sum: { amount: true }, _count: true,
    where: { orgId: p.orgId, state: { in: ["PENDING_APPROVAL", "APPROVED"] } },
  });
  const settledAgg = await db.workOrder.aggregate({
    _sum: { amount: true }, _count: true,
    where: { orgId: p.orgId, settlementState: "SETTLED" },
  });
  const disputedAgg = await db.workOrder.aggregate({
    _sum: { amount: true }, _count: true,
    where: { orgId: p.orgId, state: "DISPUTED" },
  });
  const reserved = await db.budgetReservation.aggregate({
    _sum: { amount: true },
    where: { mandate: { orgId: p.orgId }, status: "RESERVED" },
  });
  const available = accounts.reduce((a, t) => a + t.trackBalance, 0n);
  const reservedAmount = (reserved._sum.amount ?? 0n) as bigint;
  const escrowedAmt = (escrowedAgg._sum.amount ?? 0n) as bigint;
  const pendingAmt = (pendingAgg._sum.amount ?? 0n) as bigint;
  const settledAmt = (settledAgg._sum.amount ?? 0n) as bigint;
  const disputedAmt = (disputedAgg._sum.amount ?? 0n) as bigint;
  const exposure = escrowedAmt + disputedAmt;
  return ok({
    accounts,
    totals: {
      treasury: available,
      escrowed: escrowedAmt,
      pending: pendingAmt,
    },
    intelligence: {
      available,
      reserved: reservedAmount,
      pending: pendingAmt,
      escrowed: escrowedAmt,
      settled: settledAmt,
      disputed: disputedAmt,
      exposure,
      escrowedCount: escrowedAgg._count,
      pendingCount: pendingAgg._count,
      settledCount: settledAgg._count,
      disputedCount: disputedAgg._count,
    },
  });
});

const depositSchema = z.object({
  accountId: z.string().min(1),
  amount: z.string().regex(/^\d+(\.\d+)?$/),
});

const accountSchema = z.object({
  action: z.literal("create_account"),
  label: z.string().min(2).max(60),
  address: z.string().min(32).max(50),
  asset: z.string().min(1).max(16).optional(),
  network: z.string().min(1).max(40).optional(),
});

export const POST = api(async (ctx) => {
  const p = await requireOrgUser();
  if (p.role !== "OWNER" && p.role !== "TREASURER") {
    throw new AppError("FORBIDDEN", "Only OWNER/TREASURER can operate the treasury");
  }
  const b = await ctx.body<unknown>();

  const acct = z.object(accountSchema.shape).safeParse(b);
  if (acct.success) {
    const account = await db.treasuryAccount.create({
      data: {
        orgId: p.orgId,
        label: acct.data.label,
        address: acct.data.address,
        asset: (acct.data.asset ?? "USDC").toUpperCase(),
        network: acct.data.network ?? env.NETWORK,
      },
    });
    await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "treasury.account_created", resourceType: "treasury_account", resourceId: account.id, requestId: ctx.requestId });
    return ok(account);
  }

  const parsed = depositSchema.safeParse(b);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid treasury payload", parsed.error.flatten().fieldErrors);
  const account = await db.treasuryAccount.findFirst({ where: { id: parsed.data.accountId, orgId: p.orgId } });
  if (!account) throw new AppError("NOT_FOUND", "Treasury account not found");
  const amount = parseToMinor(parsed.data.amount, account.asset);
  if (amount <= 0n) throw new AppError("VALIDATION_ERROR", "Deposit must be positive");

  // Phase 4: NO balance credit here. Create a payment intent; the worker
  // (syncPaymentIntents) credits the treasury only after observing the
  // on-chain transfer at the required confirmation depth.
  const intent = await createPaymentIntent({
    orgId: p.orgId,
    asset: account.asset,
    network: account.network,
    amountMinor: amount,
    treasuryAccountId: account.id,
    createdBy: p.userId,
    memo: `Treasury deposit to ${account.label}`,
  });
  await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "treasury.deposit_requested", resourceType: "payment_intent", resourceId: intent.publicId, metadata: { amount: amount.toString(), asset: account.asset, network: account.network }, requestId: ctx.requestId });
  return ok({
    intent: { publicId: intent.publicId, amount: intent.amount, asset: intent.asset, network: intent.network, destinationAddress: intent.destinationAddress, status: intent.status, expiresAt: intent.expiresAt },
    note: "Send the exact amount to destinationAddress; the treasury balance updates automatically once the transfer is observed on-chain.",
  }, { status: 201 });
});
