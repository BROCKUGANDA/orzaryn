# ORZARYN — ORZARYN_REPOSITORY_INVENTORY.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

| Area | Path | Real state |
|---|---|---|
| Schema | `prisma/schema.prisma` | 29 models: User, Session, WalletLink, AuthChallenge, Organisation, Membership, Invitation, Agent, ApiKey, Mandate, BudgetReservation, Provider, Service, Quote, WorkOrder, WorkOrderEvent, Evidence, Dispute, TreasuryAccount, TreasuryTx, LedgerEntry, SettlementReceipt, WebhookEvent, OutboxEvent, EventCheckpoint, IdempotencyKey, AuditLog + others |
| Libs | `src/lib/*.ts` (22 files) | policy/ledger/workorder IMPLEMENTED_TESTED; chain/alchemy IMPLEMENTED_UNVERIFIED (read live, submit LEDGER-ONLY) |
| API | `src/app/api/*` | auth, orgs, agents, mandates, providers, services, quotes, work-orders(+evidence/transition), ledger, treasury, approvals, disputes, mcp, ops, webhooks/alchemy, health, reports |
| Program | `program/orzaryn-escrow/{src/lib.rs, Anchor.toml, idl/orzaryn_escrow.json, tests/smoke.sh}` | Compiled (dual toolchain), 12 ix / 12 events / 18 errors in IDL; behavioural suite NOT done |
| Tests | `tests/{unit,integration,outbox,metadata}.test.ts` | 26/26 passing last verified |
| Status docs | `docs/status/*.md` (6 files) | BUILD_STATUS, INTEGRATION_STATUS, KNOWN_ISSUES (KI-1..13), RELEASE_READINESS (G1..G11), SECURITY_FINDINGS (SF-1..10), DEMO_RUNBOOK |
| Frontend | `src/app/page.tsx` + components | 18 views, TanStack Query, dark design system |
| Scripts | `scripts/demo-scenario.ts`, `alchemy-probe.ts`, `seed.ts` | 18-step demo, all mustOk asserted |
