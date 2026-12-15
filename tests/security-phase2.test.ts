// Phase 2/3 regression tests: provider-key auth, lockout, pure policy,
// dispute outcomes. DB-backed (Postgres), isolated test org fixtures.
import { describe, it, expect, afterAll } from "bun:test";
import { db } from "../src/lib/db";
import { hashPassword } from "../src/lib/crypto";
import { loginUser, signUpUser } from "../src/lib/auth";
import { issueProviderKey, providerFromApiKey, requireProviderScope } from "../src/lib/provider-auth";
import { evaluatePolicyPure, type PolicyInputs, type PolicyInput } from "../src/lib/policy";
import { randomBytes } from "node:crypto";

const suffix = randomBytes(4).toString("hex");
const createdUserIds: string[] = [];
const createdProviderIds: string[] = [];

afterAll(async () => {
  for (const id of createdProviderIds) {
    await db.providerKey.deleteMany({ where: { providerId: id } }).catch(() => {});
    await db.provider.delete({ where: { id } }).catch(() => {});
  }
  for (const id of createdUserIds) {
    await db.session.deleteMany({ where: { userId: id } }).catch(() => {});
    await db.user.delete({ where: { id } }).catch(() => {});
  }
  await db.$disconnect();
});

describe("provider API keys (SF-3 fix)", () => {
  it("issues a scoped key, resolves it, and rejects wrong secrets", async () => {
    const provider = await db.provider.create({
      data: {
        name: `Phase2 Provider ${suffix}`,
        status: "APPROVED",
        walletAddress: "11111111111111111111111111111111",
        contactEmail: "p@test.local",
      },
    });
    createdProviderIds.push(provider.id);
    const issued = await issueProviderKey({ providerId: provider.id, scopes: ["evidence:submit"] });
    expect(issued.keyId.startsWith("ozp_")).toBe(true);

    const principal = await providerFromApiKey(issued.secret);
    expect(principal?.providerId).toBe(provider.id);
    expect(principal?.scopes).toContain("evidence:submit");
    expect(() => requireProviderScope(principal!, "evidence:submit")).not.toThrow();
    expect(() => requireProviderScope(principal!, "order:accept")).toThrow();

    const wrong = await providerFromApiKey(`${issued.keyId}.ozps_wrongsecret`);
    expect(wrong).toBeNull();

    // Revoked key must not resolve.
    await db.providerKey.updateMany({ where: { providerId: provider.id }, data: { status: "REVOKED" } });
    expect(await providerFromApiKey(issued.secret)).toBeNull();
  });

  it("expired keys do not resolve", async () => {
    const provider = await db.provider.create({
      data: {
        name: `Phase2 Expired ${suffix}`,
        status: "APPROVED",
        walletAddress: "11111111111111111111111111111112",
        contactEmail: "e@test.local",
      },
    });
    createdProviderIds.push(provider.id);
    const issued = await issueProviderKey({ providerId: provider.id, expiresAt: new Date(Date.now() - 1000) });
    expect(await providerFromApiKey(issued.secret)).toBeNull();
  });
});

describe("login lockout (Phase 2)", () => {
  it("locks after repeated failures and rejects stealth signup duplicates", async () => {
    const email = `lockout-${suffix}@test.local`;
    const user = await signUpUser({ email, name: "Lock Test", password: "CorrectHorse1!" });
    createdUserIds.push(user.id);

    // Stealth: signing up again with the same email must not throw CONFLICT.
    const dup = await signUpUser({ email, name: "Lock Test", password: "CorrectHorse1!" });
    expect((dup as { _stealth?: boolean })._stealth).toBe(true);

    for (let i = 0; i < 5; i++) {
      await expect(loginUser({ email, password: "WrongPassphrase1" })).rejects.toThrow();
    }
    const locked = await db.user.findUnique({ where: { id: user.id } });
    expect(locked?.status).toBe("LOCKED");
    // Even the correct password is rejected while locked.
    await expect(loginUser({ email, password: "CorrectHorse1!" })).rejects.toThrow();
  });
});

describe("pure policy engine (Phase 3)", () => {
  const baseInput: PolicyInput = {
    agentId: "agent-1", mandateId: "mandate-1", providerId: "prov-1", serviceId: "svc-1",
    serviceCategory: "DATA", serviceStatus: "LISTED", providerStatus: "APPROVED",
    asset: "USDC", network: "solana-devnet", amountMinor: 100n * 10n ** 6n,
  };
  const baseCtx = (): PolicyInputs => ({
    systemPaused: false,
    agentStatus: "ACTIVE",
    orgStatus: "ACTIVE",
    mandate: {
      id: "mandate-1", agentId: "agent-1", version: 2, status: "ACTIVE",
      validUntil: new Date(Date.now() + 86_400_000),
      asset: "USDC", network: "solana-devnet",
      perPurchaseLimit: 250n * 10n ** 6n, dailyLimit: 1000n * 10n ** 6n,
      weeklyLimit: 4000n * 10n ** 6n, monthlyLimit: 10000n * 10n ** 6n,
      availableBudget: 20000n * 10n ** 6n,
      providerAllowlist: [], serviceCategories: [],
      approvalThreshold: 500n * 10n ** 6n, maxConcurrent: 5, maxPerHour: 10,
    },
    spend: { daily: 0n, weekly: 0n, monthly: 0n },
    activeCount: 0, hourlyCount: 0, now: new Date(),
  });

  it("approves within mandate, requires approval at threshold, denies above limits", () => {
    const ok = evaluatePolicyPure(baseInput, baseCtx());
    expect(ok.decision).toBe("APPROVE");
    expect(ok.decisionHash.length).toBe(64);

    const atThreshold = evaluatePolicyPure({ ...baseInput, amountMinor: 500n * 10n ** 6n }, baseCtx());
    // 500 > per-purchase 250 first → DENY wins over REQUIRE_APPROVAL.
    expect(atThreshold.decision).toBe("DENY");

    const big = evaluatePolicyPure({ ...baseInput, amountMinor: 200n * 10n ** 6n }, { ...baseCtx(), mandate: { ...baseCtx().mandate!, approvalThreshold: 150n * 10n ** 6n } });
    expect(big.decision).toBe("REQUIRE_APPROVAL");
    expect(big.reasonCodes).toContain("AMOUNT_REQUIRES_APPROVAL");
  });

  it("denies with stable reason codes for expired mandate and stale version", () => {
    const expired = baseCtx();
    expired.mandate!.validUntil = new Date(Date.now() - 1000);
    const r1 = evaluatePolicyPure(baseInput, expired);
    expect(r1.decision).toBe("DENY");
    expect(r1.reasonCodes).toContain("MANDATE_EXPIRED");

    const stale = evaluatePolicyPure(baseInput, { ...baseCtx(), expectedMandateVersion: 1 });
    expect(stale.decision).toBe("DENY");
    expect(stale.reasonCodes).toContain("MANDATE_STALE_VERSION");
  });

  it("is deterministic: identical inputs yield identical hashes", () => {
    const a = evaluatePolicyPure(baseInput, baseCtx());
    const b = evaluatePolicyPure(baseInput, baseCtx());
    expect(a.decisionHash).toBe(b.decisionHash);
  });
});
