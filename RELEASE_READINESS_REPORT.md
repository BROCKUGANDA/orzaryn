# ORZARYN — Release Readiness Report (2026-12-14)

**Verdict: Competition-ready devnet demonstration for the tested workflow —
subject to the devnet escrow deployment below. NOT a production candidate.
Mainnet remains blocked.**

## What is proved (this machine, 2026-12-14)

- `tsc --noEmit` clean; `bun test` 41/41; clean-DB migrations 3/3.
- Off-chain Mandate-to-Receipt loop intact and hardened: identity (agent
  keys w/ scopes+expiry, provider keys, operator-gated platform powers,
  lockout), deterministic persisted policy, atomic reservation, versioned
  mandates, hash-bound approvals with maker-checker, work-order state machine
  (all dispute outcomes), evidence (hash-verified download, access logs),
  ledger + settlement-safety + reconciliation.
- Multi-chain (ADR-009) compiled and wired: payment intents observe (Solana
  scanner implemented; EVM fixed), treasury credits only on observation,
  per-network routing, mainnet fail-closed (`MAINNET_ENABLED=false` default).
- Signer boundary exists and fails closed without a configured key.
- UI: fonts actually load; both themes; spec components; provider portal.

## What is NOT proved (honest gaps)

- **Anchor escrow on devnet: NOT DEPLOYED, behaviour suite NOT RUN.**
  Needs a funded devnet payer (≥2.5 SOL) + deploy authority. Until then every
  settlement remains LEDGER-ONLY and receipts say so.
- x402 V2 / MPP: NOT IMPLEMENTED (facilitator support unverified; spike-gated).
- Agent Wallet signing: UNVERIFIED (G3).
- Real MCP wire protocol + SDK package: pilot item (HTTP tool API documented).
- Evidence AV scanning, real email delivery: adapter hooks only (fail-closed).
- `next build` + demo-scenario E2E + Playwright: not run this session.

## Gates to pilot (Release B)

Postgres-backed rate limiting under multi-instance · extracted workers ·
KMS-backed signing · SSO/passkeys · provider verification evidence review ·
independent contract audit (G2) remediation · penetration test · backup/restore
drill · alerting (G8) · legal opinion (G7) · capped-exposure pilot policy.

## Gates to mainnet (all required, none waived)

Independent audit + remediation · multisig/timelock upgrade governance ·
tested pause/refund/recovery · confirmed mint config · signer threat model ·
legal/custody analysis · monitoring + incident runbooks rehearsed ·
written principal approval (G11).

## Next production gate

**Devnet escrow deployment + behaviour suite green** (external input: funded
payer). That single step converts the demo from ledger-only to genuinely
onchain for the tested workflow and is the prerequisite for any x402 work.
