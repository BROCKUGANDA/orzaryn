# ORZARYN — Implementation Report (Flagship Audit Refactor, Release A)

**Date:** 2026-12-14 · **Branch:** main · **Plan:** `~/.commandcode/plans/orzaryn-flagship-audit-refactor-plan.md`
**Spec:** `ORZARYN_Flagship_PRD_..._Prompt.md` (attached) · **Baseline:** `REPOSITORY_BASELINE.md`

## Summary

Audited the repo against the Flagship PRD across four parallel explorations, then
executed Phases 0–7 (Phase 8 partial). The off-chain core (policy, ledger, work
orders, outbox) was preserved and hardened; the ADR-009 multi-chain layer was
finished to compile-and-test parity; provider identity became real; the design
system was wired (fonts/theme/tokens/components); deployment/CI were made honest.

## What changed, by phase

**Phase 0 — Baseline.** `REPOSITORY_BASELINE.md`; 10 tsc errors + drift recorded.

**Phase 1 — Schema reconciliation.** `prisma/schema.prisma` now matches migration
`20261114090000` (`PaymentIntent`, `payoutWallets`, `settlementMode`,
`ApiKey.expiresAt/label`, audit hash-chain cols, composite `IdempotencyKey`).
`money.ts` shares `assets.ts` (per-asset decimals) + `decimalToMinor`;
`ids.paymentPublicId`; `env` declares `MAINNET_ENABLED` (string-safe parse),
`PAYMENT_ASSETS`, `TREASURY_ADDRESS_*`, `ALCHEMY_RPC_HOST_*`,
`PLATFORM_OPERATOR_EMAILS`; `provider.ts` gains `DepositObservation` +
`scanIncomingDeposits` (Solana implemented via signature-history/token-balance
deltas; EVM hex/finality fixed); `chain/index.ts` router used everywhere by
`wo.network`; `api/payments/**` routes; worker syncs intents.
*Gate: tsc 0, clean-DB migrate 3/3, 35 tests green.*

**Phase 2 — Identity.** `src/lib/provider-auth.ts` (scoped `ozp_` keys,
expiry/revoke), header claim deleted from evidence/transition routes;
`src/lib/operator.ts` (platform operators gate `/api/ops` + provider review);
wallet verification requires a real challenge; agent signer requires
`AGENT_SIGNER` challenge; ApiKey scopes/expiry enforced; per-key revoke/rotate;
login lockout (5) + dummy-hash compare + stealth signup; `change-password`;
RBAC matrix authoritative (explicit agentId on WO create); idempotency scoped
by (principal,key) with expiry + race-safe replay; mailer adapter (honest
not-delivered) wired to invitations; invitation revoke/member management;
evidence MIME sniffing; SQL logging dev-only; security headers; seed gated
off production. *Gate: 6 new tests (provider keys, lockout, pure policy).*

**Phase 3 — Domain.** Pure `evaluatePolicyPure` + DB loader; persisted
`PolicyDecision` rows with canonical `decisionHash`; KI-10 spend fix
(reservations+orders per mandate); mandate versioning (amend → v+1,
`supersedesId`, stale-version conflict, committed-floor guard); `WorkOrder.
mandateId`; `Approval`/`ApprovalActor` entities (payload-hash bound, expiry,
maker-checker, reject-reason); DRAFT state; `resolve_dispute` →
RESOLVED_PROVIDER and RESOLVED_SPLIT (integer split math) implemented;
milestone-sum invariant; race-safe event sequencing; reservation sweeper
never expires PENDING_APPROVAL orders; evidence download (authorised,
hash-re-verified, access-logged, QUARANTINED blocks).

**Phase 4 — Payments.** `src/lib/signer/` (`SignerProvider` + devnet treasury
signer, allowlists, intent checks; no key → fail-closed LEDGER-ONLY);
treasury deposits credit ONLY via observed payment intents; Anchor escrow
hardened (agent binding, `committed_total` accounting, pinned provider/fee
ATAs, dispute restricted to buyer/provider/arbitrator, stale header fixed).
*Not done (external): devnet deployment + behaviour suite run (needs funded
SOL payer); x402/MPP (spike-gated, documented NOT IMPLEMENTED).*

**Phase 5 — Workers/deploy.** Lease reclaim for stuck PROCESSING rows;
outbox PROCESSING claims (no double-publish); real checkpoints (backlog age);
workers boot from instrumentation only; `scripts/worker.ts` added;
`.dockerignore`; Dockerfile non-root/healthcheck/migrate-entrypoint;
CI: pinned Bun 1.4.2, Postgres service, blocking tsc/tests/migrate;
security.yml blocking + checksummed gitleaks; deploy.yml runs migrations +
retains previous build for rollback; Caddy HTTPS redirect + headers.

**Phase 6 — Design/UI.** `next/font` wired (Space Grotesk/Inter/JetBrains Mono
— previously silent system-font fallback); spec §16.2 tokens adopted both
themes + chart tokens + density rules; dead `tailwind.config.ts` deleted;
light theme reachable via `next-themes`; logo master unified (public/logo.svg
from Emblem geometry) + `LogoStacked`/`AppIcon`; new components
(`MandateEditor`, `ApprovalQueue`, `EvidencePanel`, `ProviderCard`,
`ServiceCard`, `LedgerGrid`, printable `SettlementReceipt`, `ViewShell`,
`OrderOrbit`); 44px targets; reactive approvals badge; per-view titles;
provider portal view (key-authenticated actions); demo-credential copy
removed from login (seed-only).

**Phase 7 — Developer surface.** MCP tool API: `request_approval` creates a
real Approval entity; provider tool `accept_or_reject_quote` (key-authenticated);
protocol honesty documented (HTTP tool API ≠ MCP wire protocol; SDK migration
is a pilot item). Docs below.

## Preserved behaviour

All pre-existing tests pass unchanged (35 → 41 with new suites). Demo seed,
policy semantics (except KI-10 counting fix), ledger math, and API envelopes
are backward-compatible; the only intentional breaks are security fixes
(provider header claim, first-active-agent fallback, trust-credited deposits).

## Migrations added

`20261114090000_multi_chain_payments` (reconciled) ·
`20261214120000_provider_auth_and_domain` (ProviderKey, PolicyDecision,
Approval, ApprovalActor, EvidenceAccessLog, mandateId/supersedesId/timezone/
scanStatus). Verified: clean-DB `migrate deploy` 3/3.

## Tests

`bun test`: **41 pass / 0 fail** (unit, integration, safety-milestone, outbox,
metadata, security-phase2). `bunx tsc --noEmit`: **0 errors**.
Build with `ignoreBuildErrors` removed (verified by tsc; full `next build`
not run in this session — see TEST_RESULTS.md).

## Explicitly NOT done / blocked

- Anchor devnet deployment + behavioural suite (needs ≥2.5 SOL payer) — BLOCKED (external)
- x402 V2 / MPP facilitators — NOT IMPLEMENTED (spike-gated; escrow path independent)
- Agent Wallet signing probe (G3) — UNVERIFIED (unchanged)
- Independent contract audit (G2), legal opinion (G7), KMS (G5), mainnet approval (G11) — BLOCKED (mainnet stays disabled)
- Real MCP wire protocol + public SDK package — pilot item (documented)
- Playwright E2E specs — PARTIAL (demo-scenario script remains the e2e; specs deferred)
- Evidence malware scanning — adapter hook only; UNSCANNED fail-closed (KI-6 honest)
