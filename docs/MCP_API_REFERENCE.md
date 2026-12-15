# ORZARYN — Agent Tool API Reference (2026-12-14)

**Protocol honesty:** `POST /api/mcp` is an HTTP JSON tool API with
MCP-compatible semantics (same tool names/concepts, authenticated agent
context). It is **not** the MCP wire protocol — there is no JSON-RPC
`initialize`/`tools/list` handshake and no stdio/SSE transport. A real MCP
SDK endpoint is a Release B (pilot) item; do not claim MCP-protocol support
beyond semantics until it ships.

## Auth

- Agent tools: `x-orz-key: <ozk_id>.<secret>` (scoped, hashed, expiry-enforced).
- Provider tool (`accept_or_reject_quote`): `x-orz-provider-key: <ozp_id>.<secret>`.
- No anonymous enumeration: `GET /api/mcp` requires a key.

## Tools (agent)

| Tool | Input | Effect |
|---|---|---|
| `discover_services` | `{category?}` | Mandate-permitted LISTED services only |
| `get_service_details` | `{serviceId}` | Service + provider + terms hash |
| `request_quote` | `{serviceId, requirements?}` | ISSUED quote (24h), hash-bound |
| `submit_proposal` | `{quotePublicId}` | Policy evaluation → APPROVED / PENDING_APPROVAL (atomic reservation) / DENY |
| `inspect_mandate` | `{}` | Active mandate limits/budgets |
| `get_budget_status` | `{}` | Availability + period usage |
| `get_work_order` | `{publicId}` | State + recent events (own orders only) |
| `get_evidence_state` | `{publicId}` | Evidence versions + hashes |
| `request_approval` | `{publicId, note}` | Creates hash-bound Approval entity (PENDING_APPROVAL only) |
| `cancel_work_order` / `request_cancellation` | `{publicId, reason}` | Guarded cancel transition |
| `get_settlement_receipt` | `{publicId}` | Receipts incl. `settlementMode` |

## Tools (provider)

| Tool | Auth | Effect |
|---|---|---|
| `accept_or_reject_quote` | provider key (`order:accept`) | Accept funded order, or reject (reason → dispute path) |

## Never exposed to agents

`approve_purchase`, `change_mandate`, `move_treasury_funds`, `settle_order` —
human approval and signer actions have separate authority paths.

## Errors

Uniform envelope `{ok, data|error:{code,message,details}, requestId}`.
Stable codes incl. `POLICY_DENIED`, `QUOTE_EXPIRED`, `INSUFFICIENT_BUDGET`,
`PAYMENT_PENDING`, `IDEMPOTENCY_REPLAY`, `PROVIDER_NOT_APPROVED`, `FORBIDDEN`.
