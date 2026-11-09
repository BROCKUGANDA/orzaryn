// ORZARYN — Public verification receipt (P0 E2E)
// No auth. Redacted: never exposes org email, user ids, or internal ids.
import { api } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export const GET = api(async (ctx) => {
  const parts = ctx.req.nextUrl?.pathname.split("/") ?? [];
  // /api/receipts/:publicId
  const publicId = parts[3] ?? "";
  if (!publicId) throw new AppError("VALIDATION_ERROR", "Receipt publicId required");

  const r = await db.settlementReceipt.findUnique({
    where: { publicId },
    include: {
      workOrder: {
        select: {
          publicId: true, state: true, settlementState: true,
          asset: true, network: true, createdAt: true,
          provider: { select: { name: true, status: true, walletAddress: true } },
          service: { select: { title: true, category: true } },
          agent: { select: { name: true } },
        },
      },
    },
  });
  if (!r) throw new AppError("NOT_FOUND", "Receipt not found");

  // Redaction: expose only public-safe fields. No org email, no user/provider emails,
  // no internal cuid ids, no terms payload.
  return ok({
    receipt: {
      publicId: r.publicId,
      kind: r.kind,
      grossAmount: r.grossAmount.toString(),
      feeAmount: r.feeAmount.toString(),
      netAmount: r.netAmount.toString(),
      asset: r.asset,
      network: r.network,
      chainRef: r.chainRef,
      confirmedAt: r.confirmedAt,
      createdAt: r.createdAt,
    },
    workOrder: {
      publicId: r.workOrder.publicId,
      state: r.workOrder.state,
      settlementState: r.workOrder.settlementState,
      asset: r.workOrder.asset,
      network: r.workOrder.network,
      createdAt: r.workOrder.createdAt,
    },
    provider: {
      name: r.workOrder.provider.name,
      status: r.workOrder.provider.status,
      walletAddress: r.workOrder.provider.walletAddress,
    },
    service: r.workOrder.service,
    agent: { name: r.workOrder.agent.name },
    verification: {
      mode: "LEDGER_RECORD",
      note: "This receipt verifies a ledger-recorded settlement. Chain finality follows chainRef confirmation, not this endpoint alone.",
    },
  });
});
