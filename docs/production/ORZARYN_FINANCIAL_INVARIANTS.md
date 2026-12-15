# ORZARYN — ORZARYN_FINANCIAL_INVARIANTS.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

All amounts BigInt minor units, USDC 6 decimals, no floats (`src/lib/money.ts`). Invariants enforced in `src/lib/ledger.ts` + `workorder.ts` + `events.ts::reconcileOnce`:
1. `released + refunded + fees ≤ escrowed` per work order (escrowInvariant, direction-aware — F-fix).
2. Ledger debits == credits excluding informational PROPOSED/RESERVED.
3. `availableBudget` conditional decrement; sum reservations ≤ mandate limits.
4. One-time settlement: `ESCROWED → RELEASED|REFUNDED` conditional guard.
5. Quote single-use acceptance.
6. IdempotencyKey unique per financial POST; LedgerEntry.idempotencyKey unique.
7. Reconciliation: mandates + escrow invariants = 0 mismatches (demo verified 5 checked).
Period limits (daily/weekly/monthly) computed from work-order sums — KI-10 conservatism noted.
