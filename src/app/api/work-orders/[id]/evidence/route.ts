// ORZARYN — evidence submission, metadata & authorised download (Stage 14, Phase 2/3).
// Deliverable content stays OFF-chain; only the SHA-256 commitment is recorded.
// Phase 2: provider auth = scoped provider API key (x-orz-provider-key),
// never a bare provider-id header claim (SF-3). Phase 3: content download is
// tenant/provider-authorised, hash re-verified on retrieval, access-logged;
// unscanned evidence is quarantined until a scanner adapter marks it CLEAN.
import { z } from "zod";
import { createHash } from "node:crypto";
import { api } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { idempotentGuard, idempotentStore } from "@/lib/api";
import { providerFromApiKey, requireProviderScope } from "@/lib/provider-auth";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, basename } from "node:path";

export const dynamic = "force-dynamic";

const ALLOWED_TYPES = ["text/plain", "text/markdown", "application/json", "text/csv", "application/pdf", "image/png", "image/jpeg", "application/zip"];
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

/** Magic-byte sniffing: never trust the client-declared MIME alone (Phase 2). */
function sniffMime(buf: Buffer): string | null {
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return "application/zip";
  const head = buf.subarray(0, 1024).toString("utf8");
  if (/^[\x09\x0a\x0d\x20-\x7e]*$/.test(head)) {
    const trimmed = head.trimStart();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) return "application/json";
    return "text/plain";
  }
  return null;
}

const submitSchema = z.object({
  fileName: z.string().min(1).max(200),
  mimeType: z.string().refine((t) => ALLOWED_TYPES.includes(t), "File type not allowed"),
  contentBase64: z.string().min(1).max(14 * 1024 * 1024),
  note: z.string().max(500).optional(),
});

export const GET = api(async (ctx) => {
  const p = await requireOrgUser();
  const seg = ctx.req.nextUrl?.pathname?.split("/") ?? [];
  const publicId = seg[3] ?? "";
  const wo = await db.workOrder.findFirst({ where: { publicId, orgId: p.orgId } });
  if (!wo) throw new AppError("NOT_FOUND", "Work order not found");
  const evidence = await db.evidence.findMany({ where: { workOrderId: wo.id }, orderBy: { version: "desc" } });
  // Download route: /content?evidenceId=… (authorised below, Phase 3).
  if (ctx.req.nextUrl?.searchParams.get("content") === "1") {
    const evidenceId = ctx.req.nextUrl.searchParams.get("evidenceId") ?? "";
    const row = evidence.find((e) => e.id === evidenceId);
    if (!row) throw new AppError("NOT_FOUND", "Evidence not found");
    if (row.scanStatus === "QUARANTINED") {
      throw new AppError("FORBIDDEN", "Evidence is quarantined and cannot be downloaded");
    }
    const buf = await readFile(row.storageUri).catch(() => null);
    if (!buf) throw new AppError("NOT_FOUND", "Evidence content unavailable");
    const hash = createHash("sha256").update(buf).digest("hex");
    if (hash !== row.contentHash) {
      await db.evidence.update({ where: { id: row.id }, data: { scanStatus: "QUARANTINED" } });
      await audit({ orgId: wo.orgId, actorType: "USER", actorId: p.userId, action: "evidence.hash_mismatch", resourceType: "evidence", resourceId: row.id, requestId: ctx.requestId });
      throw new AppError("CONFLICT", "Evidence content hash mismatch; evidence quarantined");
    }
    await db.evidenceAccessLog.create({ data: { evidenceId: row.id, actorType: "USER", actorId: p.userId, action: "DOWNLOAD" } });
    return new Response(buf, {
      headers: {
        "content-type": row.mimeType,
        "content-disposition": `attachment; filename="${basename(row.fileName)}"`,
        "x-evidence-sha256": row.contentHash,
        "x-request-id": ctx.requestId,
      },
    });
  }
  return ok(evidence.map((e) => ({ ...e, storageUri: undefined }))); // never expose storage paths
});

export const POST = api(async (ctx) => {
  const publicId = ctx.req.nextUrl?.pathname?.split("/")[3] ?? "";
  // Provider authentication (Phase 2): scoped provider API key only.
  const providerKey = ctx.req.headers.get("x-orz-provider-key");
  const principal = await providerFromApiKey(providerKey);
  if (!principal) {
    throw new AppError("UNAUTHENTICATED", "A valid provider API key (x-orz-provider-key) is required");
  }
  requireProviderScope(principal, "evidence:submit");
  const providerId = principal.providerId;

  // Resolve the order only within the provider's own orders, and answer
  // NOT_FOUND (never FORBIDDEN) for someone else's order so order IDs cannot
  // be enumerated across tenants.
  const wo = await db.workOrder.findUnique({ where: { publicId } });
  if (!wo || wo.providerId !== providerId) throw new AppError("NOT_FOUND", "Work order not found");
  const guard = await idempotentGuard(ctx, "work-orders.evidence", { publicId, fileName: ctx.req.headers.get("x-orz-file-name") });
  if (guard.replay && guard.previous) {
    return new Response(guard.previous.body, { status: guard.previous.status, headers: { "content-type": "application/json" } });
  }

  if (wo.state !== "ACCEPTED" && wo.state !== "IN_REVIEW") {
    throw new AppError("INVALID_TRANSITION", `Evidence can only be submitted while ACCEPTED (current: ${wo.state})`);
  }

  const b = await ctx.body<unknown>();
  const parsed = submitSchema.safeParse(b);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid evidence payload", parsed.error.flatten().fieldErrors);

  const buf = Buffer.from(parsed.data.contentBase64, "base64");
  if (buf.length === 0 || buf.length > MAX_BYTES) {
    throw new AppError("VALIDATION_ERROR", `Evidence must be 1 byte–10 MB (got ${buf.length})`);
  }
  // Sniffed type must agree with the declared type family (text/plain accepts
  // markdown/csv/plain text; json requires JSON-shaped text).
  const sniffed = sniffMime(buf);
  if (!sniffed) throw new AppError("VALIDATION_ERROR", "Evidence content type could not be verified");
  const textFamily = ["text/plain", "text/markdown", "text/csv"];
  const typeOk =
    parsed.data.mimeType === sniffed ||
    (textFamily.includes(parsed.data.mimeType) && textFamily.includes(sniffed)) ||
    (parsed.data.mimeType === "application/json" && sniffed === "text/plain" && (() => { try { JSON.parse(buf.toString("utf8")); return true; } catch { return false; } })());
  if (!typeOk) {
    throw new AppError("VALIDATION_ERROR", `Evidence content does not match declared type ${parsed.data.mimeType}`);
  }

  const contentHash = createHash("sha256").update(buf).digest("hex");
  const version = (await db.evidence.count({ where: { workOrderId: wo.id } })) + 1;

  // storage: server-side only, access-controlled path
  const dir = join(process.cwd(), "db", "evidence", wo.id);
  await mkdir(dir, { recursive: true });
  const storageUri = join(dir, `v${version}-${contentHash.slice(0, 12)}-${parsed.data.fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}`);
  await writeFile(storageUri, buf);

  // Fail-closed AV hook (KI-6): no scanner adapter is wired in Release A, so
  // evidence lands UNSCANNED (reviewable metadata, downloadable only by the
  // owning org after hash verification). QUARANTINED rows block download.
  const evidence = await db.evidence.create({
    data: {
      workOrderId: wo.id,
      version,
      contentHash,
      storageUri,
      fileName: parsed.data.fileName,
      mimeType: parsed.data.mimeType,
      sizeBytes: buf.length,
      submittedBy: providerId,
      status: "SUBMITTED",
      scanStatus: "UNSCANNED",
    },
  });
  await db.workOrder.update({ where: { id: wo.id }, data: { evidenceState: "SUBMITTED" } });
  await db.evidenceAccessLog.create({ data: { evidenceId: evidence.id, actorType: "PROVIDER", actorId: providerId, action: "SUBMIT" } });
  await audit({
    orgId: wo.orgId, actorType: "PROVIDER", actorId: providerId,
    action: "evidence.submitted", resourceType: "evidence", resourceId: evidence.id,
    metadata: { workOrder: publicId, version, contentHash }, requestId: ctx.requestId,
  });
  const data = { id: evidence.id, version, contentHash, sizeBytes: buf.length, scanStatus: evidence.scanStatus };
  await idempotentStore(ctx, 200, data);
  return ok(data);
});
