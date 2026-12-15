// ORZARYN — chain-provider interface (ADR-001). Vendor-neutral; Solana and EVM
// implementations stay distinct (Alchemy's EVM rollup ≠ Solana infrastructure).
import type { CircuitBreaker } from "../reliability";

export interface ChainCapabilities {
  network: string;
  mode: "live" | "demo";
  rpc: boolean;
  accountReads: boolean;
  programDataReads: boolean;
  transactionSubmission: boolean;
  simulation: boolean;
  signatureStatus: boolean;
  finalityTracking: boolean;
  eventSubscriptions: boolean;
  historicalReconciliation: boolean;
  /** ADR-007: Agent Wallet signing is UNVERIFIED until probed in staging. */
  agentWalletSigning: "UNVERIFIED" | "SUPPORTED" | "UNSUPPORTED";
  notes: string[];
}

export interface ChainHealth {
  healthy: boolean;
  mode: "live" | "demo";
  detail: string;
  latencyMs?: number;
}

export interface SignatureStatus {
  signature: string;
  status: "FINALIZED" | "CONFIRMED" | "PROCESSING" | "NOT_FOUND" | "FAILED";
  slot?: number;
  error?: string;
}

export interface SubmitResult {
  /** DEMO:<id> when simulating; LEDGER-ONLY:<descriptor> when the escrow programme
   *  is not deployed yet (KI-1/ADR-003); real signature when a live transaction is sent. */
  reference: string;
  mode: "live" | "demo";
  simulated: boolean;
  /** Present when the result is NOT an onchain confirmation — callers must surface it. */
  note?: string;
}

/** One observed inbound transfer (ADR-009 payment-intent matching). */
export interface DepositObservation {
  /** Chain transaction reference (signature / hash). Empty string = unusable. */
  txRef: string;
  /** Amount in asset minor units. */
  amountMinor: bigint;
  /** Block height or slot as a string (decimal on Solana, hex on EVM). */
  blockRef: string;
  /** Sender address (lowercased on EVM). */
  from: string;
}

export interface ChainProvider {
  readonly name: string;
  readonly network: string;
  breaker: CircuitBreaker;
  health(): Promise<ChainHealth>;
  getSlot(): Promise<{ slot: number; mode: "live" | "demo" }>;
  getBalance(address: string, mint?: string): Promise<{ minor: bigint; mode: "live" | "demo" }>;
  getSignatureStatus(signature: string): Promise<SignatureStatus>;
  /** Signed transaction (base64) submission. Callers must never blind-rebroadcast. */
  submitTransaction(base64Tx: string): Promise<SubmitResult>;
  verifyWebhookSignature(rawBody: string, signatureHeader: string | null): boolean;
  capabilities(): ChainCapabilities;
  /** ADR-009: enumerate inbound transfers to an address for payment-intent matching.
   *  Throw in demo mode; callers must fail closed (never credit on trust). */
  scanIncomingDeposits(opts: {
    address: string;
    asset: string;
    fromBlock?: number;
  }): Promise<DepositObservation[]>;
}
