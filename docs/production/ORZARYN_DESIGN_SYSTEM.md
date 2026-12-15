# ORZARYN — ORZARYN_DESIGN_SYSTEM.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

Dark ORZARYN design system: Tailwind 4 + shadcn/Radix, `components.json`, lucide icons, framer-motion, sonner toasts. 18 views via single-route `?view=` router (ADR-008/KI-8): home, auth, onboarding, dashboard, agents, mandates, providers, quotes/marketplace, purchase, approvals, work orders, WO detail (timeline, terms snapshot, money states), settlements, disputes, treasury, reports, developers, admin.
States: loading/empty/error/success/degraded on every view, permission-aware controls (server enforces regardless), responsive (iPhone 14 verified), DEMO refs labelled honestly, console-error free in browser pass.
Gap: map to real routes at deployment; no per-view SSR yet.
