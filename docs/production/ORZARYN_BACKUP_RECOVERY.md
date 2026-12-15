# ORZARYN — ORZARYN_BACKUP_RECOVERY.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

SQLite: file snapshot of `db/custom.db` before migrations (rollback plan). Postgres (future): migration down-scripts + PITR — to be drilled (G9 PARTIAL).
Durable state: WebhookEvent/OutboxEvent/EventCheckpoint survive worker crash; idempotency keys prevent double-post on retry; ledger is append-only (no deletes, corrections via ADJUSTMENT entries).
Recovery: restore DB → restart worker (checkpoints resume) → replay DLQ → run reconciliation → verify 0 mismatches → resume via `/api/ops`.
RPO/RTO: not yet defined/drilled. Evidence files: server-side storage, hash-committed (AV scan stub KI-6).
