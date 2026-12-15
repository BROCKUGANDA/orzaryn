// ORZARYN — provider API keys (Phase 2). Scoped, hashed, revocable.
// Issuance/revocation require platform-operator authority (SF-8 posture:
// tenant admins do not mint provider credentials).
import { z } from "zod";
import { api } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { requirePlatformOperator } from "@/lib/operator";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { issueProviderKey, PROVIDER_SCOPES, type ProviderScope } from "@/lib/provider-auth";

export const dynamic = "force-dynamic";

export const GET = api(async (ctx) => {
  await requireOrgUser();
  const id = ctx.req.nextUrl?.pathname?.split("/")[3] ?? "";
  const provider = await db.provider.findUnique({ where: { id } });
  if (!provider) throw new AppError("NOT_FOUND", "Provider not found");
  const keys = await db.providerKey.findMany({
    where: { providerId: id },
    select: { keyId: true, status: true, scopes: true, label: true, expiresAt: true, lastUsedAt: true, createdAt: true, revokedAt: true },
    orderBy: { createdAt: "desc" },
  });
  return ok(keys);
});

const issueSchema = z.object({
  scopes: z.array(z.enum(PROVIDER_SCOPES)).optional(),
  label: z.string().max(80).optional(),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

export const POST = api(async (ctx) => {
  const p = await requireOrgUser();
  requirePlatformOperator(p);
  const id = ctx.req.nextUrl?.pathname?.split("/")[3] ?? "";
  const parsed = issueSchema.safeParse(await ctx.body<unknown>().catch(() => ({})));
  const data = parsed.success ? parsed.data : {};
  const issued = await issueProviderKey({
    providerId: id,
    scopes: data.scopes as ProviderScope[] | undefined,
    label: data.label,
    expiresAt: data.expiresInDays ? new Date(Date.now() + data.expiresInDays * 86_400_000) : undefined,
  });
  await audit({
    orgId: p.orgId, actorType: "USER", actorId: p.userId,
    action: "provider.key.issued", resourceType: "provider_key", resourceId: issued.keyId,
    metadata: { providerId: id, scopes: issued.scopes }, requestId: ctx.requestId,
  });
  // Secret shown exactly once.
  return ok({ keyId: issued.keyId, secret: issued.secret, fullKey: issued.secret, scopes: issued.scopes });
});

const revokeSchema = z.object({ action: z.literal("revoke"), keyId: z.string().min(1) });

export const PATCH = api(async (ctx) => {
  const p = await requireOrgUser();
  requirePlatformOperator(p);
  const id = ctx.req.nextUrl?.pathname?.split("/")[3] ?? "";
  const parsed = revokeSchema.safeParse(await ctx.body<unknown>());
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid payload", parsed.error.flatten().fieldErrors);
  const updated = await db.providerKey.updateMany({
    where: { keyId: parsed.data.keyId, providerId: id, status: "ACTIVE" },
    data: { status: "REVOKED", revokedAt: new Date() },
  });
  if (updated.count !== 1) throw new AppError("NOT_FOUND", "Active provider key not found");
  await audit({ orgId: p.orgId, actorType: "USER", actorId: p.userId, action: "provider.key.revoked", resourceType: "provider_key", resourceId: parsed.data.keyId, requestId: ctx.requestId });
  return ok({ revoked: true, keyId: parsed.data.keyId });
});
