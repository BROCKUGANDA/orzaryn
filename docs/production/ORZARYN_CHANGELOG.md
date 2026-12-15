# ORZARYN — ORZARYN_CHANGELOG.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

## 2026-11-07 — Anchor compile + localnet smoke (KI-1 partial)
Program compiles dual-toolchain, IDL generated, `tests/smoke.sh` TEST_EXIT 0. Behavioural suite + audit still open, G2 stands. bun test 26/26.
## 2026-11-05 — Alchemy live read verified (KI-2 partial)
Cluster corrected testnet→devnet, RPC probe live, submit guard LEDGER-ONLY, demo-script false-green fixed (mustOk + terminal assertion). Agent Wallet + webhook secret open.
## 2026-11-05 — Local re-verification + split-brain DB fix (KI-13)
`.env` → `file:../db/custom.db`, gates re-verified on Windows host.
## 2026-11-05 — Stage 25 staging complete
18 views, policy/ledger/workorder/evidence, MCP 8 tools, events/DLQ, ops pause — all DEMO/LEDGER-ONLY labelled. No mainnet claims.


## 2026-11-07 — P0 E2E Refactor (Milestones, Safety, Simulator, Centres)

- Settlement Safety Engine: `src/lib/settlement-safety.ts` — 13 pre-submission checks, wired into fund/release/refund/milestone-release in `src/lib/workorder.ts`.
- Policy Simulator: `src/lib/policy-simulator.ts` + `POST /api/simulator`.
- Milestone Payments: Prisma `Milestone` model + `GET/POST/PUT /api/work-orders/[id]/milestones` with partial release, fee/net ledger legs, idempotent `releasedAt`.
- Treasury Intelligence: `intelligence` buckets on `GET /api/treasury`.
- Reconciliation Workbench: `GET /api/reconciliation` (classified discrepancies, never auto-balances).
- Public Verification Receipts: `GET /api/receipts/[publicId]` (redacted).
- Provider Trust Centre: `GET /api/trust` (on-time / dispute / volume from settled events).
- Enterprise UI: Escrow, Simulator, Reconciliation, Trust views (`workspace-views-4.tsx`) + Milestones panel in work-order detail.
- Infra: `infra/docker-compose.prod.yml`, `Dockerfile.prod`, Postgres migration checklist (ADR-005).
- Control Register: C-501–C-550 replaced verbatim with the pasted spec (mandate revalidation, PDA, upgrade, silent wallet, quorum, etc.).
- Verified: `tsc --noEmit` 0 errors, `eslint` clean, `bun test` 33/33 pass (7 new safety-milestone tests), live `/api/health` healthy (solana-devnet), `/?view=escrow` + `/?view=simulator` 200, new APIs auth-gated (UNAUTHENTICATED without session).
- Mainnet: still blocked — G2 (Anchor full behavioural suite + independent audit), G7 (legal) open. No deployment performed.


## 2026-11-07 — Postgres flip (ADR-005 executed)

- `prisma/schema.prisma`: `sqlite → postgresql`; `.env` → `DATABASE_URL=postgresql://postgres@localhost:5432/orzaryn` (local PG 18, `orzaryn` DB created, 30 tables).
- `prisma migrate reset --force` + `prisma migrate dev --name prod_baseline` → **`prisma/migrations/20261107100342_prod_baseline/`** applied; `prisma generate` clean (after `taskkill node.exe` for the locked DLL).
- Tests + seed repointed (`DATABASE_URL ??=` PG default); SQLite backup kept as `prisma/schema.sqlite.prisma.bak` + `.env.sqlite.bak`.
- Verified: `tsc` 0 errors, **33/33 tests**, `scripts/seed.ts` (demo users/org/agent/mandate), live `/api/health` → `database: up, chain: up, healthy`, `/?view=escrow` 200.
- Docker validator workaround evidence recorded in `program/orzaryn-escrow/README.md` (validator healthy; deploy ELF version mismatch remains).
