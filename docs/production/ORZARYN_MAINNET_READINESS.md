# ORZARYN — ORZARYN_MAINNET_READINESS.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

**Verdict: NO-GO.** Gates (RELEASE_READINESS): G1 PASS staging, G4 PASS offchain, G2 BLOCKED (audit), G3 BLOCKED (Agent Wallet), G5 OPEN (KMS), G6 PARTIAL (no CI), G7 OPEN (legal/MSB), G8 PARTIAL (no alerting), G9 PARTIAL (no DR drill), G10 OPEN, G11 NEVER ASSUMED (written principal approval required).
Pilot (testnet/zero-value only, after G2/G3/G7): Postgres, provider portal, email, AV scan, platform operators, ≥3 design partners.
Chain: program compiled + smoke only; app LEDGER-ONLY; Alchemy devnet read live; no real funds ever in this build.
