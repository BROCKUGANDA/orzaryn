// ORZARYN — P0 safety + milestone integration tests
// Covers: safety ok/fail, simulator no-reserve, milestone partial release, idempotency.
// Runs against the staging SQLite DB with clearly labelled DEMO-TEST records.
process.env.DATABASE_URL ??= "postgresql://postgres@localhost:5432/orzaryn";

import { describe, it, expect, afterAll } from "bun:test";
import { PrismaClient } from "@prisma/client";
import { canonicalJson, sha256 } from "../src/lib/crypto";
import { validateSettlementSafety } from "../src/lib/settlement-safety";
import { simulatePolicy } from "../src/lib/policy-simulator";
import { post, ledgerIdempotencyKey } from "../src/lib/ledger";
import { evaluatePolicy } from "../src/lib/policy";
import { invitationBelongsToUser } from "../src/lib/auth";
import { createWorkOrderFromQuote } from "../src/lib/workorder";
import { AppError } from "../src/lib/errors";

const db = new PrismaClient();
const A = (usd: number) => BigInt(Math.round(usd * 1e6));
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

let org: Awaited<ReturnType<typeof ensureOrg>>;
let agent: any;
let mandate: any;
let provider: any;
let service: any;
let quote: any;
let wo: any;

async function ensureOrg() {
  // Dedicated test org with its own treasury account: settlement safety
  // requires a treasury for the order's asset/network, and this org must be
  // isolated from the seeded demo org so cleanup here can't touch demo data.
  let o = await db.organisation.findUnique({ where: { slug: "orz-test-org" } });
  if (!o) o = await db.organisation.create({ data: { name: "ORZ Test Org (DEMO-TEST)", slug: "orz-test-org" } });
  const A1M = BigInt(1_000_000);
  let treasury = await db.treasuryAccount.findFirst({ where: { orgId: o.id, asset: "USDC", network: "solana-devnet" } });
  if (!treasury) {
    treasury = await db.treasuryAccount.create({
      data: { orgId: o.id, label: "ORZ Test Treasury (DEMO-TEST)", address: "CYr2SGxYNg3vMEE6mu5Pbv1BgovMHv69ETKsBDhJwdGG", asset: "USDC", network: "solana-devnet" },
    });
  }
  // Safety checks require the treasury to cover the order amount.
  if (treasury.trackBalance < BigInt(100) * A1M) {
    await db.treasuryAccount.update({ where: { id: treasury.id }, data: { trackBalance: BigInt(10_000) * A1M } });
  }
  return o;
}

async function buildFixture(state = "APPROVED", funding = "UNFUNDED") {
  org = await ensureOrg();
  agent = await db.agent.create({
    data: { orgId: org.id, name: `safety-agent-${uniq()}`, developer: "test", status: "ACTIVE", createdBy: "test" },
  });
  mandate = await db.mandate.create({
    data: {
      orgId: org.id, agentId: agent.id, status: "ACTIVE",
      perPurchaseLimit: A(100), dailyLimit: A(200), weeklyLimit: A(400), monthlyLimit: A(800),
      aggregateBudget: A(1000), availableBudget: A(1000),
      approvalThreshold: A(5000),
      validUntil: new Date(Date.now() + 24 * 3_600_000),
      termsHash: sha256("test"), createdBy: "test",
    },
  });
  provider = await db.provider.findFirst({ where: { name: "Safety Test Provider (DEMO-TEST)" } });
  if (!provider) {
    provider = await db.provider.create({
      data: {
        name: "Safety Test Provider (DEMO-TEST)", description: "safety fixture provider",
        status: "APPROVED", walletAddress: "Safety1111111111111111111111111111111111111",
        walletVerifiedAt: new Date(), contactEmail: "safety@t.test",
      },
    });
  }
  service = await db.service.findFirst({ where: { providerId: provider.id, title: "Safety service (DEMO-TEST)" } });
  if (!service) {
    service = await db.service.create({
      data: { providerId: provider.id, title: "Safety service (DEMO-TEST)", description: "fixture", category: "DATA", status: "LISTED", basePrice: A(10) },
    });
  }
  const terms = canonicalJson({ serviceId: service.id, amountMinor: A(10).toString(), asset: "USDC", network: "solana-devnet" });
  // create budget reservation linking wo->mandate
  wo = await db.workOrder.create({
    data: {
      publicId: `WO-TEST-${uniq()}`,
      orgId: org.id, agentId: agent.id, providerId: provider.id, serviceId: service.id,
      amount: A(10), asset: "USDC", network: "solana-devnet",
      state: state as any, fundingStatus: funding as any,
      deadline: new Date(Date.now() + 3_600_000),
      terms, termsHash: sha256(terms),
    },
  });
  await db.budgetReservation.create({
    data: { mandateId: mandate.id, workOrderId: wo.id, amount: A(10), status: "COMMITTED", expiresAt: new Date(Date.now() + 3_600_000) },
  });
  // fund escrow legs if funding is ESCROWED so invariant balances
  if (funding === "ESCROWED") {
    await post({ orgId: org.id, workOrderId: wo.id, entryType: "ESCROWED", direction: "DEBIT", account: `escrow:${wo.id}`, amount: A(10), sourceType: "WORK_ORDER", sourceId: wo.id, idempotencyKey: ledgerIdempotencyKey(["ESCROWED", wo.id, uniq()]) });
    await post({ orgId: org.id, workOrderId: wo.id, entryType: "ESCROWED", direction: "CREDIT", account: `org:${org.id}:treasury`, amount: A(10), sourceType: "WORK_ORDER", sourceId: wo.id, idempotencyKey: ledgerIdempotencyKey(["ESCROWED_CREDIT", wo.id, uniq()]) });
  }
  return { org, agent, mandate, provider, service, wo };
}

afterAll(async () => {
  try {
    if (wo?.id) await db.milestone.deleteMany({ where: { workOrderId: wo.id } });
    if (org) {
      await db.budgetReservation.deleteMany({ where: { mandate: { orgId: org.id } } });
      await db.mandate.deleteMany({ where: { orgId: org.id } });
      await db.agent.deleteMany({ where: { orgId: org.id } });
    }
  } finally {
    await db.$disconnect();
  }
});

describe("settlement safety engine", () => {
  it("passes all checks for a well-formed APPROVED order (fund)", async () => {
    await buildFixture("APPROVED", "UNFUNDED");
    const r = await validateSettlementSafety({ workOrderId: wo.id, action: "fund" });
    expect(r.failures).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it("fails when provider is not approved", async () => {
    await buildFixture("APPROVED", "UNFUNDED");
    await db.provider.update({ where: { id: provider.id }, data: { status: "SUSPENDED" } });
    const r = await validateSettlementSafety({ workOrderId: wo.id, action: "fund" });
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.code === "PROVIDER_NOT_APPROVED")).toBe(true);
    await db.provider.update({ where: { id: provider.id }, data: { status: "APPROVED" } });
  });

  it("fails on duplicate fund (already ESCROWED)", async () => {
    await buildFixture("APPROVED", "ESCROWED");
    const r = await validateSettlementSafety({ workOrderId: wo.id, action: "fund" });
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.code === "ALREADY_ESCROWED")).toBe(true);
  });

  it("fails release when dispute is open", async () => {
    await buildFixture("IN_REVIEW", "ESCROWED");
    await db.dispute.create({
      data: { publicId: `DP-TEST-${uniq()}`, workOrderId: wo.id, reason: "test hold", openedByType: "USER", openedBy: "test", status: "OPEN" },
    });
    const r = await validateSettlementSafety({ workOrderId: wo.id, action: "release" });
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.code === "DISPUTE_HOLD")).toBe(true);
  });

  it("fails on terms hash tampering", async () => {
    await buildFixture("APPROVED", "UNFUNDED");
    await db.workOrder.update({ where: { id: wo.id }, data: { terms: canonicalJson({ tampered: true }) } });
    const r = await validateSettlementSafety({ workOrderId: wo.id, action: "fund" });
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.code === "TERMS_HASH_MISMATCH")).toBe(true);
  });
});

describe("policy simulator (no reserve)", () => {
  it("returns decision + projected balances without mutating mandate", async () => {
    await buildFixture("APPROVED", "UNFUNDED");
    const before = await db.mandate.findUnique({ where: { id: mandate.id } });
    const sim = await simulatePolicy({
      agentId: agent.id, mandateId: mandate.id, providerId: provider.id, serviceId: service.id, amountMinor: A(10),
    });
    expect(sim.rehearsal).toBe("SIMULATED_NO_RESERVE");
    expect(sim.decision).toBe("APPROVE");
    const after = await db.mandate.findUnique({ where: { id: mandate.id } });
    expect(after!.availableBudget).toBe(before!.availableBudget);
    expect(after!.reservedTotal).toBe(before!.reservedTotal);
    // projected = after - amount
    expect(sim.projected.availableBudgetAfter).toBe(after!.availableBudget - A(10));
  });
});

describe("milestone partial release + idempotency", () => {
  it("creates milestone, safety-checks, releases, and blocks double-release", async () => {
    await buildFixture("IN_REVIEW", "ESCROWED");
    const m = await db.milestone.create({
      data: { workOrderId: wo.id, title: "Part 1", amount: A(5), sequence: 1, status: "ACCEPTED", evidenceLink: "db/evidence/test/v1-deliverable.md" },
    });
    // safety passes for milestone amount
    const s = await validateSettlementSafety({ workOrderId: wo.id, action: "milestone_release", amountMinor: m.amount });
    expect(s.ok).toBe(true);

    // partial release via ledger (mirrors API route logic)
    const k1 = ledgerIdempotencyKey(["RELEASED", m.id]);
    const p1 = await post({ orgId: org.id, workOrderId: wo.id, entryType: "RELEASED", direction: "CREDIT", account: `provider:${provider.id}:payable`, amount: A(5), sourceType: "WORK_ORDER", sourceId: m.id, idempotencyKey: k1 });
    const p2 = await post({ orgId: org.id, workOrderId: wo.id, entryType: "ESCROWED", direction: "DEBIT", account: `escrow:${wo.id}`, amount: A(5), sourceType: "WORK_ORDER", sourceId: m.id, idempotencyKey: ledgerIdempotencyKey(["MILESTONE_DEBIT", m.id]) });
    await db.milestone.update({ where: { id: m.id }, data: { status: "RELEASED", releasedAt: new Date() } });
    expect(p1.replayed).toBe(false);

    // idempotent replay: same key returns replayed entry without duplicating
    const p1b = await post({ orgId: org.id, workOrderId: wo.id, entryType: "RELEASED", direction: "CREDIT", account: `provider:${provider.id}:payable`, amount: A(5), sourceType: "WORK_ORDER", sourceId: m.id, idempotencyKey: k1 });
    expect(p1b.replayed).toBe(true);
    expect(p1b.entry.id).toBe(p1.entry.id);
  });
});

describe("purchase terms integrity", () => {
  it("refuses to create a work order from a quote whose terms were tampered with", async () => {
    await buildFixture("APPROVED", "UNFUNDED");
    const quote = await db.quote.create({
      data: {
        publicId: `Q-TEST-${uniq()}`, serviceId: service.id, providerId: provider.id,
        orgId: org.id, agentId: agent.id, amount: A(10), asset: "USDC", network: "solana-devnet",
        terms: canonicalJson({ amountMinor: "1" }), termsHash: sha256(canonicalJson({ amountMinor: "10" })),
        status: "ISSUED", expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    let refused = false;
    try {
      await createWorkOrderFromQuote({ orgId: org.id, agentId: agent.id, quotePublicId: quote.publicId, actor: { kind: "AGENT", id: agent.id } });
    } catch (e) {
      refused = e instanceof AppError && e.code === "CONFLICT";
    }
    expect(refused).toBe(true);
    // the quote must stay spendable-but-unmodified: no order was created from it
    const after = await db.quote.findUnique({ where: { id: quote.id } });
    expect(after?.status).toBe("ISSUED");
  });
});

describe("invitation email binding", () => {
  it("only the invited email may redeem an invitation (case-insensitive)", () => {
    const invitation = { email: "Invited@Example.test" };
    expect(invitationBelongsToUser(invitation, { email: "invited@example.test" })).toBe(true);
    expect(invitationBelongsToUser(invitation, { email: "someone-else@example.test" })).toBe(false);
  });
});
