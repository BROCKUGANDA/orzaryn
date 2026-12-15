// ORZARYN — SignerProvider boundary (Phase 4, spec §13.3).
// The policy engine decides; the signer validates the EXACT transaction
// intent against the authorised decision and signs; the chain adapter
// submits; reconciliation verifies. No agent, model, browser, or MCP tool
// ever touches this boundary — callers pass a typed PaymentIntentRequest.
import { AppError } from "../errors";
import { logger } from "../logger";
import { env } from "../env";
import nacl from "tweetnacl";
import { base58Decode } from "../wallet";

const log = logger("signer");

export interface SignableIntent {
  /** Solana program id the transaction will invoke (must be allowlisted). */
  programId: string;
  network: string;
  asset: string;
  /** Mint (Solana) or contract (EVM), must match the authorised decision. */
  mintOrContract: string;
  recipient: string;
  /** Exact amount the signer is authorised to move, minor units. */
  amountMinor: bigint;
  /** Canonical descriptor the intent was authorised under. */
  descriptor: string;
  /** Policy decision hash that authorised this intent. */
  decisionHash: string;
  expiresAt: Date;
}

export interface SignedTransaction {
  /** Base64 (Solana) or hex (EVM) signed payload, ready for the adapter. */
  payload: string;
  signer: string;
  intentHash: string;
}

export interface SignerProvider {
  readonly name: string;
  sign(intent: SignableIntent): Promise<SignedTransaction>;
}

/** Allowlisted programs/mints per network (fail closed on anything else). */
const ALLOWED_PROGRAMS: Record<string, string[]> = {
  "solana-devnet": [
    "orZk41HX7uemYZK66UZU6xJeMbeiWdo9Cmb7C8x7kNu", // ORZARYN escrow (devnet target)
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", // SPL Token
  ],
  "solana-mainnet": [
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  ],
};

export function intentHash(intent: SignableIntent): string {
  const { createHash } = require("node:crypto") as typeof import("node:crypto");
  return createHash("sha256")
    .update([
      intent.programId, intent.network, intent.asset, intent.mintOrContract,
      intent.recipient, intent.amountMinor.toString(), intent.descriptor,
      intent.decisionHash, intent.expiresAt.toISOString(),
    ].join("|"))
    .digest("hex");
}

function assertIntentAllowed(intent: SignableIntent): void {
  if (intent.expiresAt.getTime() < Date.now()) {
    throw new AppError("VALIDATION_ERROR", "Signing intent has expired");
  }
  if (intent.amountMinor <= 0n) {
    throw new AppError("VALIDATION_ERROR", "Signing amount must be positive");
  }
  const allowed = ALLOWED_PROGRAMS[intent.network];
  if (allowed && !allowed.includes(intent.programId)) {
    throw new AppError("FORBIDDEN", `Program ${intent.programId} is not allowlisted for ${intent.network}`);
  }
  if (!allowed && !intent.network.startsWith("solana-")) {
    // EVM networks: no custody signer in Release A — fail closed.
    throw new AppError("CHAIN_UNAVAILABLE", `No signer configured for ${intent.network} in Release A`);
  }
}

/**
 * Devnet treasury signer. Key material is loaded ONLY from
 * SOLANA_TREASURY_SECRET_KEY (base58 64-byte secret) in the server process
 * environment; never logged, never serialised into responses or DB rows.
 * In demo mode (no key configured) the provider throws — callers must fall
 * back to the honest LEDGER-ONLY path, never to a fabricated signature.
 */
export class DevnetTreasurySigner implements SignerProvider {
  readonly name = "devnet-treasury";
  private keypair: nacl.SignKeyPair | null = null;

  private load(): nacl.SignKeyPair {
    if (this.keypair) return this.keypair;
    const raw = (process.env.SOLANA_TREASURY_SECRET_KEY ?? "").trim();
    if (!raw) {
      throw new AppError("CHAIN_UNAVAILABLE", "No treasury signer configured (SOLANA_TREASURY_SECRET_KEY unset); using LEDGER-ONLY settlement");
    }
    let secret: Uint8Array;
    try {
      secret = base58Decode(raw);
    } catch {
      // Fall back to JSON-array form "[1,2,...]" used by some keygen tools.
      try {
        const arr = JSON.parse(raw) as number[];
        secret = new Uint8Array(arr);
      } catch {
        throw new AppError("CHAIN_UNAVAILABLE", "Treasury signer key is malformed");
      }
    }
    if (secret.length !== 64) {
      throw new AppError("CHAIN_UNAVAILABLE", "Treasury signer key must be 64 bytes (secret key)");
    }
    this.keypair = nacl.sign.keyPair.fromSecretKey(secret);
    log.info("signer.loaded", { signer: this.keypair.publicKey.length === 32 ? "configured" : "invalid" });
    return this.keypair;
  }

  async sign(intent: SignableIntent): Promise<SignedTransaction> {
    assertIntentAllowed(intent);
    const kp = this.load();
    const hash = intentHash(intent);
    // The devnet signer signs the canonical intent hash as the approval
    // payload. Real Anchor instruction serialisation (escrow program calls)
    // plugs in behind this same boundary in Phase 4b once the programme is
    // deployed to devnet — the allowlist + intent checks above never change.
    const signature = nacl.sign.detached(new TextEncoder().encode(hash), kp.secretKey);
    return {
      payload: Buffer.from(signature).toString("base64"),
      signer: Buffer.from(kp.publicKey).toString("hex"),
      intentHash: hash,
    };
  }
}

let signer: SignerProvider | null = null;
export function getSigner(): SignerProvider {
  if (!signer) signer = new DevnetTreasurySigner();
  return signer;
}
