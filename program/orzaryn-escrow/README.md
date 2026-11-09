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


## Behavioural suite (Gate G2 — 2026-11-07)

- `tests/behaviour.ts` (Anchor TS client) + `tests/run-behaviour.sh` + `package.json` (`@coral-xyz/anchor`, `@solana/spl-token`, `@solana/web3.js`):
  happy path (init → org → fund treasury → mandate → provider → work order → escrow → accept → evidence → release 100bps, net 990k / fee 10k asserts)
  plus negatives: per-purchase limit, above-threshold without buyer signer, double fund, fee >1500bps, double release, refund-after-release.
  Also fixes the missing `register_provider` instruction (org-authority approval, ProviderRecord PDA) + IDL entry.
- SBF rebuild: `cargo-build-sbf` (solana platform-tools v1.57, rustc 1.95) → `target/deploy/orzaryn_escrow.so` (351,720 bytes, fresh with `register_provider`).
  `cargo check` clean (21 warnings only). `anchor idl build` fails on this host (`serde_core private.rs` OUT_DIR path bug + `Not in a program directory` layout quirk); IDL entry added programmatically with sha256("global:register_provider") discriminator.
- **Localnet execution BLOCKED on this Windows host:** both `solana-test-validator` 4.3.2 and 3.1.14 fail at genesis unarchive
  (`IO error: Access is denied` extracting `genesis.tar.bz2`) and `agave-validator` fails opening RocksDB
  (`LogFile \\?\D:\olz\rocksdb/LOG: invalid path` — mixed-slash bug), even with pre-extracted ledger. WSL Ubuntu is broken (read-only mount, no bash).
  Previous smoke (`tests/smoke.sh TEST_EXIT:0`) passed on WSL 2026-11-07 per BUILD_STATUS; the TS suite is ready to run on a working Linux/WSL toolchain.
  G2 remains BLOCKED until the suite runs green + independent audit. No deployment attempted.


## Docker workaround (2026-11-07 — verified healthy, deploy blocked by version mismatch)

- Started **Docker Desktop** and ran `solanalabs/solana:v1.18.26` validator: healthy, `getHealth → ok`, producing slots. This proves the Linux validator path works (Windows RocksDB/unarchive bugs avoided).
- **Remaining blocker:** the SBF `.so` built with platform-tools **v1.57 / Agave 4.4** is rejected by the Docker validator **1.18.26 (Oct 2024)**:
  `solana program deploy /prog/orzaryn_escrow.so → ELF error: Offset or value is out of bounds` (both `--bpf-program` genesis injection entrypoint and `solana program deploy/write-buffer` fail with the same ELF error).
  `solanalabs/solana` Docker tags end at **v1.18.26** — there is no current Agave 4.x Docker image on Docker Hub.
- **Options:** (a) rebuild the program with platform-tools matching 1.18 (needs older toolchain fetch; `anchor` is pinned 0.30.1/0.30.2), or (b) run a custom Linux Agave 4.4 validator via `agave-install` in a fresh Docker build, or (c) fix the Windows Agave RocksDB `D:\olz\rocksdb/LOG` path bug upstream and reuse the Windows 4.3.2 validator. The TS behavioural suite (`tests/behaviour.ts`) is unchanged — it only needs any healthy compatible validator at `http://127.0.0.1:8899` with the program genesis-deployed.
- G2 remains **BLOCKED** on a compatible validator; the Docker health probe (`{"result":"ok"}`) is the evidence that a validator *can* run, not that the escrow program has been exercised.
