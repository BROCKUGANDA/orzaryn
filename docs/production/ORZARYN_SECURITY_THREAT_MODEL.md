# ORZARYN — ORZARYN_SECURITY_THREAT_MODEL.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

Threats: unauthenticated agent, cross-org IDOR, budget double-spend (fixed F-4 conditional decrement + race test), quote double-accept (F-5), double settlement (F-6), wallet challenge replay (F-3 single-use), provider impersonation (SF-3 staging claim), webhook forgery (SF-4 HMAC fails closed, secret unset), session theft (hashed opaque tokens, HMAC cookies, scrypt), evidence malware (KI-6 stub), key compromise (no KMS SF-2), supply chain (no CI scanning SF-9), missing headers SF-10.
Controls: default-deny RBAC server-side every request (`userFromCookies` resolves org role — F-1 fix), zod at boundaries, Prisma parameterised, rate limits (in-process SF-7), audit log on all financial/ops actions, emergency pause audited.
Residual: SF-1 unaudited program BLOCKER, SF-3 provider claim, SF-5 no email, SF-6 AV stub.
