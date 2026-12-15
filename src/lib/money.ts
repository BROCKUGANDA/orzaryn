// ORZARYN — money integrity: integer minor units only. NEVER floats (PRD N1/F11).
import { AppError } from "./errors";
import { ASSET_DECIMALS, decimalsForAsset } from "./assets";

export { ASSET_DECIMALS } from "./assets";

export function assertNonNegative(amount: bigint, label = "amount") {
  if (amount < 0n) throw new AppError("VALIDATION_ERROR", `${label} must be >= 0`);
}

/** Checked add: throws on overflow of Number.MAX_SAFE_INTEGER when converting for UI. */
export function addAmounts(...amounts: bigint[]): bigint {
  return amounts.reduce((a, b) => a + b, 0n);
}

/** Checked sub with floor guard. */
export function subAmounts(a: bigint, b: bigint, label = "amount"): bigint {
  const r = a - b;
  if (r < 0n) throw new AppError("VALIDATION_ERROR", `${label} underflow`);
  return r;
}

/** Parse a decimal string like "12.50" into minor units with checked arithmetic. */
export function parseToMinor(decimals: string, asset = "USDC"): bigint {
  const d = ASSET_DECIMALS[asset];
  if (d === undefined) throw new AppError("VALIDATION_ERROR", `Unsupported asset ${asset}`);
  const m = new RegExp(`^(\\d+)(?:\\.(\\d{1,${d}}))?$`).exec(decimals.trim());
  if (!m) throw new AppError("VALIDATION_ERROR", `Invalid decimal amount: ${decimals}`);
  const whole = m[1];
  const frac = (m[2] ?? "").padEnd(d, "0").slice(0, d);
  return BigInt(whole + frac);
}

/** Decimal string -> minor units at an explicit decimal count (chain observations). */
export function decimalToMinor(value: string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new AppError("VALIDATION_ERROR", `Invalid decimals ${decimals}`);
  }
  const m = new RegExp(`^(\\d+)(?:\\.(\\d{1,${Math.max(decimals, 0)}}))?$`).exec(value.trim());
  if (!m) throw new AppError("VALIDATION_ERROR", `Invalid decimal amount: ${value}`);
  const whole = m[1];
  const frac = (m[2] ?? "").padEnd(decimals, "0").slice(0, decimals);
  return BigInt(whole + frac);
}

export { decimalsForAsset };

/** Format minor units as a display string, e.g. 12500000n -> "12.500000" trimmed to "12.5". */
export function formatFromMinor(minor: bigint, asset = "USDC"): string {
  const d = ASSET_DECIMALS[asset] ?? 6;
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const s = abs.toString().padStart(d + 1, "0");
  const whole = s.slice(0, s.length - d);
  const frac = s.slice(s.length - d).replace(/0+$/, "");
  const body = frac ? `${whole}.${frac}` : whole;
  return neg ? `-${body}` : body;
}

/** Percentage of a budget in basis points (integer math). */
export function bpsOf(part: bigint, whole: bigint): number {
  if (whole <= 0n) return 0;
  return Number((part * 10000n) / whole);
}
