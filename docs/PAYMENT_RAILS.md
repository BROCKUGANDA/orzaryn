# ORZARYN — Payment Rails (2026-12-14)

Two deliberately separate rails (spec §13). Never conflated in code, UI, or docs.

## Rail 1 — Escrow-backed commissioned work (IMPLEMENTED off-chain; on-chain pending)

- Work orders frozen with terms hash; funds move treasury → escrow → provider
  only through the settlement-safety gate; one-time settlement enforced.
- Anchor program `program/orzaryn-escrow` (ID `orZk41HX7uemYZK66UZU6xJeMbeiWdo9Cmb7C8x7kNu`):
  compiled, smoke-tested locally years ago; **NOT deployed**; behaviour suite
  NOT RUN. Hardened in Phase 4 (agent binding, committed_total, pinned ATAs,
  restricted disputes). Deployment needs a funded devnet payer — BLOCKED (external).
- Until deployed, `settlementMode = LEDGER_ONLY` on every receipt. DEMO refs
  (`DEMO:<uuid>`) are simulations and are labelled as such everywhere.

## Rail 2 — Per-call machine payments (x402 / MPP)

- **NOT IMPLEMENTED.** No x402 facilitator, 402 handling, or MPP sessions exist
  in this repo. Spike-gated: verify current Solana docs/SDK + facilitator
  support for the devnet scheme before any code. x402 does not provide
  milestone escrow and will be documented/built as a separate flow.

## Signer boundary

`src/lib/signer/` — `SignerProvider` validates program/mint/recipient/amount/
expiry against the policy decision before signing. Devnet treasury key from
`SOLANA_TREASURY_SECRET_KEY` (server-only). Unconfigured ⇒ throws ⇒ callers
fall back to LEDGER-ONLY. Agents/models/browsers never access keys.

## Treasury deposits (ADR-009)

Deposits are payment intents: create intent → send exact amount → worker
observes on-chain (Solana scanner / EVM `alchemy_getAssetTransfers`) →
credit at required confirmation depth. No trust-based crediting.

## Network gates

`MAINNET_ENABLED=false` (default) blocks all mainnet refs. Per-network
treasury addresses/RPC hosts via env. EVM networks compile but stay disabled
until testnet contract tests pass.
