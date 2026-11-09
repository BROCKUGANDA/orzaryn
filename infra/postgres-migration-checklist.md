# Postgres migration checklist (ADR-005)
1. Set DATABASE_URL=postgresql://... (Prisma provider swap in schema.prisma: sqlite->postgresql).
2. `npx prisma migrate dev --name prod_baseline` from a SQLite dump; verify BigInt -> bigint, cuid -> text.
3. Replace conditional-decrement reservation with SELECT FOR UPDATE on Mandate row (SQLite path stays single-writer until then).
4. Move rate limiter to Redis (src/lib/ratelimit.ts adapter) — never cache authz decisions beyond TTL.
5. Dual-write window: write SQLite + Postgres, reconcile, flip reads, drop SQLite.
6. Test: pg restore drill, failover mid-tx, idempotent retry (controls 521-533 in ORZARYN_CONTROL_REGISTER.md).
