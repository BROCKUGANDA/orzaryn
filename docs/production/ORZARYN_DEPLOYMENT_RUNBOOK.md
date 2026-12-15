# ORZARYN — ORZARYN_DEPLOYMENT_RUNBOOK.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

Prereqs: Node/bun, `prisma generate` after install (install-script gate on this host), `.env` with `file:../db/custom.db`, `SESSION_SECRET`, Alchemy devnet key.
Deploy (staging): `bun scripts/seed.ts` (idempotent), `bun run dev` / `bun run build && bun .next/standalone/server.js`, verify `/api/health` chainMode, demo run.
Prod path (NOT ready): Postgres migration ADR-005, KMS G5, CI G6, headers SF-10, provider portal, email, AV scan, alerting G8, DR drill G9, rollback drill G10, legal G7, mainnet approval G11. Do NOT deploy program beyond localnet until G2.
Caddyfile present; standalone build via xcopy in build script.
