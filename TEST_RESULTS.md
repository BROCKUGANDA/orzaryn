# ORZARYN — Test Results (2026-12-14)

**Environment:** Windows host, Node v26.7.0, Bun 1.4.2 (`%USERPROFILE%\.bun\bin`),
PostgreSQL 17 user instance (`%LOCALAPPDATA%\orzaryn_pg`, :5432), DB `orzaryn`.

## Commands run

| Command | Result |
|---|---|
| `bunx tsc --noEmit` | **0 errors** (was 10 at baseline) |
| `bun test` | **41 pass / 0 fail** across 6 files |
| `bunx prisma generate` | OK (client v6.19.2) |
| `bunx prisma migrate deploy` (clean DB `orzaryn_clean_check`) | **3/3 applied** |
| `bunx prisma migrate deploy` (dev DB, after baseline-resolve) | OK (3rd migration applied) |

Baseline (before refactor): tsc 10 errors; DB suites unreachable (Postgres
stale-pid, restarted); 13 DB-free tests passing.

## Suites

- `tests/unit.test.ts` (10) — money (incl. multi-asset parse), canonical hashing, RBAC, challenge binding. PASS
- `tests/metadata.test.ts` (3) — alternates/OG URL resolution (now imports `src/app/metadata`). PASS
- `tests/integration.test.ts` (6) — policy APPROVE/REQUIRE_APPROVAL/DENY, revoked-agent immediacy, concurrent reservation race. PASS
- `tests/outbox.test.ts` (7) — header parse, loopback HMAC delivery, retry/DLQ, no-subscriber record, escrow_confirmed stamping + ordering tolerance. PASS
- `tests/safety-milestone.test.ts` (9) — settlement-safety gates, simulator no-reserve, milestone release/idempotency, quote tamper, invitation binding. PASS
- `tests/security-phase2.test.ts` (6, NEW) — provider key issue/resolve/revoke/expire, scope enforcement, login lockout + stealth signup, pure-policy decisions (threshold, expiry, stale version, determinism). PASS

## Not run

- `bun run build` (Next standalone) — NOT RUN in this session (tsc + tests green;
  `ignoreBuildErrors` removed so the build will now typecheck for real). Run in CI.
- `scripts/demo-scenario.ts` E2E — NOT RUN (needs seeded server; script unchanged).
- Anchor tests — NOT RUN (validator toolchains broken ×3; devnet run blocked on funded payer).
- Playwright — no config/specs exist; NOT IMPLEMENTED.

## Notes

- Test DB was baselined with `prisma migrate resolve --applied` for the two
  pre-existing migrations (the dev DB had tables without history — the P3005
  drift the audit flagged). Fresh environments need no such step.
- Outbox tests log two expected `subscriber_http_500` warnings (retry/DLQ path).
