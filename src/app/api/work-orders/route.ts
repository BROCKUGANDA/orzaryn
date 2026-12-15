// ORZARYN — work orders (Stage 11, Phase 2): list + create (policy-gated).
// Phase 2: user-mode creation requires an explicit agentId and the
// purchases.propose permission — never an implicit "first ACTIVE agent".
import { z } from "zod";
import { api, idempotentGuard, idempotentStore } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { agentFromApiKey, requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { createWorkOrderFromQuote, assertAgentCanPurchase } from "@/lib/workorder";
import { roleHas } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export const GET = api(async (ctx) => {
  const p = await requireOrgUser();
  const state = ctx.req.nextUrl?.searchParams.get("state") ?? undefined;
  const workOrders = await db.workOrder.findMany({
    where: { orgId: p.orgId, ...(state ? { state } : {}) },
    include: {
      agent: { select: { name: true } },
      provider: { select: { name: true } },
      service: { select: { title: true, category: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return ok(workOrders);
});

const createSchema = z.object({
  quotePublicId: z.string().min(3),
  agentId: z.string().min(1).optional(),
});

export const POST = api(async (ctx) => {
  const b = await ctx.body<unknown>();

  // ── agent mode (MCP-adjacent programmatic purchases) ──
  if (ctx.agentKeyRaw) {
    const agent = await agentFromApiKey(ctx.agentKeyRaw);
    if (!agent || agent.kind !== "AGENT") throw new AppError("UNAUTHENTICATED", "Invalid agent key");
    await assertAgentCanPurchase(agent.agentId);
    const parsed = createSchema.safeParse(b);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", "quotePublicId required");
    const idem = await idempotentGuard(ctx, "work-orders.create", parsed.data);
    if (idem.replay && idem.previous) {
      return new Response(idem.previous.body, {
        status: idem.previous.status,
        headers: { "content-type": "application/json", "x-idempotent-replay": "true" },
      });
    }
    const result = await createWorkOrderFromQuote({
      orgId: agent.orgId,
      agentId: agent.agentId,
      quotePublicId: parsed.data.quotePublicId,
      actor: { kind: "AGENT", id: agent.agentId },
    });
    await idempotentStore(ctx, 200, { workOrder: { publicId: result.workOrder.publicId } });
    return ok(result);
  }

  // ── user mode (manual purchase by an operator on behalf of an agent) ──
  const p = await requireOrgUser();
  if (!roleHas(p.role, "purchases.propose")) {
    throw new AppError("FORBIDDEN", "Missing permission purchases.propose");
  }
  const parsed = createSchema.safeParse(b);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "quotePublicId required");
  if (!parsed.data.agentId) {
    throw new AppError("VALIDATION_ERROR", "agentId is required: purchases must name the agent they act for");
  }
  const agent = await db.agent.findFirst({ where: { id: parsed.data.agentId, orgId: p.orgId } });
  if (!agent) throw new AppError("NOT_FOUND", "Agent not found in this organisation");
  const idem = await idempotentGuard(ctx, "work-orders.create", parsed.data);
  if (idem.replay && idem.previous) {
    return new Response(idem.previous.body, {
      status: idem.previous.status,
      headers: { "content-type": "application/json", "x-idempotent-replay": "true" },
    });
  }
  const result = await createWorkOrderFromQuote({
    orgId: p.orgId,
    agentId: agent.id,
    quotePublicId: parsed.data.quotePublicId,
    actor: { kind: "USER", id: p.userId, role: p.role },
  });
  await idempotentStore(ctx, 200, { workOrder: { publicId: result.workOrder.publicId } });
  return ok(result);
});
