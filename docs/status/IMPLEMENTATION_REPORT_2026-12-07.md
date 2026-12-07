# ORZARYN — Implementation Report

- **Date:** 2026-12-07
- **Environment:** local Windows host · PostgreSQL (user instance `orzaryn_pg`) · DEVNET/DEMO staging · settlement LEDGER-ONLY
- **Scope:** Release A vertical slice (PRD Parts I–XII), against the existing repository
- **Labels:** IMPLEMENTED · PARTIAL · NOT IMPLEMENTED · NOT TESTED · BLOCKED

## 1. Baseline established

| Gate | Before | After |
| --- | --- | --- |
| `npx tsc --noEmit` | 0 errors | 0 errors |
| `npm run lint` | 1 error (`tests/landing-script.cjs` require) | clean |
| `npm run build` | EBUSY/EINVAL on Windows standalone copy | clean |
| Tests | 14 failures across 3 files | 33 → 35 pass, 0 fail |
| `scripts/demo-scenario.ts` | failed at step 7 | all 19 steps pass |

Root causes found and fixed:

1. **DB behind schema** — the local database lacked the `multi_chain_payments` migration. `.env` has CRLF line endings, which leaked `\r` into `DATABASE_URL`. Applied the exact `prisma migrate diff` schema diff.
2. **`safety-milestone` fixture** — the test org had no treasury account/funds for settlement safety. Gave the test org its own funded USDC treasury (isolated from seeded demo data).
3. **Seed wallet** — `DemoProviderWallet111…` is not a valid 32-byte base58 pubkey. Replaced with a valid address.
4. **Evidence route** — called `ctx.body()` twice (single-use body) → `INTERNAL`, and accepted a provider identity asserted *inside the payload*. Now authenticates only via `x-orz-provider` (header), matching the order's provider.
5. **Windows standalone build** — a dynamic `import("node:fs/promises")` emitted a chunk named with a colon, which NTFS cannot copy. Switched to static imports.
6. **Lint** — CommonJS test script legitimately uses `require()`; the rule is disabled for it.

## 2. Implemented in this pass

| Area | Change | Status |
| --- | --- | --- |
| Evidence auth | Header-only provider identity; NOT_FOUND (not FORBIDDEN) for someone else's order, so IDs can't be probed | IMPLEMENTED |
| Evidence idempotency | `Idempotency-Key` supported; replay returns the stored response | IMPLEMENTED |
| Milestone idempotency | Same guard on milestone creation | IMPLEMENTED |
| Invitation binding | Accept requires the signed-in user's email to match the invitation; shared helper `invitationBelongsToUser` | IMPLEMENTED |
| Quote terms integrity | `createWorkOrderFromQuote` verifies `sha256(terms) === termsHash` (CONFLICT) before any money moves | IMPLEMENTED |
| MCP tools | Added `get_service_details`, `get_budget_status`, `get_settlement_receipt`, `request_cancellation` (12 tools total) | IMPLEMENTED |
| OpenAPI | `docs/api/openapi.yaml` — 25 paths, uniform envelope, error codes, auth schemes (81 refs, all resolve) | IMPLEMENTED |
| Sample agent | `examples/sample-agent/sample-agent.ts` — executes the full agent loop over MCP only | IMPLEMENTED |

## 3. Already implemented (verified, preserved)

Identity/RBAC/wallet challenges · agent registry & keys · deterministic policy + atomic reservation · provider directory, services, quotes · work-order state machine · approvals · evidence + ledger + receipts · events inbox/outbox, DLQ, reconciliation · MCP surface · admin/ops console · Anchor escrow program (compiles, localnet smoke) · 18-view frontend on the ORZARYN design system.

## 4. Verification

- `npx tsc --noEmit` → 0 errors
- `npm run lint` → clean
- `npm run build` → succeeds (standalone copy clean)
- Tests: unit 10 · integration 6 · outbox 7 · safety-milestone 9 · metadata 3 → **35 pass, 0 fail**
- `scripts/demo-scenario.ts` → 19/19 steps (happy path to SETTLED, over-limit DENY, suspended agent, webhook dedup, reconciliation 0 mismatches)
- `examples/sample-agent/sample-agent.ts` → 7 steps against the live server

## 5. Blocked / not implemented (honest)

| Item | Status | Why |
| --- | --- | --- |
| x402 V2 per-call payment | BLOCKED | No facilitator, paid endpoint or devnet funds in this environment; no raw key ever reaches the agent |
| Agent Wallet signing (ADR-007) | BLOCKED | Requires Alchemy Wallet API credentials + dashboard setup |
| Anchor escrow behavioural suite + independent audit | PARTIAL / BLOCKED | Program compiles; full TS client suite and external review outstanding (gate G2) |
| Devnet escrow deployment | BLOCKED | No `solana`/`anchor` CLI on this host |
| MCP stdio transport | NOT IMPLEMENTED | HTTP JSON-RPC-style endpoint exists; stdio adapter deferred |
| Malware scanning of evidence | PARTIAL | Type/size/hash only (KI-6) |
| Email delivery / notifications | NOT IMPLEMENTED | KI-5/KI-7 |
| KMS-backed signing, SSO, ERP connectors, queues | NOT IMPLEMENTED | Release B gates (G5, G6) |
| Mainnet | BLOCKED BY POLICY | Gate G11: requires explicit principal authorisation |

## 6. Release verdict

**Competition-ready DEVNET/DEMO demonstration for the tested workflow** (full mandate→purchase→evidence→settlement loop with negative paths). **Commercial pilot: NO-GO** until gates G2, G3, G5, G7 and monitoring (G8) close. **Mainnet: blocked** by policy and by the above.
