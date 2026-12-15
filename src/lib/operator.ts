// ORZARYN — platform operator authority (Phase 2, fixes SF-8).
// Global powers (emergency pause, DLQ replay, provider approval/suspension)
// belong to platform operators, NOT to any tenant's OWNER/ADMIN. Operators
// are pinned by email in PLATFORM_OPERATOR_EMAILS (comma-separated). With no
// operators configured the powers are unavailable (fail closed) except in
// demo mode, where the seeded demo owner is treated as operator so the demo
// remains operable — and demo operators can never touch global state in a
// production-configured deployment.
import { env, chainMode } from "./env";
import { AppError } from "./errors";
import type { Principal } from "./auth";

export function operatorEmails(): string[] {
  return (env.PLATFORM_OPERATOR_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isPlatformOperator(p: Principal | null): boolean {
  if (!p || p.kind !== "USER") return false;
  if (operatorEmails().includes(p.email.toLowerCase())) return true;
  // Demo-only affordance: keeps the single-process demo operable without
  // weakening production.chainMode is "demo" only when no Alchemy key is set,
  // and APP_ENV production deployments must pin explicit operators.
  if (env.APP_ENV !== "production" && chainMode === "demo" && p.role === "OWNER") return true;
  return false;
}

export function requirePlatformOperator(p: Principal): void {
  if (!isPlatformOperator(p)) {
    throw new AppError("FORBIDDEN", "Platform operator authority required");
  }
}
