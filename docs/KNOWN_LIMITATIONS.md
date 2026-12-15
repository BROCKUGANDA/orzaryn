# ORZARYN — Known Limitations (2026-12-14)

Every item is labelled honestly; none is presented as available.

- **Anchor escrow NOT DEPLOYED.** Behaviour suite NOT RUN. All settlements are
  `LEDGER_ONLY` until a funded devnet deployment proves otherwise.
- **x402 / MPP NOT IMPLEMENTED.** Spike-gated on facilitator verification.
- **Agent Wallet signing UNVERIFIED** (ADR-007/G3). No agent-side signing.
- **MCP wire protocol NOT IMPLEMENTED.** HTTP tool API with MCP-compatible
  semantics only. No public SDK package (`src/lib/client.ts` is internal).
- **Single-process only.** In-process workers + in-process rate limiter;
  multi-instance deployment is unsafe until extracted (DB leases mitigate
  workers, not the limiter). Docker compose is experimental; systemd/Bun is canonical.
- **Evidence scanning NOT IMPLEMENTED.** Fail-closed UNSCANNED hook only (KI-6).
- **Email delivery NOT CONFIGURED.** Mailer adapter reports not-delivered;
  invitations are returned in-app only.
- **No SSO/passkeys, no email verification flow.** Password auth + lockout only.
- **Single-route `?view=` router** (ADR-008). No per-route SSR/metadata;
  real App Router routes are a pilot item.
- **Provider portal is minimal** (key connect + order actions). No self-serve
  catalog editing, payout settings UI, or dispute-response surface.
- **Mainnet blocked** (`MAINNET_ENABLED=false`): gates G2/G5/G7/G11 open.
- **EVM networks registered but disabled** until testnet contract tests pass.
- **Playwright E2E absent.** `scripts/demo-scenario.ts` is the headless journey.
- `next build` not run in the refactor session (tsc+tests green; CI must confirm).
