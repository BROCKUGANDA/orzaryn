// ORZARYN sample agent (Release A developer quickstart).
//
// Walks the complete agent-side loop against a running ORZARYN server using
// only the MCP tool surface (no internal imports, no database access):
//
//   discover → details → quote → proposal → budget → order → receipt
//
// Usage (the agent key is printed once by `bun scripts/seed.ts` or issued in
// the Agents view):
//
//   ORZ_BASE_URL=http://localhost:3100 ORZ_AGENT_KEY=ozk_<id>.<secret> \
//     bun examples/sample-agent/sample-agent.ts
//
// DEVNET/DEMO ONLY: settlement in this environment is ledger-only.

const BASE = process.env.ORZ_BASE_URL ?? "http://localhost:3000";
const KEY = process.env.ORZ_AGENT_KEY;
if (!KEY) {
  console.error("ORZ_AGENT_KEY is required (format ozk_<id>.<secret>).");
  process.exit(1);
}

interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
}

async function tool<T>(name: string, input: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`${BASE}/api/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-orz-key": KEY! },
    body: JSON.stringify({ tool: name, input }),
  });
  const body = (await res.json()) as Envelope<T>;
  if (!body.ok) {
    throw new Error(`${name} → ${res.status} ${body.error?.code}: ${body.error?.message}`);
  }
  return body.data as T;
}

const step = (n: number, msg: string) => console.log(`[${String(n).padStart(2, "0")}] ${msg}`);

async function main() {
  const services = await tool<{ services: { id: string; title: string; provider: string }[] }>("discover_services");
  step(1, `Discovered ${services.services.length} permitted service(s)`);
  if (services.services.length === 0) throw new Error("No services permitted by the active mandate");
  const chosen = services.services[0];

  const details = await tool<{ title: string; provider: string; acceptanceTerms: string }>("get_service_details", { serviceId: chosen.id });
  step(2, `Service details: ${details.title} by ${details.provider}`);

  const quote = await tool<{ quoteId: string; amountMinor: string; termsHash: string; expiresAt: string }>("request_quote", { serviceId: chosen.id });
  step(3, `Quote ${quote.quoteId}: ${quote.amountMinor} minor units, terms ${quote.termsHash.slice(0, 16)}…`);

  const budget = await tool<{ availableMinor: string; reservedMinor: string }>("get_budget_status");
  step(4, `Budget before purchase: available=${budget.availableMinor} reserved=${budget.reservedMinor}`);

  const proposal = await tool<{ workOrderId: string; state: string; decision: string; reasonCodes: string[] }>("submit_proposal", { quotePublicId: quote.quoteId });
  step(5, `Proposal → ${proposal.decision} (${proposal.reasonCodes.join(", ")}), order ${proposal.workOrderId} is ${proposal.state}`);

  const order = await tool<{ publicId: string; state: string; approvalStatus: string }>("get_work_order", { publicId: proposal.workOrderId });
  step(6, `Order ${order.publicId}: state=${order.state} approval=${order.approvalStatus}`);

  const receipt = await tool<{ settlementState: string; receipts: unknown[] }>("get_settlement_receipt", { publicId: proposal.workOrderId });
  step(7, `Settlement: ${receipt.settlementState} (${receipt.receipts.length} receipt(s))`);

  if (order.approvalStatus === "PENDING") {
    await tool("request_approval", { publicId: order.publicId, note: "Sample agent requests human approval" });
    step(8, "Approval requested — a human decides in the Approval Centre; the agent cannot approve itself");
  }
  console.log("\nDone. Every step above went through authenticated MCP tools and deterministic policy.");
}

main().catch((e) => {
  console.error("Sample agent failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
