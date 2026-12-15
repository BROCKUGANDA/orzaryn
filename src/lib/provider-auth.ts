// ORZARYN — provider authentication (Phase 2).
// Replaces the x-orz-provider header claim (SF-3/KI-4) with scoped, hashed,
// revocable provider API keys (prefix ozp_) — the provider-side mirror of
// agent keys. A provider principal is only ever resolved from a verified key
// (or a verified wallet challenge at issuance time), never from a bare id.
import { db } from "@/lib/db";
import { AppError } from "./errors";
import { sha256 } from "./crypto";
import { randomBytes } from "node:crypto";

export const PROVIDER_KEY_PREFIX = "ozp_";
export const PROVIDER_SCOPES = ["evidence:submit", "order:accept", "order:read"] as const;
export type ProviderScope = (typeof PROVIDER_SCOPES)[number];

export interface ProviderPrincipal {
  kind: "PROVIDER";
  providerId: string;
  name: string;
  status: string;
  scopes: ProviderScope[];
}

export function providerKeyId(): string {
  return `ozp_${randomBytes(8).toString("hex")}`;
}

export function providerKeySecret(): string {
  return `ozps_${randomBytes(24).toString("base64url")}`;
}

function hashSecret(secret: string): string {
  return sha256(secret);
}

function parseScopes(raw: string): ProviderScope[] {
  return raw.split(",").map((s) => s.trim()).filter((s): s is ProviderScope =>
    (PROVIDER_SCOPES as readonly string[]).includes(s),
  );
}

/** Issue a scoped provider key. The raw secret is returned exactly once. */
export async function issueProviderKey(input: {
  providerId: string;
  scopes?: ProviderScope[];
  label?: string;
  expiresAt?: Date;
}) {
  const provider = await db.provider.findUnique({ where: { id: input.providerId } });
  if (!provider) throw new AppError("NOT_FOUND", "Provider not found");
  const keyId = providerKeyId();
  const secret = providerKeySecret();
  const scopes = input.scopes?.length ? input.scopes : [...PROVIDER_SCOPES];
  const record = await db.providerKey.create({
    data: {
      providerId: provider.id,
      keyId,
      secretHash: hashSecret(secret),
      status: "ACTIVE",
      scopes: scopes.join(","),
      label: input.label ?? null,
      expiresAt: input.expiresAt ?? null,
    },
  });
  return { id: record.id, keyId, secret: `${keyId}.${secret}`, scopes };
}

/** Resolve `<keyId>.<secret>` to a provider principal. Timing-safe-ish compare
 *  via hashed equality (same posture as agent keys); rejects revoked/expired. */
export async function providerFromApiKey(rawKey: string | null): Promise<ProviderPrincipal | null> {
  if (!rawKey || !rawKey.startsWith(PROVIDER_KEY_PREFIX)) return null;
  const dot = rawKey.indexOf(".");
  if (dot < 0) return null;
  const keyId = rawKey.slice(0, dot);
  const secret = rawKey.slice(dot + 1);
  const record = await db.providerKey.findUnique({ where: { keyId }, include: { provider: true } });
  if (!record || record.status !== "ACTIVE") return null;
  if (record.expiresAt && record.expiresAt.getTime() < Date.now()) return null;
  if (hashSecret(secret) !== record.secretHash) return null;
  await db.providerKey.update({ where: { id: record.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  return {
    kind: "PROVIDER",
    providerId: record.providerId,
    name: record.provider.name,
    status: record.provider.status,
    scopes: parseScopes(record.scopes),
  };
}

export function requireProviderScope(p: ProviderPrincipal, scope: ProviderScope): void {
  if (!p.scopes.includes(scope)) {
    throw new AppError("FORBIDDEN", `Provider key lacks scope ${scope}`);
  }
  if (p.status !== "APPROVED") {
    throw new AppError("PROVIDER_NOT_APPROVED", "Provider is not approved");
  }
}
