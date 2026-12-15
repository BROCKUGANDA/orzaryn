# ORZARYN — Repository Baseline (Phase 0)

**Date:** 2026-12-14 · **Branch:** main @ 92c6d06 · **Flagship spec:** `ORZARYN_Flagship_PRD_Design_System_Staff_Engineering_Prompt.md`
**Plan:** `~/.commandcode/plans/orzaryn-flagship-audit-refactor-plan.md` (Release A, user-approved)

## Toolchain (this machine)

- Node v26.7.0 · Bun 1.4.2 at `%USERPROFILE%\.bun\bin\bun.exe` (not on PATH)
- PostgreSQL 17 user instance at `%LOCALAPPDATA%\orzaryn_pg` (:5432), started via `pg_ctl` (was stale-pid, restarted 2026-12-14)
- Package manager of record: bun (`bun.lock`); `node_modules` present via bun

## Untracked working-tree files at audit start (user work — preserved)

`src/lib/assets.ts`, `src/lib/payments.ts`, `src/lib/chain/{address,alchemy-evm,index,registry}.ts`,
`prisma/migrations/20261114090000_multi_chain_payments/`, `program/orzaryn-escrow/scripts/`,
`docs/production/` (16 stubs), `tests/landing-script.cjs`, `orzaryn-postgres.cmd`, `scripts/{__pycache__,deploy-jsonld.py}`.
Decision (plan Phase 1, user-approved "finish multi-chain properly"): the ADR-009 layer is
reconciled into the schema and compiled; nothing was deleted.

## Baseline measurements

| Command | Before (audit) | After Phase 1 |
|---|---|---|
| `bunx tsc --noEmit` | **10 errors** (missing `DepositObservation`, `decimalToMinor`, `paymentPublicId`, `MAINNET_ENABLED`/`PAYMENT_ASSETS`, Solana ctor arg, `IdempotencyKeyWhereUniqueInput.key`) | **0 errors** |
| `bun test` (needs PG running) | 13 DB-free pass; DB suites unreachable (PG down) | **35 pass / 0 fail** |
| `prisma migrate deploy` (clean DB) | schema≠migrations (drift) | **2/2 applied on clean DB** |
| Existing dev DB | has tables, no `_prisma_migrations` (P3005 on deploy) | still runs (tests green against it) |

## What was wrong (audit §1 index, abridged)

✅ Real and kept: deterministic policy + reason codes, atomic conditional reservation,
work-order state machine, double-entry ledger + settlement-safety, inbox/outbox/DLQ,
MCP-HTTP tool dispatcher, org/agent/mandate/provider/quote flows (off-chain, ledger-only).
🔴 Broken: schema↔migration↔code drift (ADR-009 unwired, uncompilable), treasury credits on
trust, no signer/x402, Anchor escrow compiled-but-undeployed with instruction gaps,
provider auth = knowing a UUID, no lockout, ad-hoc RBAC, fonts never loaded, dead tailwind config.

## Topology decision

Single-process Bun + PostgreSQL is canonical (systemd on VPS). Docker/compose is
aspirational and broken (`scripts/worker.ts` missing); Phase 5 fixes or deprecates it.
In-process workers are staging-grade; multi-instance safety is a documented blocker.

## Known external blockers (not code)

Devnet SOL + deploy authority · Alchemy webhook secret + key rotation (KI-2) ·
independent contract audit (G2) · legal opinion (G7) · KMS (G5) · mainnet approval (G11).
