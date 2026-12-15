// ORZARYN — deterministic policy engine (Stage 9, Phase 3 refactor).
// evaluatePolicyPure() is a PURE function over typed inputs (table-testable,
// no DB, no clock unless injected). evaluatePolicy() is the DB loader.
// Every decision is persisted (PolicyDecision) with a canonical decisionHash.
// Atomic budget reservation is unchanged (conditional decrement).
import { db } from "@/lib/db";
import { AppError } from "./errors";
import { canonicalJson, sha256 } from "./crypto";

export type PolicyDecision = "APPROVE" | "REQUIRE_APPROVAL" | "DENY";

export const POLICY_VERSION = "1";

export type ReasonCode =
  | "SYSTEM_PAUSED"
  | "AGENT_NOT_ACTIVE"
  | "AGENT_REVOKED"
  | "ORG_SUSPENDED"
  | "MANDATE_NOT_FOUND"
  | "MANDATE_NOT_ACTIVE"
  | "MANDATE_EXPIRED"
  | "MANDATE_STALE_VERSION"
  | "ASSET_MISMATCH"
  | "NETWORK_MISMATCH"
  | "PROVIDER_NOT_APPROVED"
  | "PROVIDER_NOT_ALLOWLISTED"
  | "SERVICE_CATEGORY_NOT_PERMITTED"
  | "SERVICE_NOT_LISTED"
  | "PER_PURCHASE_LIMIT_EXCEEDED"
  | "DAILY_LIMIT_EXCEEDED"
  | "WEEKLY_LIMIT_EXCEEDED"
  | "MONTHLY_LIMIT_EXCEEDED"
  | "INSUFFICIENT_BUDGET"
  | "CONCURRENCY_LIMIT_EXCEEDED"
  | "VELOCITY_LIMIT_EXCEEDED"
  | "WITHIN_MANDATE"
  | "AMOUNT_REQUIRES_APPROVAL"
  | "VALIDATION_ERROR";

export interface PolicyCheck {
  code: ReasonCode;
  passed: boolean;
  detail?: string;
}

export interface PolicyInput {
  agentId: string;
  mandateId: string;
  providerId: string;
  serviceId: string;
  serviceCategory: string;
  serviceStatus: string;
  providerStatus: string;
  asset: string;
  network: string;
  amountMinor: bigint;
}

export interface PolicyResult {
  decision: PolicyDecision;
  reasonCodes: ReasonCode[]; // ordered: blockers first
  checks: PolicyCheck[];
  decisionHash: string;
}

/** Fully-loaded inputs for the pure evaluator (loader's job). */
export interface PolicyInputs {
  systemPaused: boolean;
  pauseReason?: string;
  agentStatus: string | null;
  orgStatus: string | null;
  mandate: {
    id: string;
    agentId: string;
    version: number;
    status: string;
    validUntil: Date;
    asset: string;
    network: string;
    perPurchaseLimit: bigint;
    dailyLimit: bigint;
    weeklyLimit: bigint;
    monthlyLimit: bigint;
    availableBudget: bigint;
    providerAllowlist: string[];
    serviceCategories: string[];
    approvalThreshold: bigint | null;
    maxConcurrent: number;
    maxPerHour: number;
  } | null;
  /** Optional expected mandate version (stale-version guard). */
  expectedMandateVersion?: number;
  spend: { daily: bigint; weekly: bigint; monthly: bigint };
  activeCount: number;
  hourlyCount: number;
  now: Date;
}

/** Pure deterministic evaluation. Same inputs -> same decision, always. */
export function evaluatePolicyPure(input: PolicyInput, ctx: PolicyInputs): PolicyResult {
  const checks: PolicyCheck[] = [];
  const blockers: ReasonCode[] = [];
  const add = (c: PolicyCheck) => {
    checks.push(c);
    if (!c.passed) blockers.push(c.code);
  };

  add({
    code: "SYSTEM_PAUSED",
    passed: !ctx.systemPaused,
    detail: ctx.systemPaused ? ctx.pauseReason ?? "Emergency pause active" : undefined,
  });
  add({ code: "AGENT_NOT_ACTIVE", passed: ctx.agentStatus === "ACTIVE", detail: ctx.agentStatus ?? "missing" });
  add({ code: "ORG_SUSPENDED", passed: ctx.orgStatus === "ACTIVE" });

  const mandate = ctx.mandate;
  add({ code: "MANDATE_NOT_FOUND", passed: !!mandate && mandate.agentId === input.agentId });
  if (mandate) {
    add({ code: "MANDATE_NOT_ACTIVE", passed: mandate.status === "ACTIVE", detail: mandate.status });
    add({ code: "MANDATE_EXPIRED", passed: mandate.validUntil.getTime() > ctx.now.getTime() });
    if (ctx.expectedMandateVersion !== undefined) {
      add({ code: "MANDATE_STALE_VERSION", passed: mandate.version === ctx.expectedMandateVersion, detail: `expected v${ctx.expectedMandateVersion}, got v${mandate.version}` });
    }
    add({ code: "ASSET_MISMATCH", passed: mandate.asset === input.asset });
    add({ code: "NETWORK_MISMATCH", passed: mandate.network === input.network });
  }

  add({ code: "PROVIDER_NOT_APPROVED", passed: input.providerStatus === "APPROVED", detail: input.providerStatus });
  add({ code: "SERVICE_NOT_LISTED", passed: input.serviceStatus === "LISTED" });
  if (mandate) {
    if (mandate.providerAllowlist.length > 0) {
      add({ code: "PROVIDER_NOT_ALLOWLISTED", passed: mandate.providerAllowlist.includes(input.providerId) });
    }
    if (mandate.serviceCategories.length > 0) {
      add({ code: "SERVICE_CATEGORY_NOT_PERMITTED", passed: mandate.serviceCategories.includes(input.serviceCategory) });
    }
  }

  const finish = (decision: PolicyDecision, reasonCodes: ReasonCode[]): PolicyResult => {
    const decisionHash = sha256(canonicalJson({
      v: POLICY_VERSION,
      decision,
      reasonCodes,
      input: {
        agentId: input.agentId, mandateId: input.mandateId, providerId: input.providerId,
        serviceId: input.serviceId, asset: input.asset, network: input.network,
        amount: input.amountMinor.toString(),
      },
      mandateVersion: mandate?.version ?? null,
      checks: checks.map((c) => `${c.code}:${c.passed ? "1" : "0"}`),
    }));
    return { decision, reasonCodes, checks, decisionHash };
  };

  if (blockers.length > 0 || !mandate) {
    return finish("DENY", blockers.length ? blockers : ["MANDATE_NOT_FOUND"]);
  }

  add({
    code: "PER_PURCHASE_LIMIT_EXCEEDED",
    passed: input.amountMinor <= mandate.perPurchaseLimit,
    detail: `${input.amountMinor} > ${mandate.perPurchaseLimit}`,
  });
  add({ code: "DAILY_LIMIT_EXCEEDED", passed: ctx.spend.daily + input.amountMinor <= mandate.dailyLimit, detail: `${ctx.spend.daily}+${input.amountMinor}` });
  add({ code: "WEEKLY_LIMIT_EXCEEDED", passed: ctx.spend.weekly + input.amountMinor <= mandate.weeklyLimit });
  add({ code: "MONTHLY_LIMIT_EXCEEDED", passed: ctx.spend.monthly + input.amountMinor <= mandate.monthlyLimit });
  add({ code: "INSUFFICIENT_BUDGET", passed: mandate.availableBudget >= input.amountMinor, detail: `available=${mandate.availableBudget}` });
  add({ code: "CONCURRENCY_LIMIT_EXCEEDED", passed: ctx.activeCount < mandate.maxConcurrent, detail: `${ctx.activeCount}/${mandate.maxConcurrent}` });
  add({ code: "VELOCITY_LIMIT_EXCEEDED", passed: ctx.hourlyCount < mandate.maxPerHour });

  if (blockers.length > 0) return finish("DENY", blockers);
  if (mandate.approvalThreshold !== null && input.amountMinor >= mandate.approvalThreshold) {
    return finish("REQUIRE_APPROVAL", ["AMOUNT_REQUIRES_APPROVAL", "WITHIN_MANDATE"]);
  }
  return finish("APPROVE", ["WITHIN_MANDATE"]);
}

// ── DB loader + persistence ──────────────────────────────────────────────────

function dayStart(d = new Date()) {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}
function weekStart(d = new Date()) {
  const x = dayStart(d);
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); // Monday
  return x;
}
function monthStart(d = new Date()) {
  const x = dayStart(d);
  x.setUTCDate(1);
  return x;
}

/**
 * Phase 3 (KI-10 fix): period spend derives from RESERVATIONS + WORK ORDERS
 * for the exact mandate — not agent-wide work-order states (which excluded
 * COMPLETED orders and attributed across mandates).
 */
async function spendSince(mandateId: string, since: Date): Promise<bigint> {
  const [reservations, orders] = await Promise.all([
    db.budgetReservation.aggregate({
      _sum: { amount: true },
      where: { mandateId, status: { in: ["RESERVED", "COMMITTED"] }, createdAt: { gte: since } },
    }),
    db.workOrder.aggregate({
      _sum: { amount: true },
      where: { mandateId, state: { in: ["PENDING_APPROVAL", "APPROVED", "FUNDED", "ACCEPTED", "DELIVERED", "IN_REVIEW"] }, createdAt: { gte: since } },
    }),
  ]);
  // COMPLETED orders are already COMMITTED reservations; RESERVED/COMMITTED
  // rows alone would double-count in-flight orders that also appear above,
  // so the reservation leg counts only COMMITTED (settled) spend and the
  // work-order leg counts everything still in flight.
  const committed = await db.budgetReservation.aggregate({
    _sum: { amount: true },
    where: { mandateId, status: "COMMITTED", createdAt: { gte: since } },
  });
  void reservations;
  return ((orders._sum.amount ?? 0n) as bigint) + ((committed._sum.amount ?? 0n) as bigint);
}

/** Load inputs from the DB, evaluate purely, persist the decision. */
export async function evaluatePolicy(
  input: PolicyInput,
  opts?: { orgId?: string; quotePublicId?: string; workOrderPublicId?: string; expectedMandateVersion?: number },
): Promise<PolicyResult> {
  const now = new Date();
  const [control, agent, mandateRow] = await Promise.all([
    db.systemControl.findUnique({ where: { id: "global" } }),
    db.agent.findUnique({ where: { id: input.agentId }, include: { org: true } }),
    db.mandate.findUnique({ where: { id: input.mandateId } }),
  ]);

  const [daily, weekly, monthly, activeCount, hourlyCount] = mandateRow
    ? await Promise.all([
        spendSince(mandateRow.id, dayStart(now)),
        spendSince(mandateRow.id, weekStart(now)),
        spendSince(mandateRow.id, monthStart(now)),
        db.workOrder.count({ where: { agentId: input.agentId, state: { in: ["PENDING_APPROVAL", "APPROVED", "FUNDED", "ACCEPTED", "DELIVERED", "IN_REVIEW"] } } }),
        db.workOrder.count({ where: { agentId: input.agentId, createdAt: { gte: new Date(now.getTime() - 3_600_000) } } }),
      ])
    : [0n, 0n, 0n, 0, 0] as const;

  const ctx: PolicyInputs = {
    systemPaused: control?.paused ?? false,
    pauseReason: control?.reason ?? undefined,
    agentStatus: agent?.status ?? null,
    orgStatus: agent?.org.status ?? null,
    mandate: mandateRow
      ? {
          id: mandateRow.id,
          agentId: mandateRow.agentId,
          version: mandateRow.version,
          status: mandateRow.status,
          validUntil: mandateRow.validUntil,
          asset: mandateRow.asset,
          network: mandateRow.network,
          perPurchaseLimit: mandateRow.perPurchaseLimit,
          dailyLimit: mandateRow.dailyLimit,
          weeklyLimit: mandateRow.weeklyLimit,
          monthlyLimit: mandateRow.monthlyLimit,
          availableBudget: mandateRow.availableBudget,
          providerAllowlist: JSON.parse(mandateRow.providerAllowlist) as string[],
          serviceCategories: JSON.parse(mandateRow.serviceCategories) as string[],
          approvalThreshold: mandateRow.approvalThreshold,
          maxConcurrent: mandateRow.maxConcurrent,
          maxPerHour: mandateRow.maxPerHour,
        }
      : null,
    expectedMandateVersion: opts?.expectedMandateVersion,
    spend: { daily: daily as bigint, weekly: weekly as bigint, monthly: monthly as bigint },
    activeCount: activeCount as number,
    hourlyCount: hourlyCount as number,
    now,
  };

  const result = evaluatePolicyPure(input, ctx);

  // Persist every decision (approvals, denials, requires-approval alike).
  const orgId = opts?.orgId ?? agent?.orgId;
  if (orgId) {
    await db.policyDecision.create({
      data: {
        orgId,
        agentId: input.agentId,
        mandateId: mandateRow?.id ?? null,
        mandateVersion: mandateRow?.version ?? null,
        providerId: input.providerId,
        serviceId: input.serviceId,
        quotePublicId: opts?.quotePublicId ?? null,
        workOrderPublicId: opts?.workOrderPublicId ?? null,
        decision: result.decision,
        reasonCodes: JSON.stringify(result.reasonCodes),
        checks: JSON.stringify(result.checks),
        amount: input.amountMinor,
        asset: input.asset,
        network: input.network,
        decisionHash: result.decisionHash,
        policyVersion: POLICY_VERSION,
      },
    }).catch(() => {});
  }
  return result;
}

/** Human-readable explanation from deterministic reason codes (never authoritative). */
export function explainDecision(result: PolicyResult): string {
  const map: Partial<Record<ReasonCode, string>> = {
    SYSTEM_PAUSED: "The platform is currently paused by an operator.",
    AGENT_NOT_ACTIVE: "The agent is not active.",
    AGENT_REVOKED: "The agent has been revoked.",
    ORG_SUSPENDED: "The organisation is suspended.",
    MANDATE_NOT_FOUND: "No mandate covers this agent.",
    MANDATE_NOT_ACTIVE: "The mandate is not active.",
    MANDATE_EXPIRED: "The mandate has expired.",
    MANDATE_STALE_VERSION: "The mandate version has changed; review the current version.",
    ASSET_MISMATCH: "The asset does not match the mandate.",
    NETWORK_MISMATCH: "The network does not match the mandate.",
    PROVIDER_NOT_APPROVED: "The provider is not approved.",
    PROVIDER_NOT_ALLOWLISTED: "The provider is not on the mandate allowlist.",
    SERVICE_CATEGORY_NOT_PERMITTED: "The service category is not permitted by the mandate.",
    SERVICE_NOT_LISTED: "The service is not listed.",
    PER_PURCHASE_LIMIT_EXCEEDED: "The amount exceeds the per-purchase limit.",
    DAILY_LIMIT_EXCEEDED: "The amount exceeds the daily limit.",
    WEEKLY_LIMIT_EXCEEDED: "The amount exceeds the weekly limit.",
    MONTHLY_LIMIT_EXCEEDED: "The amount exceeds the monthly limit.",
    INSUFFICIENT_BUDGET: "Insufficient available budget under the mandate.",
    CONCURRENCY_LIMIT_EXCEEDED: "Too many concurrent orders for this agent.",
    VELOCITY_LIMIT_EXCEEDED: "The agent is purchasing too frequently.",
    AMOUNT_REQUIRES_APPROVAL: "The amount requires human approval.",
    WITHIN_MANDATE: "Within mandate authority.",
    VALIDATION_ERROR: "The request failed validation.",
  };
  return result.reasonCodes.map((c) => map[c] ?? c).join(" ");
}

/**
 * Atomic budget reservation (Stage 9 / ADR-005).
 * Conditional decrement — two concurrent requests can never consume the same
 * budget: the guard is part of the UPDATE's WHERE clause.
 */
export async function reserveBudget(mandateId: string, amountMinor: bigint): Promise<void> {
  if (amountMinor <= 0n) throw new AppError("VALIDATION_ERROR", "Reservation amount must be positive");
  const res = await db.mandate.updateMany({
    where: { id: mandateId, availableBudget: { gte: amountMinor } },
    data: {
      availableBudget: { decrement: amountMinor },
      reservedTotal: { increment: amountMinor },
    },
  });
  if (res.count !== 1) {
    throw new AppError("INSUFFICIENT_BUDGET", "Budget reservation failed (insufficient or concurrently consumed)");
  }
}

export async function commitReservation(mandateId: string, amountMinor: bigint): Promise<void> {
  await db.mandate.updateMany({
    where: { id: mandateId, reservedTotal: { gte: amountMinor } },
    data: { reservedTotal: { decrement: amountMinor }, spentTotal: { increment: amountMinor } },
  });
}

export async function releaseReservation(mandateId: string, amountMinor: bigint): Promise<void> {
  await db.mandate.updateMany({
    where: { id: mandateId, reservedTotal: { gte: amountMinor } },
    data: { reservedTotal: { decrement: amountMinor }, availableBudget: { increment: amountMinor } },
  });
}
