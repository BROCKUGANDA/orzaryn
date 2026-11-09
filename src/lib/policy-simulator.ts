// ORZARYN — Policy simulator (P0 E2E)
// Wraps evaluatePolicy to quote a purchase WITHOUT reserving budget or creating
// a work order. Returns decision + checks + projected mandate balances.
import { db } from "@/lib/db";
import { evaluatePolicy, type PolicyResult } from "./policy";

export interface SimulatorInput {
  agentId: string;
  mandateId: string;
  providerId: string;
  serviceId: string;
  amountMinor: bigint;
}

export interface SimulatorOutput {
  decision: PolicyResult["decision"];
  reasonCodes: PolicyResult["reasonCodes"];
  checks: PolicyResult["checks"];
  projected: {
    availableBudgetAfter: bigint;
    reservedAfter: bigint;
    spentAfter: bigint;
  };
  fees: {
    feeBps: number;
    feeMinor: bigint;
    netMinor: bigint;
  };
  rehearsal: "SIMULATED_NO_RESERVE";
}

export async function simulatePolicy(input: SimulatorInput): Promise<SimulatorOutput> {
  // Load live records to build the policy input (org-scoped by caller).
  const [agent, mandate, provider, service] = await Promise.all([
    db.agent.findUnique({ where: { id: input.agentId } }),
    db.mandate.findUnique({ where: { id: input.mandateId } }),
    db.provider.findUnique({ where: { id: input.providerId } }),
    db.service.findUnique({ where: { id: input.serviceId } }),
  ]);
  if (!agent || !mandate || !provider || !service) {
    // Return a DENY-style rehearsal rather than throwing, so the caller can
    // inspect checks without leaking which lookup failed.
    return {
      decision: "DENY",
      reasonCodes: ["VALIDATION_ERROR"],
      checks: [{ code: "VALIDATION_ERROR", passed: false, detail: "Agent, mandate, provider or service not found" }],
      projected: { availableBudgetAfter: 0n, reservedAfter: 0n, spentAfter: 0n },
      fees: { feeBps: 0, feeMinor: 0n, netMinor: input.amountMinor },
      rehearsal: "SIMULATED_NO_RESERVE",
    };
  }

  const result = await evaluatePolicy({
    agentId: input.agentId,
    mandateId: input.mandateId,
    providerId: input.providerId,
    serviceId: input.serviceId,
    serviceCategory: service.category,
    serviceStatus: service.status,
    providerStatus: provider.status,
    asset: mandate.asset,
    network: mandate.network,
    amountMinor: input.amountMinor,
  });

  const { env } = await import("./env");
  const feeBps = env.PLATFORM_FEE_BPS;
  const feeMinor = (input.amountMinor * BigInt(feeBps)) / 10000n;
  const netMinor = input.amountMinor - feeMinor;

  // Projection is purely arithmetic — NO reservation is made.
  const projected = {
    availableBudgetAfter: mandate.availableBudget - input.amountMinor,
    reservedAfter: mandate.reservedTotal + input.amountMinor,
    spentAfter: mandate.spentTotal,
  };

  return {
    decision: result.decision,
    reasonCodes: result.reasonCodes,
    checks: result.checks,
    projected,
    fees: { feeBps, feeMinor, netMinor },
    rehearsal: "SIMULATED_NO_RESERVE",
  };
}
