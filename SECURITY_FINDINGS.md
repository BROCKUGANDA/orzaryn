# ORZARYN — Security Findings (updated 2026-12-14)

Supersedes disposition-age in `docs/status/SECURITY_FINDINGS.md` (SF-1…10).
Status labels: FIXED / PARTIAL / OPEN.

| ID | Finding | Status | Evidence |
|---|---|---|---|
| SF-1 | Role re-resolved per request (session fixation) | FIXED (pre-existing) | `auth.ts` membership lookup per request |
| SF-2 | No KMS/secret management | OPEN | Secrets still env/file-based; signer key env-only. G5 remains a pilot gate. |
| SF-3 | Provider auth = knowing a UUID (`x-orz-provider`) | **FIXED** | Scoped `ozp_` keys (`provider-auth.ts`); claim deleted from evidence/transition/MCP; wallet/contact redaction on `GET /providers/[id]`; tests in `security-phase2.test.ts` |
| SF-4 | Webhook secret unset ⇒ dead-letter | PARTIAL | Verification still fails closed; provisioning/rotation is an external ops input (KI-2) |
| SF-5 | No email verification/delivery | PARTIAL | Mailer adapter contract live; default adapter honestly reports not-delivered; real provider unconfigured |
| SF-6 | No malware scan on evidence | PARTIAL | Magic-byte sniffing + `scanStatus` QUARANTINED/UNSCANNED fail-closed hook; real scanner NOT IMPLEMENTED (KI-6) |
| SF-7 | In-process rate limiter | PARTIAL | Per-IP + per-account login throttles added; limiter still in-process (single-process topology documented; Postgres-backed limiter is a pilot item) |
| SF-8 | Tenant admin = platform admin | **FIXED** | `operator.ts`: global powers need platform-operator authority (env-pinned; demo OWNER only off-production); provider review + `/api/ops` gated |
| SF-9 | Non-blocking security CI | **FIXED** | `security.yml` blocking (audit + checksummed gitleaks); CI pinned Bun/Postgres/blocking tsc |
| SF-10 | Committed secret prefixes in DEPLOY.md | PARTIAL | Audit found none present in-tree at refactor time; placeholder `SESSION_SECRET` now rejected by env validation; seed gated off production |

## Additional fixes this programme

- Login lockout (5 failures → LOCKED), dummy-hash compare, stealth signup (no enumeration).
- Agent signer proof required (`AGENT_SIGNER` challenge) before ACTIVE/verified.
- ApiKey scopes + expiry enforced; per-key revoke/rotate.
- Idempotency: (principal,key) scoping, expiry honoured, concurrent-duplicate replay (no 500s).
- Policy decisions persisted with canonical hashes; mandate versioning (stale edits conflict).
- Approval entities: payload-hash binding, expiry, maker-checker, reject-reason required.
- Treasury credits only on observed on-chain transfers (payment intents).
- Anchor escrow: agent binding, committed_total, pinned ATAs, restricted disputes.
- Security headers (Next + Caddy), SQL logging off in prod, 44px targets.

## Still open (must not be claimed otherwise)

Independent contract audit (G2) · Agent Wallet probe (G3) · legal opinion (G7) ·
KMS (G5) · mainnet approval (G11) · real mailer/scanner adapters · Postgres-backed
rate limiter · secret rotation of the chat-transited Alchemy key (KI-2).
