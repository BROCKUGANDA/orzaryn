# ORZARYN — ORZARYN_TEST_STRATEGY.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

Verified: `bun test` 26/26 (10 unit: money, hashing, RBAC, challenge; 6 integration: policy paths + concurrency race exactly-one-wins; outbox suite), `eslint` clean, `tsc --noEmit` 0 errors, `bun scripts/demo-scenario.ts` 18 steps exit 0 with terminal COMPLETED/RELEASED/SETTLED assertion + reconciliation 0 mismatches, `alchemy-probe.ts` live read, anchor `tests/smoke.sh` TEST_EXIT 0.
Coverage map: policy/ledger/workorder/evidence hash = IMPLEMENTED_TESTED. Alchemy read = live. Webhook/Agent Wallet/fault-injection = UNVERIFIED (KI-11). Program behavioural suite + fuzz = NOT_IMPLEMENTED (G2).
CI (G6) NOT wired: add lint+tsc+test+npm audit+gitleaks.
