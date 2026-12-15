# ORZARYN — Architecture (2026-12-14)

C4-style overview of the as-built system. Single-process topology (ADR-006);
extracted workers are a gated pilot item.

## Context

```
Agent (MCP/HTTP tool API, x-orz-key)
Buyer operator (browser, session cookie)
Provider (portal, ozp_ scoped key)
        │
        ▼
┌─────────────────────────────────────────────────────────────┐
│ ORZARYN web process (Next.js 16, Bun standalone, systemd)   │
│  src/app/api/**  route handlers (api() wrapper: auth,      │
│                  RBAC, rate-limit, idempotency, envelope)  │
│  src/lib/policy.ts        deterministic engine (pure core) │
│  src/lib/workorder.ts     state machine (sole mutation)    │
│  src/lib/ledger.ts        double-entry, idempotent posts   │
│  src/lib/settlement-safety.ts  13 pre-settlement checks    │
│  src/lib/payments.ts      payment intents (ADR-009)        │
│  src/lib/signer/          SignerProvider boundary          │
│  src/lib/chain/           provider router + Alchemy Solana/EVM │
│  src/lib/events.ts        inbox/outbox/DLQ/sweeps/reconcile │
│  src/instrumentation.ts   worker boot (5s tick, 60s recon) │
└──────────────┬──────────────────┬───────────────────────────┘
               │                  │
        PostgreSQL 17        Alchemy RPC (Solana devnet default;
        (Prisma, migrations)  EVM networks registered, disabled
               │                  unless configured)
        Anchor escrow program (compiled; devnet deploy pending)
```

## Module boundaries (one-way)

Routes → domain libs (`policy`, `workorder`, `ledger`, `approval`,
`provider-auth`, `payments`) → adapters (`chain/*`, `signer/*`, `mailer`).
Routes never import vendor SDKs directly; agents never reach `chain/*` or
`signer/*`. Money writes are guarded by settlement-safety + idempotency keys.

## Trust boundaries

- **Agent key** (`ozk_`) — scoped, hashed, expiry-enforced; can propose, never approve/fund.
- **Provider key** (`ozp_`) — scoped (`evidence:submit`, `order:accept`, `order:read`); acts only on own orders.
- **User session** — scrypt + HMAC cookie; role re-resolved per request; lockout after 5 failures.
- **Platform operator** — env-pinned emails; only role that can pause the platform or approve providers.
- **Signer** — server-only keypair (env); validates intent against policy decision; no agent/browser access.

## Settlement honesty

Every receipt carries `settlementMode` (LEDGER_ONLY until the Anchor program
is deployed and verified). DEMO refs are never presented as confirmations.
Mainnet is fail-closed (`MAINNET_ENABLED=false`).
