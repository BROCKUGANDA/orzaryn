# ORZARYN — ORZARYN_DISTRIBUTED_SYSTEMS.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

Current: single-process worker (ADR-006), SQLite single-writer (ADR-005/KI-3) — staging only, no horizontal scale.
Reliability (`src/lib/events.ts`, `reliability.ts`): persist-before-ack webhook inbox, dedup on `(source,externalId)`, outbox pattern, exponential retry + full jitter, circuit breaker on RPC, DLQ with admin replay, checkpoints, sweeps (expired reservations), reconciliation job.
Scale path: Postgres + queue extraction (BullMQ/Redis or managed queue), shared rate limiter, stateless app instances, worker pool — all NOT_IMPLEMENTED, tracked in RELEASE_READINESS pilot checklist.
