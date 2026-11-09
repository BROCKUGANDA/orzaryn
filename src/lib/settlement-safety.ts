// ORZARYN — Settlement Safety Engine (P0 E2E)
// 13 pre-submission checks gating every fund / release / refund / milestone-release.
// All checks are deterministic, read-first, and never mutate state.
// DEMO/LEDGER-ONLY honesty: safety checks describe ledger state; they never
// claim live-chain finality. Chain submission (or DEMO marking) happens in
// workorder.ts only AFTER this engine returns ok:true.
import { db } from "@/lib/db";
import { AppError } from "./errors";
import { sha256 } from "./crypto";
import { escrowInvariant } from "./ledger";
import { env } from "./env";

export type SettlementAction = "fund" | "release" | "refund" | "milestone_release";

export interface SafetyFailure {
  code: string;
  message: string;
  detail?: string;
}

export interface SafetyResult {
  ok: boolean;
  failures: SafetyFailure[];
}

export interface SafetyInput {
  workOrderId: string; // internal id
  action: SettlementAction;
  amountMinor?: bigint;
}

export const MAX_FEE_BPS = 1000; // 10% ceiling
export const ALLOWED_ASSETS = ["USDC"] as const;

function fail(code: string, message: string, detail?: string): SafetyFailure {
  return { code, message, detail };
}

export async function validateSettlementSafety(input: SafetyInput): Promise<SafetyResult> {
  const failures: SafetyFailure[] = [];
  const add = (f: SafetyFailure | null) => { if (f) failures.push(f); };

  const wo = await db.workOrder.findUnique({
    where: { id: input.workOrderId },
    include: {
      provider: true,
      service: true,
      reservation: { include: { mandate: true } },
      dispute: true,
    },
  });
  if (!wo) return { ok: false, failures: [fail("WORK_ORDER_NOT_FOUND", "Work order not found")] };

  const mandate = wo.reservation?.mandate ?? null;
  const provider = wo.provider;
  const action = input.action;
  const amount = input.amountMinor ?? wo.amount;

  // 1. Work-order state gate
  const stateOk =
    action === "fund" ? wo.state === "APPROVED"
    : action === "release" ? wo.state === "IN_REVIEW"
    : action === "refund" ? wo.state === "DISPUTED"
    : ["IN_REVIEW", "COMPLETED"].includes(wo.state);
  if (!stateOk) add(fail("INVALID_STATE", `Action ${action} not permitted from state ${wo.state}`, wo.state));

  // 2. Terms hash integrity (immutability)
  {
    const computed = sha256(wo.terms);
    if (computed !== wo.termsHash) add(fail("TERMS_HASH_MISMATCH", "Terms hash does not match stored terms"));
    else if (!wo.termsHash) add(fail("TERMS_HASH_MISMATCH", "Terms hash missing"));
  }

  // 3. Mandate ACTIVE + not expired
  if (!mandate) add(fail("MANDATE_NOT_FOUND", "No mandate reservation found for this work order"));
  else {
    if (mandate.status !== "ACTIVE") add(fail("MANDATE_NOT_ACTIVE", `Mandate is ${mandate.status}`, mandate.status));
    if (mandate.validUntil.getTime() <= Date.now()) add(fail("MANDATE_EXPIRED", "Mandate past validUntil"));
  }

  // 4. Budget available
  if (mandate) {
    if (action === "fund" || action === "milestone_release") {
      const room = mandate.availableBudget + mandate.reservedTotal;
      if (room < amount) add(fail("INSUFFICIENT_BUDGET", "Mandate budget insufficient for settlement", `room=${room} needed=${amount}`));
    }
  }

  // 5. Escrow invariant
  try {
    const inv = await escrowInvariant(wo.id);
    if (!inv.balanced) add(fail("ESCROW_INVARIANT_VIOLATED", "Escrow ledger invariant violated"));
    if ((action === "release" || action === "refund") && inv.escrowed < amount) {
      add(fail("ESCROW_UNDERFUNDED", "Escrow inflow below settlement amount", `escrowed=${inv.escrowed} needed=${amount}`));
    }
  } catch {
    add(fail("ESCROW_INVARIANT_VIOLATED", "Escrow invariant check failed"));
  }

  // 6. Provider APPROVED + wallet verified
  if (provider.status !== "APPROVED") add(fail("PROVIDER_NOT_APPROVED", `Provider is ${provider.status}`, provider.status));
  if (!provider.walletVerifiedAt) add(fail("PROVIDER_WALLET_NOT_VERIFIED", "Provider wallet not verified"));

  // 7. Asset / network match mandate
  if (mandate) {
    if (mandate.asset !== wo.asset) add(fail("ASSET_MISMATCH", "Work-order asset does not match mandate", `${wo.asset} vs ${mandate.asset}`));
    if (mandate.network !== wo.network) add(fail("NETWORK_MISMATCH", "Work-order network does not match mandate", `${wo.network} vs ${mandate.network}`));
  }

  // 8. Token mint allowlist
  {
    const okAsset = (ALLOWED_ASSETS as readonly string[]).includes(wo.asset);
    if (!okAsset) add(fail("TOKEN_NOT_ALLOWLISTED", `Asset ${wo.asset} not in allowlist`, wo.asset));
    if (wo.network !== env.NETWORK && wo.network !== "solana-devnet") {
      add(fail("TOKEN_NOT_ALLOWLISTED", `Network ${wo.network} not allowed`, wo.network));
    }
  }

  // 9. Destination wallet non-empty
  if (!provider.walletAddress || provider.walletAddress.trim().length === 0) {
    add(fail("DESTINATION_WALLET_EMPTY", "Provider destination wallet is empty"));
  }

  // 10. Duplicate execution via fundingStatus
  {
    if (action === "fund" && wo.fundingStatus === "ESCROWED") add(fail("ALREADY_ESCROWED", "Work order already escrowed (duplicate fund blocked)"));
    if ((action === "release" || action === "refund") && wo.fundingStatus !== "ESCROWED") {
      add(fail("NOT_ESCROWED", `Settlement requires ESCROWED funding status (got ${wo.fundingStatus})`));
    }
    if (action === "milestone_release" && wo.fundingStatus === "RELEASED") {
      add(fail("ALREADY_SETTLED", "Work order already fully released"));
    }
  }

  // 11. Dispute / hold
  if (wo.dispute && (wo.dispute.status === "OPEN" || wo.dispute.status === "UNDER_REVIEW")) {
    if (action === "release" || action === "milestone_release") {
      add(fail("DISPUTE_HOLD", "Open dispute blocks release", wo.dispute.status));
    }
    if (action === "fund") add(fail("DISPUTE_HOLD", "Open dispute blocks funding"));
  }

  // 12. Emergency pause
  const control = await db.systemControl.findUnique({ where: { id: "global" } });
  if (control?.paused) add(fail("SYSTEM_PAUSED", "Emergency pause active", control.reason ?? undefined));

  // 13. Fee ceiling
  {
    const feeBps = env.PLATFORM_FEE_BPS;
    if (feeBps > MAX_FEE_BPS) add(fail("FEE_CEILING_EXCEEDED", `Platform fee ${feeBps}bps exceeds ceiling ${MAX_FEE_BPS}bps`));
    const fee = (amount * BigInt(feeBps)) / 10000n;
    if (fee >= amount && amount > 0n) add(fail("FEE_CEILING_EXCEEDED", "Fee must be strictly less than gross amount"));
    if (feeBps < 0) add(fail("FEE_CEILING_EXCEEDED", "Fee bps must be non-negative"));
  }

  return { ok: failures.length === 0, failures };
}

export async function assertSettlementSafety(input: SafetyInput): Promise<void> {
  const r = await validateSettlementSafety(input);
  if (!r.ok) {
    throw new AppError("SETTLEMENT_SAFETY_FAILED", `Settlement safety failed: ${r.failures.map((f) => f.code).join(", ")}`, {
      failures: r.failures,
    });
  }
}

export async function validateMilestoneSafety(workOrderId: string, milestoneAmount: bigint) {
  return validateSettlementSafety({ workOrderId, action: "milestone_release", amountMinor: milestoneAmount });
}
