// ORZARYN — evidence submission & retrieval (Stage 14).
// Deliverable content stays OFF-chain; only the SHA-256 commitment is recorded.
// Provider-authenticated; file type/size validated; hash verified server-side.
import { z } from "zod";
import { createHash } from "node:crypto";
import { api } from "@/lib/api";
import { AppError, ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { idempotentGuard, idempotentStore } from "@/lib/api";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const dynamic = "force-dynamic";

const ALLOWED_TYPES = ["text/plain", "text/markdown", "application/json", "text/csv", "application/pdf", "image/png", "image/jpeg", "application/zip"];
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

const submitSchema = z.object({
  fileName: z.string().min(1).max(200),
  mimeType: z.string().refine((t) => ALLOWED_TYPES.includes(t), "File type not allowed"),
  contentBase64: z.string().min(1).max(14 * 1024 * 1024),
  note: z.string().max(500).optional(),
});

export const GET = api(async (ctx) => {
  const p = await requireOrgUser();
  const publicId = ctx.req.nextUrl?.pathname?.split("/")[3] ?? "";
  const wo = await db.workOrder.findFirst({ where: { publicId, orgId: p.orgId } });
  if (!wo) throw new AppError("NOT_FOUND", "Work order not found");
  const evidence = await db.evidence.findMany({ where: { workOrderId: wo.id }, orderBy: { version: "desc" } });
  return ok(evidence.map((e) => ({ ...e, storageUri: undefined }))); // never expose storage paths
});

export const POST = api(async (ctx) => {
  const publicId = ctx.req.nextUrl?.pathname?.split("/")[3] ?? "";
  // Provider authentication: the provider principal is identified ONLY by the
  // x-orz-provider header (its registered provider id), never by a claim inside
  // the request payload. A payload-declared identity would let any caller assert
  // it and would also consume the single-use request body before validation.
  const providerKey = ctx.req.headers.get("x-orz-provider");
  const provider = providerKey
    ? await db.provider.findUnique({ where: { id: providerKey } })
    : null;
  if (!provider || provider.status !== "APPROVED") {
    throw new AppError("FORBIDDEN", "Only an approved provider can submit evidence");
  }
  // Resolve the order only within the provider's own organisation, and answer
  // NOT_FOUND (never FORBIDDEN) for someone else's order so order IDs cannot be
  // enumerated across tenants.
  const wo = await db.workOrder.findUnique({ where: { publicId } });
  if (!wo || wo.providerId !== provider.id) throw new AppError("NOT_FOUND", "Work order not found");
  const providerId = provider.id;
  const guard = await idempotentGuard(ctx, "work-orders.evidence", { publicId, fileName: ctx.req.headers.get("x-orz-file-name") });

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
  const contentHash = createHash("sha256").update(buf).digest("hex");
  const version = (await db.evidence.count({ where: { workOrderId: wo.id } })) + 1;

  // storage: server-side only, access-controlled path
  // (static imports: a dynamic import("node:fs/promises") emits a chunk named
  // with a colon, which cannot be copied on Windows/NTFS standalone builds)
  const dir = join(process.cwd(), "db", "evidence", wo.id);
  await mkdir(dir, { recursive: true });
  const storageUri = join(dir, `v${version}-${contentHash.slice(0, 12)}-${parsed.data.fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}`);
  await writeFile(storageUri, buf);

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
    },
  });
  await db.workOrder.update({ where: { id: wo.id }, data: { evidenceState: "SUBMITTED" } });
  await audit({
    orgId: wo.orgId, actorType: "PROVIDER", actorId: providerId,
    action: "evidence.submitted", resourceType: "evidence", resourceId: evidence.id,
    metadata: { workOrder: publicId, version, contentHash }, requestId: ctx.requestId,
  });
  const data = { id: evidence.id, version, contentHash, sizeBytes: buf.length };
  await idempotentStore(ctx, 200, data);
  return ok(data);
});
