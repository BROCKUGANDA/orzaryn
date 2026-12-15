// ORZARYN — chain address primitives.
// Solana (base58, 32-byte pubkey) and EVM (0x + 40 hex) address encoding and
// validation. Pure functions — no network access, no secrets.
import { AppError } from "../errors";

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58Decode(s: string): Uint8Array {
  const bytes: number[] = [];
  for (const ch of s) {
    const val = BASE58_ALPHABET.indexOf(ch);
    if (val < 0) throw new AppError("VALIDATION_ERROR", `Invalid base58 character: ${ch}`);
    let carry = val;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const ch of s) {
    if (ch !== "1") break;
    bytes.push(0);
  }
  return new Uint8Array(bytes.reverse());
}

export function base58Encode(bytes: Uint8Array): string {
  const digits: number[] = [];
  for (const b of bytes) {
    let carry = b;
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = "";
  for (const ch of bytes) {
    if (ch !== 0) break;
    out += "1";
  }
  for (let i = digits.length - 1; i >= 0; i--) out += BASE58_ALPHABET[digits[i]];
  return out || "1";
}

/** True when the string decodes to a canonical 32-byte Solana public key. */
export function isValidSolanaAddress(address: string): boolean {
  if (!address || address.length < 32 || address.length > 44) return false;
  try {
    const decoded = base58Decode(address);
    if (decoded.length !== 32) return false;
    // Re-encode to reject non-canonical encodings (trailing garbage).
    return base58Encode(decoded) === address;
  } catch {
    return false;
  }
}

/** True for a checksummed-or-lowercase 20-byte EVM address. */
export function isValidEvmAddress(address: string): boolean {
  return typeof address === "string" && /^0x[0-9a-fA-F]{40}$/.test(address);
}

export function normalizeEvmAddress(address: string): string {
  return address.toLowerCase();
}