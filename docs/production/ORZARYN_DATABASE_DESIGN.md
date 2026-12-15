# ORZARYN — ORZARYN_DATABASE_DESIGN.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

SQLite dev → Postgres prod (ADR-005). 29 models (see inventory). Money BigInt, states as strings with app-level TRANSITIONS validation, immutable WorkOrderEvent (seq unique per WO), AuditLog append-only, WebhookEvent/OutboxEvent inbox/outbox with retries+DLQ, EventCheckpoint cursors, IdempotencyKey table.
Portability notes: atomic reservation uses conditional decrement (SQLite-safe); Postgres needs row-lock change; in-process rate limiter → shared (SF-7); single-process worker → queue (ADR-006). Indexes on org/state, agent/status, mandate/status, webhook status/nextRetry.
Migration checklist: datasource swap, `prisma migrate`, row-locked reserve, shared limiter, queue extraction, snapshot before (rollback G10).
