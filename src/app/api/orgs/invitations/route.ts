// ORZARYN — members & invitations (Stage 7, Phase 2: mailer delivery,
// member role/remove management, invitation revoke).
import { z } from "zod";
import { randomToken } from "@/lib/crypto";
import { api } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { ROLES, roleHas } from "@/lib/rbac";
import { sha256 } from "@/lib/crypto";
import { sendMail } from "@/lib/mailer";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export const GET = api(async () => {
  const p = await requireOrgUser();
  const members = await db.membership.findMany({
    where: { orgId: p.orgId },
    include: { user: { select: { id: true, email: true, name: true } } },
  });
  const invitations = await db.invitation.findMany({
    where: { orgId: p.orgId, status: "PENDING" },
  });
  const wallets = await db.walletLink.findMany({
    where: { user: { memberships: { some: { orgId: p.orgId } } } },
  });
  return ok({
    members: members.map((m) => ({ ...m.user, role: m.role, joinedAt: m.createdAt })),
    invitations: invitations.map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt })),
    walletLinks: wallets.map((w) => ({ userId: w.userId, address: w.address, verifiedAt: w.verifiedAt })),
  });
});

const inviteSchema = z.object({
  email: z.string().email(),
  role: z.enum(ROLES),
});

export const POST = api(async (ctx) => {
  const p = await requireOrgUser();
  if (!roleHas(p.role, "members.manage")) {
    throw new AppError("FORBIDDEN", "Missing permission members.manage");
  }
  const b = await ctx.body<unknown>();
  const parsed = inviteSchema.safeParse(b);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid invitation", parsed.error.flatten().fieldErrors);
  const token = randomToken(24);
  const invitation = await db.invitation.create({
    data: {
      orgId: p.orgId,
      email: parsed.data.email.toLowerCase(),
      role: parsed.data.role,
      tokenHash: sha256(token),
      invitedBy: p.userId,
      expiresAt: new Date(Date.now() + 7 * 24 * 3_600_000),
    },
  });
  // Phase 2 (KI-5): attempt real delivery via the mailer adapter. The result
  // is reported honestly — when no adapter is configured the invitee link is
  // still returned once to the inviter (in-app delivery), never faked as sent.
  const acceptUrl = `${env.APP_URL}/?view=auth&invite=${token}`;
  const mail = await sendMail({
    to: parsed.data.email,
    subject: "You've been invited to ORZARYN",
    text: `Accept your invitation (${parsed.data.role}) within 7 days:\n${acceptUrl}\nThis link is single-use.`,
  });
  await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "member.invited", resourceType: "invitation", resourceId: invitation.id, metadata: { role: parsed.data.role, mailDelivered: mail.delivered, mailAdapter: mail.adapter }, requestId: ctx.requestId });
  return ok({ invitationId: invitation.id, acceptToken: token, expiresAt: invitation.expiresAt, mailDelivered: mail.delivered, mailAdapter: mail.adapter });
});

const manageSchema = z.object({
  action: z.enum(["set_role", "remove_member", "revoke_invitation"]),
  userId: z.string().optional(),
  invitationId: z.string().optional(),
  role: z.enum(ROLES).optional(),
});

export const PATCH = api(async (ctx) => {
  const p = await requireOrgUser();
  if (!roleHas(p.role, "members.manage")) {
    throw new AppError("FORBIDDEN", "Missing permission members.manage");
  }
  const parsed = manageSchema.safeParse(await ctx.body<unknown>());
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid payload", parsed.error.flatten().fieldErrors);

  if (parsed.data.action === "revoke_invitation") {
    if (!parsed.data.invitationId) throw new AppError("VALIDATION_ERROR", "invitationId required");
    const r = await db.invitation.updateMany({
      where: { id: parsed.data.invitationId, orgId: p.orgId, status: "PENDING" },
      data: { status: "REVOKED" },
    });
    if (r.count !== 1) throw new AppError("NOT_FOUND", "Pending invitation not found");
    await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "member.invitation_revoked", resourceType: "invitation", resourceId: parsed.data.invitationId, requestId: ctx.requestId });
    return ok({ revoked: true });
  }

  if (!parsed.data.userId) throw new AppError("VALIDATION_ERROR", "userId required");
  const membership = await db.membership.findUnique({
    where: { userId_orgId: { userId: parsed.data.userId, orgId: p.orgId } },
  });
  if (!membership) throw new AppError("NOT_FOUND", "Membership not found");

  if (parsed.data.action === "set_role") {
    if (!parsed.data.role) throw new AppError("VALIDATION_ERROR", "role required");
    if (membership.userId === p.userId && membership.role === "OWNER" && parsed.data.role !== "OWNER") {
      // Last-owner protection: never demote the remaining owner via this API.
      const owners = await db.membership.count({ where: { orgId: p.orgId, role: "OWNER" } });
      if (owners <= 1) throw new AppError("CONFLICT", "Cannot demote the last OWNER of the organisation");
    }
    const updated = await db.membership.update({ where: { id: membership.id }, data: { role: parsed.data.role } });
    await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "member.role_changed", resourceType: "membership", resourceId: membership.id, metadata: { from: membership.role, to: parsed.data.role }, requestId: ctx.requestId });
    return ok(updated);
  }

  // remove_member
  if (membership.userId === p.userId) throw new AppError("CONFLICT", "You cannot remove yourself; transfer ownership first");
  if (membership.role === "OWNER") {
    const owners = await db.membership.count({ where: { orgId: p.orgId, role: "OWNER" } });
    if (owners <= 1) throw new AppError("CONFLICT", "Cannot remove the last OWNER of the organisation");
  }
  await db.membership.delete({ where: { id: membership.id } });
  await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "member.removed", resourceType: "membership", resourceId: membership.id, metadata: { role: membership.role }, requestId: ctx.requestId });
  return ok({ removed: true });
});
