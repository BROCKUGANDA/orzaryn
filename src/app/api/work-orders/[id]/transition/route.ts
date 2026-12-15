// ORZARYN — work-order transitions (Stage 11): the ONLY mutation path for state.
// Server-side validation of every transition; principal attribution; illegal
// transitions rejected with INVALID_TRANSITION.
// Phase 2: provider actions authenticate with a scoped provider API key
// (x-orz-provider-key); the legacy x-orz-provider claim is deleted (SF-3).
import { z } from "zod";
import { api, idempotentGuard, idempotentStore } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { requireOrgUser, agentFromApiKey } from "@/lib/auth";
import { db } from "@/lib/db";
import { transitionWorkOrder, type WoAction, type Actor } from "@/lib/workorder";
import { audit } from "@/lib/audit";
import { providerFromApiKey, requireProviderScope } from "@/lib/provider-auth";

export const dynamic = "force-dynamic";

const schema = z.object({
  action: z.enum([
    "approve", "reject", "cancel", "fund", "accept", "deliver",
    "review_start", "review_accept", "review_reject", "request_revision",
    "open_dispute", "resolve_dispute", "refund",
  ]),
  reason: z.string().max(500).optional(),
  outcome: z.enum(["RESOLVED_PROVIDER", "RESOLVED_BUYER", "RESOLVED_SPLIT"]).optional(),
  detail: z.string().max(2000).optional(),
  splitProviderBps: z.number().int().min(0).max(10000).optional(),
});

export const POST = api(async (ctx) => {
  const publicId = ctx.req.nextUrl?.pathname?.split("/")[3] ?? "";
  const b = await ctx.body<unknown>();
  const parsed = schema.safeParse(b);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid transition payload", parsed.error.flatten().fieldErrors);

  const wo = await db.workOrder.findUnique({ where: { publicId } });
  if (!wo) throw new AppError("NOT_FOUND", "Work order not found");

  const guard = await idempotentGuard(ctx, `work-orders.transition.${parsed.data.action}`, { publicId, ...parsed.data });
  if (guard.replay && guard.previous) {
    return new Response(guard.previous.body, { status: guard.previous.status, headers: { "content-type": "application/json" } });
  }

  let actor: Actor;
  const providerKey = ctx.req.headers.get("x-orz-provider-key");
  if (providerKey) {
    const principal = await providerFromApiKey(providerKey);
    if (!principal) throw new AppError("UNAUTHENTICATED", "Invalid provider API key");
    if (principal.providerId !== wo.providerId) throw new AppError("FORBIDDEN", "Provider key does not match the work order's provider");
    if (!["accept", "deliver", "open_dispute"].includes(parsed.data.action)) {
      throw new AppError("FORBIDDEN", "Provider key is only valid for accept/deliver/open_dispute");
    }
    requireProviderScope(principal, parsed.data.action === "open_dispute" ? "order:read" : "order:accept");
    actor = { kind: "PROVIDER", id: principal.providerId };
  } else if (ctx.agentKeyRaw) {
    const agent = await agentFromApiKey(ctx.agentKeyRaw);
    if (!agent || agent.kind !== "AGENT") throw new AppError("UNAUTHENTICATED", "Invalid agent key");
    actor = { kind: "AGENT", id: agent.agentId };
  } else {
    const p = await requireOrgUser();
    actor = { kind: "USER", id: p.userId, role: p.role, orgId: p.orgId };
  }

  const updated = await transitionWorkOrder({
    workOrderPublicId: publicId,
    action: parsed.data.action as WoAction,
    actor,
    reason: parsed.data.reason,
    metadata: { detail: parsed.data.detail, splitProviderBps: parsed.data.splitProviderBps },
    outcome: parsed.data.outcome,
  });
  await audit({
    orgId: wo.orgId,
    actorType: actor.kind,
    actorId: actor.id,
    action: `workorder.${parsed.data.action}`,
    resourceType: "workorder",
    resourceId: publicId,
    metadata: { reason: parsed.data.reason, outcome: parsed.data.outcome },
    requestId: ctx.requestId,
  });
  await idempotentStore(ctx, 200, updated);
  return ok(updated);
});
