// ORZARYN — agent API keys (Stage 8/16, Phase 2: per-key revoke/rotate, expiry).
// Secret shown ONCE; only hash stored.
import { z } from "zod";
import { api } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { apiKeyId, apiKeySecret } from "@/lib/ids";
import { sha256 } from "@/lib/crypto";
import { roleHas } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export const GET = api(async (ctx) => {
  const p = await requireOrgUser();
  const agentId = ctx.req.nextUrl?.pathname?.split("/")[3] ?? "";
  const agent = await db.agent.findFirst({ where: { id: agentId, orgId: p.orgId } });
  if (!agent) throw new AppError("NOT_FOUND", "Agent not found");
  const keys = await db.apiKey.findMany({
    where: { agentId },
    select: { keyId: true, status: true, scopes: true, label: true, expiresAt: true, lastUsedAt: true, createdAt: true, revokedAt: true },
  });
  return ok(keys);
});

const issueSchema = z.object({
  scopes: z.string().max(300).optional(),
  label: z.string().max(80).optional(),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

export const POST = api(async (ctx) => {
  const p = await requireOrgUser();
  if (!roleHas(p.role, "agents.manage")) {
    throw new AppError("FORBIDDEN", "Missing permission agents.manage");
  }
  const agentId = ctx.req.nextUrl?.pathname?.split("/")[3] ?? "";
  const agent = await db.agent.findFirst({ where: { id: agentId, orgId: p.orgId } });
  if (!agent) throw new AppError("NOT_FOUND", "Agent not found");
  if (agent.status === "REVOKED") throw new AppError("AGENT_REVOKED", "Cannot issue keys for a revoked agent");

  const parsed = issueSchema.safeParse(await ctx.body<unknown>().catch(() => ({})));
  const data = parsed.success ? parsed.data : {};
  const keyId = apiKeyId();
  const secret = apiKeySecret();
  await db.apiKey.create({
    data: {
      agentId,
      keyId,
      secretHash: sha256(secret),
      status: "ACTIVE",
      scopes: data.scopes ?? "agent",
      label: data.label ?? null,
      expiresAt: data.expiresInDays ? new Date(Date.now() + data.expiresInDays * 86_400_000) : null,
    },
  });
  await audit({
    orgId: p.orgId, actorType: "USER", actorId: p.userId,
    action: "agent.key.issued", resourceType: "api_key", resourceId: keyId, requestId: ctx.requestId,
  });
  // The full key (keyId.secret) is displayed exactly once — hash-only storage server-side.
  return ok({ keyId, secret, fullKey: `${keyId}.${secret}` });
});

const manageSchema = z.object({
  action: z.enum(["revoke", "rotate"]),
  keyId: z.string().min(1),
});

export const PATCH = api(async (ctx) => {
  const p = await requireOrgUser();
  if (!roleHas(p.role, "agents.manage")) {
    throw new AppError("FORBIDDEN", "Missing permission agents.manage");
  }
  const agentId = ctx.req.nextUrl?.pathname?.split("/")[3] ?? "";
  const agent = await db.agent.findFirst({ where: { id: agentId, orgId: p.orgId } });
  if (!agent) throw new AppError("NOT_FOUND", "Agent not found");
  const parsed = manageSchema.safeParse(await ctx.body<unknown>());
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid payload", parsed.error.flatten().fieldErrors);

  const key = await db.apiKey.findFirst({ where: { keyId: parsed.data.keyId, agentId } });
  if (!key) throw new AppError("NOT_FOUND", "API key not found for this agent");

  if (parsed.data.action === "revoke") {
    await db.apiKey.update({ where: { id: key.id }, data: { status: "REVOKED", revokedAt: new Date() } });
    await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "agent.key.revoked", resourceType: "api_key", resourceId: key.keyId, requestId: ctx.requestId });
    return ok({ revoked: true, keyId: key.keyId });
  }

  // rotate: revoke the old key, issue a fresh secret (shown once).
  await db.apiKey.update({ where: { id: key.id }, data: { status: "REVOKED", revokedAt: new Date() } });
  const newKeyId = apiKeyId();
  const secret = apiKeySecret();
  await db.apiKey.create({
    data: { agentId, keyId: newKeyId, secretHash: sha256(secret), status: "ACTIVE", scopes: key.scopes, label: key.label },
  });
  await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "agent.key.rotated", resourceType: "api_key", resourceId: newKeyId, metadata: { replaced: key.keyId }, requestId: ctx.requestId });
  return ok({ keyId: newKeyId, secret, fullKey: `${newKeyId}.${secret}`, replaced: key.keyId });
});
