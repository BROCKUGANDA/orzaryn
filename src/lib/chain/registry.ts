// ORZARYN — network & asset registry (ADR-009).
// Single source of truth for every chain, asset, mint/contract and settlement
// mode the platform can touch. Nothing in the codebase may hardcode a network
// or an asset string; all lookups go through this module.
//
// HONESTY RULE (unchanged from ADR-001/003/007): this registry declares what is
// *technically* reachable, never what is *settled*. A network is only usable
// when it is enabled by configuration AND has a configured treasury address.
// Until an on-chain escrow programme (or a custody signer) is deployed, escrow
// movements are LEDGER_ONLY and every receipt says so.
import { AppError } from "../errors";
import { env } from "../env";
import { isValidEvmAddress, isValidSolanaAddress } from "./address";
import { decimalsForAsset, isKnownAsset, type AssetSymbol } from "../assets";

export { decimalsForAsset, isKnownAsset };
export type { AssetSymbol };

export type ChainKind = "solana" | "evm";
export type NetworkId =
  | "solana-mainnet"
  | "solana-devnet"
  | "ethereum-mainnet"
  | "ethereum-sepolia"
  | "base-mainnet";

/** How funds move out of escrow on a given network. */
export type SettlementMode =
  /** Escrow is an internal ledger position. No on-chain transfer is claimed. */
  | "LEDGER_ONLY"
  /** An on-chain escrow programme performs the movement (Anchor programme). */
  | "PROGRAM"
  /** A custody signer sweeps the platform treasury and the ledger is authoritative. */
  | "CUSTODIAL";

export interface AssetOnNetwork {
  asset: AssetSymbol;
  decimals: number;
  /** Solana SPL mint address. */
  mint?: string;
  /** EVM ERC-20 contract address (lowercase, 0x-prefixed). */
  contract?: string;
  /** Smallest accepted deposit, minor units. */
  minAmount: bigint;
  /** Largest accepted deposit, minor units. */
  maxAmount: bigint;
  /** Minimum on-chain confirmations before a deposit is credited. */
  confirmations: number;
}

export interface NetworkDef {
  id: NetworkId;
  kind: ChainKind;
  label: string;
  shortLabel: string;
  mainnet: boolean;
  explorerTxUrl: (ref: string) => string;
  explorerAddressUrl: (address: string) => string;
  /** EVM chain id (absent for Solana). */
  chainId?: number;
  nativeAsset: AssetSymbol;
  settlement: SettlementMode;
  /** Env var holding the Alchemy RPC base URL for this network. */
  rpcHostEnv: string;
  /** Env var holding the platform treasury address that receives deposits. */
  treasuryAddressEnv: string;
  assets: AssetOnNetwork[];
}

// ── Canonical addresses ──────────────────────────────────────────────────────

export const SOLANA_USDC_MAINNET_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const SOLANA_USDC_DEVNET_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
export const ETHEREUM_USDC_MAINNET_CONTRACT = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
export const ETHEREUM_USDC_SEPOLIA_CONTRACT = "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238";
export const BASE_USDC_MAINNET_CONTRACT = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

const ETH_MIN = 10n ** 15n; // 0.001 ETH
const ETH_MAX = 10n ** 21n; // 1,000 ETH
const SOL_MIN = 10n ** 8n; // 0.1 SOL
const SOL_MAX = 10n ** 17n; // 100 SOL
const USDC_MIN = 10n ** 4n; // 0.01 USDC
const USDC_MAX = 10n ** 12n; // 1,000,000 USDC

const solanaExplorer = (ref: string) => `https://solscan.io/tx/${ref}`;
const evmExplorer = (host: string) => (ref: string) => `https://${host}/tx/${ref}`;

export const NETWORKS: Record<NetworkId, NetworkDef> = {
  "solana-mainnet": {
    id: "solana-mainnet",
    kind: "solana",
    label: "Solana Mainnet",
    shortLabel: "SOL",
    mainnet: true,
    explorerTxUrl: solanaExplorer,
    explorerAddressUrl: (a) => `https://solscan.io/account/${a}`,
    nativeAsset: "SOL",
    settlement: "LEDGER_ONLY",
    rpcHostEnv: "ALCHEMY_RPC_HOST_SOLANA_MAINNET",
    treasuryAddressEnv: "TREASURY_ADDRESS_SOLANA_MAINNET",
    assets: [
      { asset: "SOL", decimals: 9, minAmount: SOL_MIN, maxAmount: SOL_MAX, confirmations: 1 },
      {
        asset: "USDC",
        decimals: 6,
        mint: SOLANA_USDC_MAINNET_MINT,
        minAmount: USDC_MIN,
        maxAmount: USDC_MAX,
        confirmations: 1,
      },
    ],
  },
  "solana-devnet": {
    id: "solana-devnet",
    kind: "solana",
    label: "Solana Devnet",
    shortLabel: "SOL·dev",
    mainnet: false,
    explorerTxUrl: solanaExplorer,
    explorerAddressUrl: (a) => `https://solscan.io/account/${a}`,
    nativeAsset: "SOL",
    settlement: "LEDGER_ONLY",
    rpcHostEnv: "ALCHEMY_RPC_HOST_SOLANA_DEVNET",
    treasuryAddressEnv: "TREASURY_ADDRESS_SOLANA_DEVNET",
    assets: [
      { asset: "SOL", decimals: 9, minAmount: SOL_MIN, maxAmount: SOL_MAX, confirmations: 1 },
      {
        asset: "USDC",
        decimals: 6,
        mint: SOLANA_USDC_DEVNET_MINT,
        minAmount: USDC_MIN,
        maxAmount: USDC_MAX,
        confirmations: 1,
      },
    ],
  },
  "ethereum-mainnet": {
    id: "ethereum-mainnet",
    kind: "evm",
    label: "Ethereum Mainnet",
    shortLabel: "ETH",
    mainnet: true,
    explorerTxUrl: evmExplorer("etherscan.io"),
    explorerAddressUrl: (a) => `https://etherscan.io/address/${a}`,
    chainId: 1,
    nativeAsset: "ETH",
    settlement: "LEDGER_ONLY",
    rpcHostEnv: "ALCHEMY_RPC_HOST_ETHEREUM_MAINNET",
    treasuryAddressEnv: "TREASURY_ADDRESS_ETHEREUM_MAINNET",
    assets: [
      { asset: "ETH", decimals: 18, minAmount: ETH_MIN, maxAmount: ETH_MAX, confirmations: 12 },
      {
        asset: "USDC",
        decimals: 6,
        contract: ETHEREUM_USDC_MAINNET_CONTRACT,
        minAmount: USDC_MIN,
        maxAmount: USDC_MAX,
        confirmations: 12,
      },
    ],
  },
  "ethereum-sepolia": {
    id: "ethereum-sepolia",
    kind: "evm",
    label: "Ethereum Sepolia",
    shortLabel: "ETH·sep",
    mainnet: false,
    explorerTxUrl: evmExplorer("sepolia.etherscan.io"),
    explorerAddressUrl: (a) => `https://sepolia.etherscan.io/address/${a}`,
    chainId: 11155111,
    nativeAsset: "ETH",
    settlement: "LEDGER_ONLY",
    rpcHostEnv: "ALCHEMY_RPC_HOST_ETHEREUM_SEPOLIA",
    treasuryAddressEnv: "TREASURY_ADDRESS_ETHEREUM_SEPOLIA",
    assets: [
      { asset: "ETH", decimals: 18, minAmount: ETH_MIN, maxAmount: ETH_MAX, confirmations: 3 },
      {
        asset: "USDC",
        decimals: 6,
        contract: ETHEREUM_USDC_SEPOLIA_CONTRACT,
        minAmount: USDC_MIN,
        maxAmount: USDC_MAX,
        confirmations: 3,
      },
    ],
  },
  "base-mainnet": {
    id: "base-mainnet",
    kind: "evm",
    label: "Base Mainnet",
    shortLabel: "BASE",
    mainnet: true,
    explorerTxUrl: evmExplorer("basescan.org"),
    explorerAddressUrl: (a) => `https://basescan.org/address/${a}`,
    chainId: 8453,
    nativeAsset: "ETH",
    settlement: "LEDGER_ONLY",
    rpcHostEnv: "ALCHEMY_RPC_HOST_BASE_MAINNET",
    treasuryAddressEnv: "TREASURY_ADDRESS_BASE_MAINNET",
    assets: [
      { asset: "ETH", decimals: 18, minAmount: ETH_MIN, maxAmount: ETH_MAX, confirmations: 12 },
      {
        asset: "USDC",
        decimals: 6,
        contract: BASE_USDC_MAINNET_CONTRACT,
        minAmount: USDC_MIN,
        maxAmount: USDC_MAX,
        confirmations: 12,
      },
    ],
  },
};

export const NETWORK_IDS = Object.keys(NETWORKS) as NetworkId[];

// ── Lookups ──────────────────────────────────────────────────────────────────

export function getNetwork(id: string): NetworkDef {
  const n = NETWORKS[id as NetworkId];
  if (!n) throw new AppError("VALIDATION_ERROR", `Unknown network ${id}`);
  return n;
}

export function isKnownNetwork(id: string): boolean {
  return id in NETWORKS;
}

export function assetOnNetwork(networkId: string, asset: string): AssetOnNetwork | null {
  return getNetwork(networkId).assets.find((a) => a.asset === asset) ?? null;
}

export function requireAssetOnNetwork(networkId: string, asset: string): AssetOnNetwork {
  const a = assetOnNetwork(networkId, asset);
  if (!a) throw new AppError("VALIDATION_ERROR", `Asset ${asset} is not supported on ${networkId}`);
  return a;
}

// ── Configuration gates ─────────────────────────────────────────────────────

/** Mainnet is opt-in and never inferred from credentials alone. */
export function mainnetEnabled(): boolean {
  return env.MAINNET_ENABLED === true;
}

export function allowedAssets(): AssetSymbol[] {
  const raw = env.PAYMENT_ASSETS ?? "USDC";
  const list = raw
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean) as AssetSymbol[];
  return list.filter((a) => isKnownAsset(a));
}

/** The treasury address that receives deposits on a network (undefined if unset). */
export function treasuryAddressFor(networkId: string): string | undefined {
  const def = getNetwork(networkId);
  const raw = (process.env[def.treasuryAddressEnv] ?? "").trim();
  if (!raw) return undefined;
  if (def.kind === "solana" && !isValidSolanaAddress(raw)) return undefined;
  if (def.kind === "evm" && !isValidEvmAddress(raw)) return undefined;
  return raw;
}

export function rpcHostFor(networkId: string): string | undefined {
  const def = getNetwork(networkId);
  const specific = (process.env[def.rpcHostEnv] ?? "").trim();
  if (specific) return specific;
  // ALCHEMY_RPC_HOST remains the single-host fallback for the configured default network.
  if (networkId === env.NETWORK && env.ALCHEMY_RPC_HOST) return env.ALCHEMY_RPC_HOST;
  return undefined;
}

export interface NetworkAvailability {
  id: NetworkId;
  label: string;
  kind: ChainKind;
  mainnet: boolean;
  settlement: SettlementMode;
  /** Live RPC is reachable in principle (credentials present). */
  rpcConfigured: boolean;
  /** A deposit address exists. */
  treasuryConfigured: boolean;
  /** Deposits may be created on this network right now. */
  enabled: boolean;
  /** Human-readable reason the network is disabled. */
  reason: string | null;
  assets: {
    asset: AssetSymbol;
    decimals: number;
    mint?: string;
    contract?: string;
    minAmount: string;
    maxAmount: string;
    confirmations: number;
  }[];
}

export function networkAvailability(id: NetworkId): NetworkAvailability {
  const def = NETWORKS[id];
  const rpcConfigured = !!env.ALCHEMY_API_KEY && !!rpcHostFor(id);
  const treasuryConfigured = !!treasuryAddressFor(id);
  const assets = def.assets.filter((a) => allowedAssets().includes(a.asset));

  let reason: string | null = null;
  if (def.mainnet && !mainnetEnabled()) {
    reason = "Mainnet payments are disabled (MAINNET_ENABLED is not set).";
  } else if (assets.length === 0) {
    reason = "No enabled assets for this network (PAYMENT_ASSETS).";
  } else if (!treasuryConfigured) {
    reason = `No treasury address configured (${def.treasuryAddressEnv}).`;
  } else if (!rpcConfigured) {
    reason = "Chain RPC not configured (ALCHEMY_API_KEY / RPC host).";
  }

  return {
    id: def.id,
    label: def.label,
    kind: def.kind,
    mainnet: def.mainnet,
    settlement: def.settlement,
    rpcConfigured,
    treasuryConfigured,
    enabled: reason === null,
    reason,
    assets: assets.map((a) => ({
      asset: a.asset,
      decimals: a.decimals,
      mint: a.mint,
      contract: a.contract,
      minAmount: a.minAmount.toString(),
      maxAmount: a.maxAmount.toString(),
      confirmations: a.confirmations,
    })),
  };
}

export function allNetworkAvailability(): NetworkAvailability[] {
  return NETWORK_IDS.map(networkAvailability);
}

/** Assert a (network, asset) pair may be used for a purchase or deposit. */
export function assertNetworkAssetUsable(networkId: string, asset: string): void {
  const def = getNetwork(networkId);
  if (def.mainnet && !mainnetEnabled()) {
    throw new AppError("FORBIDDEN", `Mainnet network ${networkId} is not enabled`);
  }
  const a = requireAssetOnNetwork(networkId, asset);
  if (!allowedAssets().includes(a.asset)) {
    throw new AppError("FORBIDDEN", `Asset ${asset} is not enabled for payments (PAYMENT_ASSETS)`);
  }
}

/** Validate a payout address for a network. Returns the normalised address. */
export function assertPayoutAddress(networkId: string, address: string | null | undefined): string {
  const def = getNetwork(networkId);
  const raw = (address ?? "").trim();
  if (!raw) throw new AppError("VALIDATION_ERROR", `Missing payout address for ${networkId}`);
  if (def.kind === "solana") {
    if (!isValidSolanaAddress(raw)) throw new AppError("VALIDATION_ERROR", `Invalid Solana payout address for ${networkId}`);
    return raw;
  }
  if (!isValidEvmAddress(raw)) throw new AppError("VALIDATION_ERROR", `Invalid EVM payout address for ${networkId}`);
  return raw;
}

/** Human-readable network label, safe for unknown ids. */
export function networkLabel(networkId: string): string {
  return isKnownNetwork(networkId) ? NETWORKS[networkId as NetworkId].label : networkId;
}