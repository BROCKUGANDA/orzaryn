# ORZARYN — ORZARYN_ARCHITECTURE.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

## System
Next.js 16 (React 19, App Router, single-route `?view=` router ADR-008) + Prisma 6 / SQLite dev (`db/custom.db`, schema-relative `file:../db/custom.db`) → Postgres prod path ADR-005. Domain libs in `src/lib/` (auth, rbac, policy, workorder, ledger, events, reliability, wallet, chain/). API in `src/app/api/*` (28 routes). Anchor program `program/orzaryn-escrow` (ID `orZk41HX…`, compiled, localnet smoke only).
## Flow
Agent (API key, `/api/mcp` 8 tools) → Quote → Policy `evaluatePolicy` (APPROVE/REQUIRE_APPROVAL/DENY, reason-coded) → atomic `reserveBudget` → WorkOrder state machine (`src/lib/workorder.ts` TRANSITIONS) → fund escrow LEDGER-ONLY → evidence (SHA-256 commit) → release/refund (one-time guard) → SettlementReceipt → LedgerEntry (idempotent) → reconciliation.
## Non-goals (honest)
No onchain enforcement in app flows until G2 audit; no SSO/SCIM; no provider portal (staging claim KI-4); no email; no AV scan; no EVM.
