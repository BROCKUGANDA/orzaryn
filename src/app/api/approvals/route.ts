// ORZARYN — approval centre (Phase 3): entity-backed human approvals bound
// to the exact work-order payload hash. GET lists pending approvals (with
// legacy PENDING_APPROVAL orders that predate entities); POST decides one.
import { z } from "zod";
import { api } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { roleHas } from "@/lib/rbac";
import { decideApproval, approvalPayloadHash } from "@/lib/approval";
import { transitionWorkOrder } from "@/lib/workorder";

export const dynamic = "force-dynamic";

export const GET = api(async () => {
  const p = await requireOrgUser();
  const [approvals, pending, recentlyDecided] = await Promise.all([
    db.approval.findMany({
      where: { orgId: p.orgId, status: "PENDING" },
      include: {
        workOrder: {
          include: {
            agent: { select: { name: true } },
            provider: { select: { name: true, status: true } },
            service: { select: { title: true, category: true } },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    db.workOrder.findMany({
      where: { orgId: p.orgId, state: "PENDING_APPROVAL" },
      include: {
        agent: { select: { name: true } },
        provider: { select: { name: true, status: true } },
        service: { select: { title: true, category: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    db.workOrder.findMany({
      where: { orgId: p.orgId, approvalStatus: { in: ["APPROVED", "REJECTED"] }, state: { in: ["APPROVED", "REJECTED"] } },
      include: { agent: { select: { name: true } }, provider: { select: { name: true } }, service: { select: { title: true } } },
      orderBy: { updatedAt: "desc" },
      take: 20,
    }),
  ]);
  return ok({
    approvals: approvals.map((a) => ({ ...a, payloadHash: approvalPayloadHash(a.workOrder) })),
    pending,
    recentlyDecided,
  });
});

const decideSchema = z.object({
  approvalId: z.string().min(1),
  decision: z.enum(["APPROVED", "REJECTED"]),
  reason: z.string().max(500).optional(),
});

export const POST = api(async (ctx) => {
  const p = await requireOrgUser();
  if (!roleHas(p.role, "purchases.approve")) {
    throw new AppError("FORBIDDEN", "Missing permission purchases.approve");
  }
  const parsed = decideSchema.safeParse(await ctx.body<unknown>());
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid payload", parsed.error.flatten().fieldErrors);

  const decided = await decideApproval({
    approvalId: parsed.data.approvalId,
    actorId: p.userId,
    decision: parsed.data.decision,
    reason: parsed.data.reason,
  });
  if (!decided) throw new AppError("INTERNAL", "Approval decision lost");

  const wo = await db.workOrder.findUnique({ where: { id: decided.workOrderId } });
  if (!wo) throw new AppError("NOT_FOUND", "Work order not found");

  // Drive the state machine to match the human decision.
  const updated = await transitionWorkOrder({
    workOrderPublicId: wo.publicId,
    action: parsed.data.decision === "APPROVED" ? "approve" : "reject",
    actor: { kind: "USER", id: p.userId, role: p.role, orgId: p.orgId },
    reason: parsed.data.reason,
  });
  await audit({
    orgId: p.orgId, actorType: "USER", actorId: p.userId,
    action: `approval.${parsed.data.decision.toLowerCase()}`,
    resourceType: "approval", resourceId: decided.id,
    metadata: { workOrder: wo.publicId, payloadHash: decided.payloadHash },
    requestId: ctx.requestId,
  });
  return ok({ approval: decided, workOrder: updated });
});
