# ORZARYN — ORZARYN_INCIDENT_RESPONSE.md
**Status: DEMO / LEDGER-ONLY — NOT MAINNET READY** · Updated 2026-11-07 · Sources: `prisma/schema.prisma` (29 models, 528 lines), `src/lib/*`, `docs/status/*.md`, `program/orzaryn-escrow/` (compiled, localnet smoke only, unaudited — Gate G2 BLOCKED).
**Honest rule:** anything marked DEMO/LEDGER-ONLY must not be presented as live onchain settlement. Alchemy = solana-devnet read path LIVE VERIFIED; Agent Wallet signing UNVERIFIED (ADR-007); escrow submission fails closed to `LEDGER-ONLY:` refs.

Playbooks in `docs/ops/INCIDENT_PLAYBOOKS.md` (9). First lever: `POST /api/ops {action:"pause",reason}` (audited, OWNER/ADMIN) halts new WOs. In-flight: complete or refund via dispute path; reconcile to 0 mismatches.
Scenarios: RPC outage (breaker + LEDGER-ONLY fail-closed), webhook flood (dedup + DLQ replay), DLQ growth (alert G8 missing — manual admin console), DB outage (snapshot restore, G9 undrilled), key compromise (revoke ApiKey = instant block, verified), program bug (no mainnet authority; localnet only).
On-call: health endpoint, admin console DLQ/reconcile buttons. Post-incident: AuditLog review, reconciliation run, ledger CSV export.
