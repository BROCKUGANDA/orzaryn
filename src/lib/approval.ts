// ORZARYN — human approval entities (Phase 3).
// An approval is bound to the exact canonical payload hash of the work order
// at request time. Any material change (amount, provider, terms hash, …)
// invalidates it and requires a fresh decision. Maker-checker: the requester
// cannot be the sole approver where SoD applies (org OWNER decides policy;
// the engine enforces creator ≠ approver by default).
import { db } from "@/lib/db";
import { AppError } from "./errors";
import { canonicalJson, sha256 } from "./crypto";

export function approvalPayloadHash(wo: {
  publicId: string; amount: bigint; asset: string; network: string;
  providerId: string; serviceId: string; termsHash: string; agentId: string;
}): string {
  return sha256(canonicalJson({
    publicId: wo.publicId,
    amount: wo.amount.toString(),
    asset: wo.asset,
    network: wo.network,
    providerId: wo.providerId,
    serviceId: wo.serviceId,
    termsHash: wo.termsHash,
    agentId: wo.agentId,
  }));
}

const APPROVAL_TTL_MS = 48 * 3_600_000;

/** Create (or supersede) a pending approval for a work order. */
export async function requestApproval(input: {
  workOrderId: string;
  orgId: string;
  requestedByType: string;
  requestedBy: string;
}) {
  const wo = await db.workOrder.findUnique({ where: { id: input.workOrderId } });
  if (!wo) throw new AppError("NOT_FOUND", "Work order not found");
  const payloadHash = approvalPayloadHash(wo);
  // Supersede any older pending approvals for this order.
  await db.approval.updateMany({
    where: { workOrderId: wo.id, status: "PENDING" },
    data: { status: "SUPERSEDED" },
  });
  const approval = await db.approval.create({
    data: {
      workOrderId: wo.id,
      orgId: input.orgId,
      requestedByType: input.requestedByType,
      requestedBy: input.requestedBy,
      payloadHash,
      status: "PENDING",
      expiresAt: new Date(Date.now() + APPROVAL_TTL_MS),
    },
  });
  await db.approvalActor.create({
    data: {
      approvalId: approval.id,
      actorType: input.requestedByType,
      actorId: input.requestedBy,
      action: "REQUESTED",
      payloadHash,
    },
  });
  return approval;
}

/**
 * Decide a pending approval. Enforces: still PENDING, not expired, payload
 * hash unchanged, and maker-checker (decider ≠ requester). First valid
 * decision wins; concurrent second decisions get CONFLICT.
 */
export async function decideApproval(input: {
  approvalId: string;
  actorId: string;
  decision: "APPROVED" | "REJECTED";
  reason?: string;
}) {
  const approval = await db.approval.findUnique({
    where: { id: input.approvalId },
    include: { workOrder: true },
  });
  if (!approval) throw new AppError("NOT_FOUND", "Approval not found");
  if (approval.status !== "PENDING") {
    throw new AppError("CONFLICT", `Approval already ${approval.status.toLowerCase()}`);
  }
  if (approval.expiresAt.getTime() < Date.now()) {
    await db.approval.update({ where: { id: approval.id }, data: { status: "EXPIRED" } });
    throw new AppError("CONFLICT", "Approval has expired; request a new one");
  }
  const currentHash = approvalPayloadHash(approval.workOrder);
  if (currentHash !== approval.payloadHash) {
    await db.approval.update({ where: { id: approval.id }, data: { status: "SUPERSEDED" } });
    throw new AppError("CONFLICT", "Work order terms changed since this approval was requested; a fresh approval is required");
  }
  if (approval.requestedBy === input.actorId) {
    throw new AppError("FORBIDDEN", "Maker-checker: the requester cannot approve their own request");
  }
  if (input.decision === "REJECTED" && !input.reason?.trim()) {
    throw new AppError("VALIDATION_ERROR", "A reason is required to reject an approval");
  }
  const decided = await db.approval.updateMany({
    where: { id: approval.id, status: "PENDING" },
    data: {
      status: input.decision,
      decidedBy: input.actorId,
      decidedAt: new Date(),
      decisionReason: input.reason ?? null,
    },
  });
  if (decided.count !== 1) throw new AppError("CONFLICT", "Approval was concurrently decided");
  await db.approvalActor.create({
    data: {
      approvalId: approval.id,
      actorType: "USER",
      actorId: input.actorId,
      action: input.decision,
      payloadHash: approval.payloadHash,
      reason: input.reason ?? null,
    },
  });
  return db.approval.findUnique({ where: { id: approval.id } });
}
