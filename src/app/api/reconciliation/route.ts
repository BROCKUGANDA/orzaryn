// ORZARYN — Reconciliation API (P0 E2E)
// Compares ledger vs escrow vs receipts; classifies discrepancies.
// LEDGER-ONLY: no live-chain balance fetch (no unverified chain claims).
import { api } from "@/lib/api";
import { ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { escrowInvariant, sumByType } from "@/lib/ledger";

export const dynamic = "force-dynamic";

export const GET = api(async () => {
  const p = await requireOrgUser();

  const wos = await db.workOrder.findMany({
    where: { orgId: p.orgId },
    include: { receipts: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  const discrepancies: Array<{
    workOrderPublicId: string;
    kind: string;
    expected: string;
    observed: string;
    delta: string;
    severity: "MATCH" | "MISMATCH" | "UNCHECKED";
    details?: string;
  }> = [];

  for (const wo of wos) {
    const inv = await escrowInvariant(wo.id);
    // 1) escrow ledger vs work-order amount
    if (!inv.balanced) {
      discrepancies.push({
        workOrderPublicId: wo.publicId,
        kind: "ESCROW_INVARIANT",
        expected: "balanced",
        observed: `escrowed=${inv.escrowed} released=${inv.released} refunded=${inv.refunded} fees=${inv.fees}`,
        delta: "0",
        severity: "MISMATCH",
        details: "Ledger debits/credits do not balance for this work order",
      });
    }
    // 2) escrowed state vs receipts
    if (wo.fundingStatus === "ESCROWED" && wo.receipts.length > 0) {
      discrepancies.push({
        workOrderPublicId: wo.publicId,
        kind: "RECEIPT_FOR_ESCROWED",
        expected: "0 receipts while ESCROWED",
        observed: String(wo.receipts.length),
        delta: String(wo.receipts.length),
        severity: "MISMATCH",
        details: "Receipt exists before terminal settlement",
      });
    }
    if ((wo.fundingStatus === "RELEASED" || wo.fundingStatus === "REFUNDED") && wo.receipts.length === 0) {
      discrepancies.push({
        workOrderPublicId: wo.publicId,
        kind: "MISSING_RECEIPT",
        expected: "≥1 receipt",
        observed: "0",
        delta: "-1",
        severity: "MISMATCH",
        details: "Settled work order without a settlement receipt",
      });
    }
    // 3) receipt arithmetic
    for (const r of wo.receipts) {
      const expectedNet = r.grossAmount - r.feeAmount;
      if (expectedNet !== r.netAmount) {
        discrepancies.push({
          workOrderPublicId: wo.publicId,
          kind: "RECEIPT_ARITHMETIC",
          expected: expectedNet.toString(),
          observed: r.netAmount.toString(),
          delta: (r.netAmount - expectedNet).toString(),
          severity: "MISMATCH",
          details: `Receipt ${r.publicId} net != gross - fee`,
        });
      }
    }
    // 4) independent check: funding state vs ledger escrow inflow (summary)
    // Cross-check mandate sums vs reservations happen in aggregate below.
  }

  // Aggregate classification
  const ledgerTotals = await sumByType(p.orgId);
  const escrowedWorkOrders = await db.workOrder.aggregate({
    _sum: { amount: true },
    where: { orgId: p.orgId, fundingStatus: "ESCROWED" },
  });
  const mandateSums = await db.mandate.findMany({
    where: { orgId: p.orgId },
    select: { id: true, availableBudget: true, reservedTotal: true, spentTotal: true, aggregateBudget: true },
  });

  const mandateMismatches = mandateSums.filter((m) => {
    const sum = m.availableBudget + m.reservedTotal + m.spentTotal;
    return sum !== m.aggregateBudget;
  });

  const summary = {
    workOrdersChecked: wos.length,
    discrepancyCount: discrepancies.length,
    mismatches: discrepancies.filter((d) => d.severity === "MISMATCH").length,
    ledgerTotals,
    escrowedSum: (escrowedWorkOrders._sum.amount ?? 0n).toString(),
    mandateCount: mandateSums.length,
    mandateMismatches: mandateMismatches.map((m) => ({
      mandateId: m.id,
      aggregateBudget: m.aggregateBudget.toString(),
      parts: {
        available: m.availableBudget.toString(),
        reserved: m.reservedTotal.toString(),
        spent: m.spentTotal.toString(),
      },
    })),
    mode: "LEDGER_ONLY_NO_CHAIN_FETCH",
  };

  return ok({ discrepancies, summary });
});
