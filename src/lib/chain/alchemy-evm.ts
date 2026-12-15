// ORZARYN — Alchemy EVM adapter (ADR-009).
// Implements the ChainProvider contract for Ethereum-family networks (Ethereum,
// Base). Deliberately separate from the Solana adapter: an EVM rollup is not
// Solana infrastructure, and mixing them would blur the honesty guarantees.
//
// Same honesty contract as the Solana adapter: without a deployed escrow
// programme or a custody signer, escrow movements are recorded as explicit
// LEDGER-ONLY ledger operations — never presented as on-chain transfers.
import { randomUUID } from "node:crypto";
import { env } from "../env";
import { logger } from "../logger";
import { CircuitBreaker, retry, withTimeout } from "../reliability";
import { hmac, safeEqualHex } from "../crypto";
import { decimalToMinor } from "../money";
import {
  assetOnNetwork,
  getNetwork,
  rpcHostFor,
  type NetworkId,
} from "./registry";
import type {
  ChainCapabilities,
  ChainHealth,
  ChainProvider,
  DepositObservation,
  SignatureStatus,
  SubmitResult,
} from "./provider";

const log = logger("chain:alchemy-evm");
const TIMEOUT_MS = 12_000;

/** ERC-20 `balanceOf(address)` selector. */
const BALANCE_OF_SELECTOR = "0x70a08231";

function hexToBigInt(hex: string): bigint {
  const v = hex.startsWith("0x") ? hex.slice(2) : hex;
  return v.length === 0 ? 0n : BigInt("0x" + v);
}

function bigIntToHex(value: bigint): string {
  return "0x" + value.toString(16);
}

export class AlchemyEvmProvider implements ChainProvider {
  readonly name = "alchemy-evm";
  readonly network: NetworkId;
  breaker: CircuitBreaker;

  constructor(network: NetworkId) {
    this.network = network;
    this.breaker = new CircuitBreaker(`alchemy-evm:${network}`, 4, 15_000);
  }

  private get rpcUrl(): string | null {
    if (!env.ALCHEMY_API_KEY) return null;
    const host = rpcHostFor(this.network);
    if (!host) return null;
    return `${host}/${env.ALCHEMY_API_KEY}`;
  }

  private async rpc<T>(method: string, params: unknown[]): Promise<T> {
    const url = this.rpcUrl;
    if (!url) throw new Error("demo_mode");
    const body = JSON.stringify({ jsonrpc: "2.0", id: "orz", method, params });
    const res = await withTimeout(
      fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        cache: "no-store",
      }),
      TIMEOUT_MS,
      `rpc:${method}`,
    );
    if (!res.ok) throw new Error(`rpc_http_${res.status}`);
    const json = (await res.json()) as { result?: T; error?: { message: string } };
    if (json.error) throw new Error(`rpc_error:${json.error.message}`);
    return json.result as T;
  }

  private async rpcWithRetry<T>(method: string, params: unknown[]): Promise<T> {
    return this.breaker.exec(() =>
      retry(() => this.rpc<T>(method, params), {
        attempts: 3,
        label: `rpc:${method}`,
        retryOn: (e) => {
          const msg = e instanceof Error ? e.message : "";
          return !(msg.startsWith("rpc_error") || msg.startsWith("demo_mode"));
        },
      }),
    );
  }

  async health(): Promise<ChainHealth> {
    if (!this.rpcUrl) {
      return {
        healthy: false,
        mode: "demo",
        detail: `DEMO mode — no Alchemy credentials for ${this.network}; chain state is simulated and clearly labelled`,
      };
    }
    const started = Date.now();
    try {
      const chainId = await this.rpcWithRetry<string>("eth_chainId", []);
      const expected = getNetwork(this.network).chainId;
      const ok = expected === undefined || Number(chainId) === expected;
      return {
        healthy: ok,
        mode: "live",
        detail: ok
          ? `Alchemy EVM RPC healthy (${this.network}, chainId ${Number(chainId)})`
          : `chainId mismatch: got ${Number(chainId)}, expected ${expected}`,
        latencyMs: Date.now() - started,
      };
    } catch (e) {
      return {
        healthy: false,
        mode: "live",
        detail: `RPC unreachable: ${e instanceof Error ? e.message : "unknown"}`,
      };
    }
  }

  async getSlot(): Promise<{ slot: number; mode: "live" | "demo" }> {
    if (!this.rpcUrl) return { slot: 0, mode: "demo" };
    const hex = await this.rpcWithRetry<string>("eth_blockNumber", []);
    return { slot: Number(hexToBigInt(hex)), mode: "live" };
  }

  async getBalance(address: string, asset?: string): Promise<{ minor: bigint; mode: "live" | "demo" }> {
    if (!this.rpcUrl) return { minor: 0n, mode: "demo" };
    const def = getNetwork(this.network);
    const sym = asset ?? def.nativeAsset;
    const assetDef = assetOnNetwork(this.network, sym);
    if (!assetDef) return { minor: 0n, mode: "demo" };

    if (!assetDef.contract) {
      // Native coin balance (wei).
      const hex = await this.rpcWithRetry<string>("eth_getBalance", [address, "latest"]);
      return { minor: hexToBigInt(hex), mode: "live" };
    }

    // ERC-20 balanceOf.
    const data = BALANCE_OF_SELECTOR + address.replace(/^0x/, "").toLowerCase().padStart(64, "0");
    const hex = await this.rpcWithRetry<string>("eth_call", [
      { to: assetDef.contract, data },
      "latest",
    ]);
    return { minor: hexToBigInt(hex), mode: "live" };
  }

  async getSignatureStatus(signature: string): Promise<SignatureStatus> {
    if (!this.rpcUrl) return { signature, status: "NOT_FOUND", error: "demo mode" };
    const receipt = await this.rpcWithRetry<{
      status?: string;
      blockNumber?: string;
    } | null>("eth_getTransactionReceipt", [signature]);
    if (!receipt) return { signature, status: "PROCESSING" };
    if (receipt.status && receipt.status !== "0x1" && receipt.status !== "0x0") {
      return { signature, status: "FAILED", error: `unexpected status ${receipt.status}` };
    }
    if (receipt.status === "0x0") {
      return { signature, status: "FAILED", error: "transaction reverted", slot: Number(hexToBigInt(receipt.blockNumber ?? "0x0")) };
    }
    // A mined receipt is CONFIRMED, not final: finality needs the network's
    // confirmation depth (registry). Never claim FINALIZED from a receipt alone.
    const slot = Number(hexToBigInt(receipt.blockNumber ?? "0x0"));
    try {
      const latest = await this.getSlot();
      const required = getNetwork(this.network).assets[0]?.confirmations ?? 1;
      return {
        signature,
        status: latest.slot >= slot + Math.max(0, required - 1) ? "FINALIZED" : "CONFIRMED",
        slot,
      };
    } catch {
      return { signature, status: "CONFIRMED", slot };
    }
  }

  async submitTransaction(base64Tx: string): Promise<SubmitResult> {
    if (!this.rpcUrl) {
      return { reference: `DEMO:${randomUUID()}`, mode: "demo", simulated: true };
    }
    const decoded = Buffer.from(base64Tx, "base64").toString("utf8");
    if (/^[\x20-\x7e\r\n]+$/.test(decoded)) {
      // ASCII descriptor — NOT a signed transaction. Record it as an explicit
      // off-chain ledger operation rather than attempting a doomed send.
      log.warn("submit.ledger_only", { network: this.network, descriptor: decoded.slice(0, 120) });
      return {
        reference: `LEDGER-ONLY:${decoded}`,
        mode: "live",
        simulated: false,
        note: "Off-chain ledger operation — no custody signer or on-chain escrow programme is configured; no transaction was sent and none is claimed.",
      };
    }
    // eth_sendRawTransaction expects hex-encoded signed bytes (0x-prefixed),
    // never base64. Convert; a value already hex passes through unchanged.
    const hexTx = base64Tx.startsWith("0x")
      ? base64Tx
      : "0x" + Buffer.from(base64Tx, "base64").toString("hex");
    const hash = await this.rpcWithRetry<string>("eth_sendRawTransaction", [hexTx]);
    log.info("tx.submitted", { network: this.network, hash });
    return { reference: hash, mode: "live", simulated: false };
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string | null): boolean {
    if (!env.ALCHEMY_WEBHOOK_SECRET) {
      log.warn("webhook.no_secret_configured", { network: this.network });
      return false;
    }
    if (!signatureHeader) return false;
    const expected = hmac(env.ALCHEMY_WEBHOOK_SECRET, rawBody);
    return signatureHeader.length === expected.length && safeEqualHex(signatureHeader, expected);
  }

  /**
   * Enumerate inbound transfers to the treasury address using Alchemy's
   * asset-transfer index. Only transfers of the requested asset are returned.
   */
  async scanIncomingDeposits(opts: {
    address: string;
    asset: string;
    fromBlock?: number;
  }): Promise<DepositObservation[]> {
    if (!this.rpcUrl) throw new Error("demo_mode");
    const def = getNetwork(this.network);
    const assetDef = assetOnNetwork(this.network, opts.asset);
    if (!assetDef) throw new Error(`unsupported_asset:${opts.asset}`);

    const params: Record<string, unknown> = {
      fromBlock: opts.fromBlock !== undefined ? bigIntToHex(BigInt(opts.fromBlock)) : "0x0",
      toBlock: "latest",
      toAddress: opts.address,
      category: ["external", "internal", "erc20", "erc721"],
      excludeZeroValue: true,
      withMetadata: false,
      maxCount: "0x3e8",
      order: "asc",
    };

    const res = await this.rpcWithRetry<{
      transfers?: {
        hash?: string;
        uniqueId?: string;
        from?: string;
        to?: string;
        value?: number | string;
        asset?: string;
        category?: string;
        blockNum?: string;
      }[];
    }>("alchemy_getAssetTransfers", [params]);

    const out: DepositObservation[] = [];
    for (const t of res?.transfers ?? []) {
      if (!t.value || t.value === 0) continue;
      const to = (t.to ?? "").toLowerCase();
      if (to !== opts.address.toLowerCase()) continue;
      const from = (t.from ?? "").toLowerCase();
      if (from === to) continue; // ignore self-transfers

      let decimals: number;
      if (!assetDef.contract) {
        // Native coin transfer.
        if (t.category === "erc20" || t.category === "erc721") continue;
        if ((t.asset ?? "").toUpperCase() !== def.nativeAsset) continue;
        decimals = assetDef.decimals;
      } else {
        if (t.category !== "erc20") continue;
        if ((t.asset ?? "").toLowerCase() !== assetDef.contract) continue;
        decimals = assetDef.decimals;
      }

      const raw = typeof t.value === "number" ? t.value.toFixed(decimals) : String(t.value);
      const amountMinor = decimalToMinor(raw, decimals);
      if (amountMinor <= 0n) continue;

      out.push({
        txRef: t.uniqueId && t.uniqueId.includes(":") ? t.uniqueId.split(":")[1] : (t.hash ?? ""),
        amountMinor,
        blockRef: t.blockNum ?? "0x0",
        from,
      });
    }
    return out;
  }

  capabilities(): ChainCapabilities {
    const live = !!this.rpcUrl;
    return {
      network: this.network,
      mode: live ? "live" : "demo",
      rpc: live,
      accountReads: live,
      programDataReads: live,
      transactionSubmission: live,
      simulation: live,
      signatureStatus: live,
      finalityTracking: live,
      eventSubscriptions: !!env.ALCHEMY_WEBHOOK_SECRET,
      historicalReconciliation: live,
      agentWalletSigning: "UNVERIFIED",
      notes: [
        `Alchemy app id: ${env.ALCHEMY_APP_ID ?? "not configured"}`,
        "Escrow movements are LEDGER-ONLY until an on-chain escrow programme or custody signer is configured; no on-chain settlement is claimed.",
        "Agent Wallet program signing support requires staging verification (ADR-007).",
      ],
    };
  }
}