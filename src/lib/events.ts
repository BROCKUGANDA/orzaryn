// ORZARYN — event processing & reconciliation (Stage 17).
// Webhook ingest: verify → persist-before-ack → dedup. Worker: transactional
// claims, idempotent processing, exponential backoff, dead-letter, checkpoints.
// Sweeps: reservation expiry, quote expiry. Reconciliation: ledger vs mandates.
import { createHmac } from "node:crypto";
import { db } from "@/lib/db";
import { logger } from "./logger";
import { releaseReservation } from "./policy";
import { escrowInvariant } from "./ledger";
import { env } from "./env";
import { expirePaymentIntents, syncPaymentIntents } from "./payments";

const log = logger("events");

// ── webhook ingestion ────────────────────────────────────────────────────────

export async function ingestWebhook(input: {
  source: string;
  externalId: string;
  payload: string;
  signatureValid: boolean;
}) {
  // Dedup on (source, externalId); persist BEFORE acknowledgement (Stage 17).
  const existing = await db.webhookEvent.findUnique({
    where: { source_externalId: { source: input.source, externalId: input.externalId } },
  });
  if (existing) return { deduped: true, id: existing.id };
  const row = await db.webhookEvent.create({
    data: {
      source: input.source,
      externalId: input.externalId,
      payload: input.payload,
      signatureValid: input.signatureValid,
      status: "PENDING",
    },
  });
  log.info("webhook.accepted", { id: row.id, source: input.source, valid: input.signatureValid });
  return { deduped: false, id: row.id };
}

// ── outbox ───────────────────────────────────────────────────────────────────

export async function publishToOutbox(type: string, payload: Record<string, unknown>) {
  await db.outboxEvent.create({
    data: { type, payload: JSON.stringify(payload), status: "PENDING" },
  });
}

// ── inbox processing ─────────────────────────────────────────────────────────

async function processWebhookEvent(id: string): Promise<void> {
  const evt = await db.webhookEvent.findUnique({ where: { id } });
  if (!evt) return;
  if (!evt.signatureValid) {
    throw new Error("signature_invalid");
  }
  const payload = JSON.parse(evt.payload) as {
    type?: string;
    reference?: string; // DEMO:<id> or tx signature
    status?: string;
    slot?: number;
  };

  // Known event families:
  // 1. treasury/treasury_confirmed — confirm a pending treasury tx by reference
  // 2. escrow/escrow_confirmed — confirm escrow funding/release for a work order
  // 3. program_log — Anchor program log forward (recorded, reconciled later)
  if (payload.type === "treasury_confirmed" && payload.reference) {
    await db.treasuryTx.updateMany({
      where: { txSignature: payload.reference, status: "PENDING" },
      data: { status: "CONFIRMED" },
    });
  } else if (payload.type === "escrow_confirmed" && payload.reference) {
    // Finality confirmation: stamp the settlement receipt whose onchain
    // reference matches. Idempotent — only unconfirmed receipts are updated.
    const r = await db.settlementReceipt.updateMany({
      where: { chainRef: payload.reference, confirmedAt: null },
      data: { confirmedAt: new Date() },
    });
    log.info("webhook.escrow_confirmed", { reference: payload.reference, updated: r.count });
  } else if (payload.type === "program_log") {
    // persisted for reconciliation; no state change
  } else {
    throw new Error(`unhandled_event_type:${payload.type ?? "none"}`);
  }
}

export async function processInboxOnce(): Promise<{ processed: number; failed: number }> {
  // Phase 5: reclaim rows stuck in PROCESSING by a crashed worker (lease
  // expired after 120s without completion) back to FAILED for retry.
  const leaseCutoff = new Date(Date.now() - 120_000);
  await db.webhookEvent.updateMany({
    where: { status: "PROCESSING", processedAt: null, receivedAt: { lt: leaseCutoff } },
    data: { status: "FAILED", lastError: "lease_expired_reclaimed", nextRetryAt: new Date() },
  }).catch(() => {});
  const claimable = await db.webhookEvent.findMany({
    where: {
      status: { in: ["PENDING", "FAILED"] },
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: new Date() } }],
    },
    take: 10,
    orderBy: { receivedAt: "asc" },
  });
  let processed = 0;
  let failed = 0;
  for (const evt of claimable) {
    const claimed = await db.webhookEvent.updateMany({
      where: { id: evt.id, status: evt.status },
      data: { status: "PROCESSING" },
    });
    if (claimed.count !== 1) continue;
    try {
      await processWebhookEvent(evt.id);
      await db.webhookEvent.update({
        where: { id: evt.id },
        data: { status: "PROCESSED", processedAt: new Date(), lastError: null },
      });
      processed++;
    } catch (e) {
      const attempts = evt.attempts + 1;
      const dead = attempts >= evt.maxAttempts;
      const backoffMs = Math.min(60_000, 1_000 * 2 ** attempts) * Math.random(); // full jitter
      await db.webhookEvent.update({
        where: { id: evt.id },
        data: {
          status: dead ? "DEAD" : "FAILED",
          attempts,
          lastError: e instanceof Error ? e.message : "unknown",
          nextRetryAt: dead ? null : new Date(Date.now() + backoffMs),
        },
      });
      failed++;
      log.warn("webhook.failed", { id: evt.id, attempts, dead, error: e instanceof Error ? e.message : "unknown" });
    }
  }
  return { processed, failed };
}

/**
 * Ordering tolerance for settlement finality: a chain confirmation webhook can
 * arrive before the settlement receipt exists (receipts are written after
 * finality). When a receipt is later created for a reference that was already
 * confirmed, this stamps it immediately instead of leaving it unconfirmed.
 */
export async function stampReceiptIfConfirmed(receiptId: string, chainRef: string | null): Promise<void> {
  if (!chainRef) return;
  const candidates = await db.webhookEvent.findMany({
    where: { source: "alchemy", status: "PROCESSED", payload: { contains: chainRef } },
    take: 10,
  });
  const confirmed = candidates.some((c) => {
    try {
      const p = JSON.parse(c.payload) as { type?: string; reference?: string };
      return p.type === "escrow_confirmed" && p.reference === chainRef;
    } catch {
      return false;
    }
  });
  if (!confirmed) return;
  await db.settlementReceipt.updateMany({
    where: { id: receiptId, chainRef, confirmedAt: null },
    data: { confirmedAt: new Date() },
  });
  log.info("receipt.backstamped_from_webhook", { receiptId, chainRef });
}

// ── outbox fanout (Stage 24) ─────────────────────────────────────────────────

/** Configured subscriber URLs (EVENT_WEBHOOK_URLS, comma-separated). */
export function outboxSubscribers(): string[] {
  return (env.EVENT_WEBHOOK_URLS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** HMAC-SHA256 over the exact delivery body; subscribers verify before trusting. */
export function signOutboxPayload(body: string): string {
  if (!env.EVENT_WEBHOOK_SECRET) throw new Error("EVENT_WEBHOOK_SECRET not configured");
  return createHmac("sha256", env.EVENT_WEBHOOK_SECRET).update(body).digest("hex");
}

/** Deliver one outbox event to every subscriber; resolves only if ALL accept (2xx). */
async function deliverOutboxEvent(evt: { id: string; type: string; topic: string; payload: string; createdAt: Date }): Promise<void> {
  const body = JSON.stringify({
    id: evt.id,
    type: evt.type,
    topic: evt.topic,
    payload: JSON.parse(evt.payload) as Record<string, unknown>,
    createdAt: evt.createdAt.toISOString(),
  });
  const signature = signOutboxPayload(body);
  await Promise.all(
    outboxSubscribers().map(async (url) => {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-orzaryn-signature": signature,
          "x-orzaryn-event-id": evt.id,
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`subscriber_http_${res.status}:${new URL(url).host}`);
    }),
  );
}

export async function publishOutboxOnce(): Promise<{ published: number; failed: number }> {
  const subscribers = outboxSubscribers();
  const now = new Date();
  const pending = await db.outboxEvent.findMany({
    where: {
      status: { in: ["PENDING", "PROCESSING"] },
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
    },
    take: 20,
    orderBy: { createdAt: "asc" },
  });
  let published = 0;
  let failed = 0;
  for (const evt of pending) {
    // Phase 5: transactional claim via a real PROCESSING status (was:
    // increment attempts while staying PENDING — two workers could both
    // deliver). PROCESSING rows older than the lease are reclaimed below.
    const claimed = await db.outboxEvent.updateMany({
      where: { id: evt.id, status: "PENDING" },
      data: { attempts: { increment: 1 }, status: "PROCESSING" },
    });
    if (claimed.count !== 1) {
      // Already claimed by another worker (or reclaimable): reset stale
      // PROCESSING rows back to PENDING so this tick can pick them up.
      const stale = await db.outboxEvent.findFirst({
        where: { id: evt.id, status: "PROCESSING" },
      });
      if (stale && stale.createdAt.getTime() < Date.now() - 120_000) {
        await db.outboxEvent.updateMany({
          where: { id: evt.id, status: "PROCESSING" },
          data: { status: "PENDING", nextRetryAt: new Date() },
        });
      }
      continue;
    }

    if (subscribers.length === 0) {
      // No external subscribers: the DB row itself is the durable event record
      // (audit and MCP consumers read it directly) — marking recorded is final.
      await db.outboxEvent.update({
        where: { id: evt.id },
        data: { status: "PUBLISHED", publishedAt: new Date() },
      });
      published++;
      continue;
    }

    const attempts = evt.attempts + 1;
    try {
      await deliverOutboxEvent(evt);
      await db.outboxEvent.update({
        where: { id: evt.id },
        data: { status: "PUBLISHED", publishedAt: new Date(), lastError: null },
      });
      published++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "unknown";
      const dead = attempts >= env.OUTBOX_MAX_ATTEMPTS;
      const backoffMs = Math.min(60_000, 1_000 * 2 ** attempts) * Math.random(); // full jitter
      await db.outboxEvent.update({
        where: { id: evt.id },
        data: {
          status: dead ? "FAILED" : "PENDING",
          lastError: msg,
          nextRetryAt: dead ? null : new Date(Date.now() + backoffMs),
        },
      });
      failed++;
      log.warn("outbox.delivery_failed", { id: evt.id, type: evt.type, attempts, dead, error: msg });
    }
  }
  return { published, failed };
}

// ── sweeps ───────────────────────────────────────────────────────────────────

export async function sweepExpiredReservations(): Promise<number> {
  // Phase 3: never expire a reservation whose work order is still awaiting
  // human approval — instead extend it (approval TTL) so commitReservationFor
  // cannot silently no-op after a sweeper race.
  const pendingApproval = await db.budgetReservation.findMany({
    where: { status: "RESERVED", workOrder: { state: "PENDING_APPROVAL" } },
  });
  for (const r of pendingApproval) {
    await db.budgetReservation.update({
      where: { id: r.id },
      data: { expiresAt: new Date(Date.now() + 48 * 3_600_000) },
    });
  }
  const expired = await db.budgetReservation.findMany({
    where: { status: "RESERVED", expiresAt: { lt: new Date() } },
  });
  let n = 0;
  for (const r of expired) {
    await releaseReservation(r.mandateId, r.amount);
    await db.budgetReservation.update({ where: { id: r.id }, data: { status: "EXPIRED" } });
    n++;
  }
  return n;
}

export async function sweepExpiredQuotes(): Promise<number> {
  const r = await db.quote.updateMany({
    where: { status: "ISSUED", expiresAt: { lt: new Date() } },
    data: { status: "EXPIRED" },
  });
  return r.count;
}

// ── reconciliation ───────────────────────────────────────────────────────────

export async function reconcileOnce(): Promise<{ checked: number; mismatches: number }> {
  let checked = 0;
  let mismatches = 0;

  // 1. Per-mandate: available + reserved + spent == aggregate
  const mandates = await db.mandate.findMany();
  for (const m of mandates) {
    const sum = m.availableBudget + m.reservedTotal + m.spentTotal;
    const match = sum === m.aggregateBudget;
    checked++;
    if (!match) mismatches++;
    const recent = await db.reconciliationRecord.findFirst({
      where: { scope: "MANDATE_SUMS", reference: m.id, status: match ? "MATCH" : "MISMATCH" },
      orderBy: { runAt: "desc" },
    });
    if (!recent) {
      await db.reconciliationRecord.create({
        data: {
          scope: "MANDATE_SUMS",
          reference: m.id,
          expected: m.aggregateBudget,
          observed: sum,
          delta: sum - m.aggregateBudget,
          status: match ? "MATCH" : "MISMATCH",
          details: match ? undefined : `available=${m.availableBudget} reserved=${m.reservedTotal} spent=${m.spentTotal}`,
        },
      });
    }
  }

  // 2. Per work order with escrow: one-time settlement invariant
  const wos = await db.workOrder.findMany({ where: { fundingStatus: { in: ["ESCROWED", "RELEASED", "REFUNDED"] } } });
  for (const wo of wos) {
    const inv = await escrowInvariant(wo.id);
    checked++;
    if (!inv.balanced) {
      mismatches++;
      await db.reconciliationRecord.create({
        data: {
          scope: "ESCROW_VS_LEDGER",
          reference: wo.id,
          expected: inv.escrowed,
          observed: inv.released + inv.refunded + inv.fees,
          delta: inv.escrowed - (inv.released + inv.refunded + inv.fees),
          status: "MISMATCH",
          details: "escrow outflows exceed inflow",
        },
      });
    }
  }
  return { checked, mismatches };
}

// ── worker loop (in-process singleton; ADR-006) ──────────────────────────────

let started = false;
let running = false;

export function startWorkers() {
  if (started) return;
  started = true;
  log.info("worker.started", { intervalMs: 5_000 });
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await processInboxOnce();
      await publishOutboxOnce();
      await sweepExpiredReservations();
      await sweepExpiredQuotes();
      await expirePaymentIntents();
      await syncPaymentIntents();
      await checkpoint();
    } catch (e) {
      log.error("worker.tick_failed", { error: e instanceof Error ? e.message : "unknown" });
    } finally {
      running = false;
    }
  }, 5_000);
  // reconciliation is heavier; run every 60s
  setInterval(async () => {
    try {
      const r = await reconcileOnce();
      if (r.mismatches > 0) log.error("reconciliation.mismatch", r);
    } catch (e) {
      log.error("reconciliation.failed", { error: e instanceof Error ? e.message : "unknown" });
    }
  }, 60_000);
}

async function checkpoint() {
  // Phase 5: checkpoints reflect REAL queue progress (oldest unprocessed
  // row timestamp), so health can report backlog age honestly.
  const [inboxOldest, outboxOldest] = await Promise.all([
    db.webhookEvent.findFirst({
      where: { status: { in: ["PENDING", "FAILED", "PROCESSING"] } },
      orderBy: { receivedAt: "asc" },
      select: { receivedAt: true },
    }),
    db.outboxEvent.findFirst({
      where: { status: { in: ["PENDING", "PROCESSING"] } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    }),
  ]);
  const sources = [
    { source: "inbox", cursor: inboxOldest ? inboxOldest.receivedAt.toISOString() : new Date().toISOString() },
    { source: "outbox", cursor: outboxOldest ? outboxOldest.createdAt.toISOString() : new Date().toISOString() },
    { source: "sweep", cursor: new Date().toISOString() },
  ];
  for (const s of sources) {
    await db.eventCheckpoint.upsert({
      where: { source: s.source },
      create: { source: s.source, cursor: s.cursor },
      update: { cursor: s.cursor },
    });
  }
}
