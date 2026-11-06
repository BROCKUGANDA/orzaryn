# ORZARYN escrow program (Stage 13) — **COMPILED + LOCALNET SMOKE-VERIFIED**

> **Status (2026-11-07):** the Anchor program (12 instructions) **compiles** —
> SBF `.so` built and verified with **two independent toolchains** (Windows:
> Agave 4.3.2 / Anchor 0.30.2 on `D:\rust`; Linux/WSL: Agave 4.4.0 /
> platform-tools v1.57 rustc 1.95 + anchor-cli 0.30.1). The IDL is generated
> at [`idl/orzaryn_escrow.json`](idl/orzaryn_escrow.json) (12 instructions,
> 12 events, 18 error codes). `anchor test` smoke passes: the program deploys
> onto a localnet validator (agave 4.4.0, genesis-embedded under its declared
> ID `orZk41HX…`) and answers account queries (`tests/smoke.sh`, `TEST_EXIT:0`).
>
> **Still required before ANY deployment:** the full behavioural suite
> (happy path + negatives per the test plan below) with an Anchor TS/Rust
> client, and an **independent security review** (gate G2 — see
> `docs/architecture/decisions/ADR-003`). Never deployed to devnet/mainnet;
> no principal authorisation has been requested or granted.

The original build environment had no toolchain (ADR-003); that decision is
now superseded by this verification record.

## Reproducing the build (WSL runner used for the Linux verification)

Scripts live outside the repo in `D:\wsl-orzaryn\` (not committed):
`01-setup.sh` (sync source into `~/orzaryn-escrow`, restore the canonical
keypair from `target/deploy/`), `13-build-so.sh` (cargo-build-sbf,
`SOLANA_PLATFORM_TOOLS_DIR=~/.cache/solana` pinned — a stale cached
platform-tools v1.41/rustc 1.75 otherwise breaks the wasm/IDL path),
`12-idl.sh` (`anchor idl build` → `target/idl/`), `06-test.sh` (localnet
validator + `anchor test --skip-local-validator --skip-build --skip-deploy`
→ `tests/smoke.sh`).

## Toolchain notes (hard-won, keep)

- The deploy keypair at `target/deploy/` is the program ID authority; it is
  gitignored (local-only) — regenerate with `solana-keygen grind
  --starts-with orZ:1` if lost, then update `declare_id!` + `Anchor.toml`.
- `Cargo.lock` (v3) is load-bearing: platform-tools' cargo is older than the
  host cargo and a fresh resolve pulls `edition2024` crates it cannot parse.
- anchor 0.30.1 `anchor build` silently no-ops unless `Anchor.toml` has
  `[workspace] members = ["."]` (single-program-at-root layout).

## Instructions (mapped to directive Stage 13)

| # | Instruction | Function |
| --- | --- | --- |
| 1 | Organisation registration | `initialize_platform` + `register_organisation` |
| 2 | Treasury funding | `fund_treasury` |
| 3 | Mandate creation | `create_mandate` |
| 4 | Mandate revocation | `revoke_mandate` |
| 5 | Work-order creation | `create_work_order` (mandate-bounded; buyer co-signs above threshold) |
| 6 | Escrow funding | `fund_escrow` |
| 7 | Provider acceptance | `provider_accept` |
| 8 | Delivery evidence commitment | `commit_evidence` (hash only) |
| 9 | Buyer acceptance | `buyer_accept_and_release` |
| 10 | Release | `buyer_accept_and_release` (one-time flags) |
| 11 | Refund | `refund` (requires dispute or passed deadline) |
| 12 | Dispute | `open_dispute` |

## Enforced invariants

- Canonical USDC mint fixed at platform init; every token account checked against it.
- Checked u64 arithmetic everywhere; overflow → explicit error.
- One-time settlement: `released` / `refunded` flags; release + refund + fee ≤ escrowed amount by construction.
- Agent authority can only create work orders **inside** mandate limits; the agent can never move escrow.
- Provider must hold an `approved` ProviderRecord; buyer authority gates release/refund.
- PDAs: `platform`, `org/<buyer>/<seed>`, `treasury/<org>`, `mandate/<org>/<id>`, `workorder/<mandate>/<id>`, `escrow/<wo>`, `dispute/<wo>` — deterministic, replay-safe.
- Evidence is a 32-byte hash commitment only; no deliverable content or PII ever reaches the chain.

## Test plan (`tests/`, run once a toolchain exists)

1. `anchor build && anchor test` with local validator + SPL token fixtures.
2. Happy path: init → org → fund treasury → mandate → work order → escrow → accept → evidence → release; assert token balances and events.
3. Negative: agent exceeds per-purchase limit; aggregate overflow; revoked mandate; expired mandate; non-canonical mint; double release; double refund; refund without dispute before deadline; unapproved provider; above-threshold without buyer signer; fee > 1500 bps.
4. Fuzz: `cargo fuzz` targets on amount/limit arithmetic; property: `released + refunded + fee ≤ amount` always.

## Required before ANY deployment

- [ ] `anchor build` clean with warnings as errors
- [ ] Full test suite green on localnet
- [ ] Devnet deploy (authorised) + smoke test with testnet USDC
- [ ] Independent security review of this program
- [ ] Written principal authorisation for mainnet (never assumed)
