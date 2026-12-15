// ORZARYN — chain provider router (ADR-009).
// One entry point for every chain-touching call site. The provider is selected
// by network id, so Solana and EVM implementations never cross-talk.
import { env } from "../env";
import { logger } from "../logger";
import { NETWORKS, getNetwork, type NetworkId } from "./registry";
import { AlchemySolanaProvider } from "./alchemy-solana";
import { AlchemyEvmProvider } from "./alchemy-evm";
import type { ChainProvider } from "./provider";

export type { ChainProvider };
export * from "./registry";

const log = logger("chain");
const providers = new Map<string, ChainProvider>();

function resolveNetworkId(networkId?: string): NetworkId {
  const candidate = networkId ?? env.NETWORK;
  if (candidate in NETWORKS) return candidate as NetworkId;
  log.warn("chain.unknown_network", { requested: candidate, fallback: "solana-devnet" });
  return "solana-devnet";
}

/** The provider for a network (defaults to the configured default network). */
export function getChainProvider(networkId?: string): ChainProvider {
  const id = resolveNetworkId(networkId);
  const existing = providers.get(id);
  if (existing) return existing;
  const def = getNetwork(id);
  const provider: ChainProvider =
    def.kind === "solana" ? new AlchemySolanaProvider(id) : new AlchemyEvmProvider(id);
  providers.set(id, provider);
  return provider;
}

/** Every configured provider — used by health/ops endpoints. */
export function getChainProviders(): ChainProvider[] {
  return Object.keys(NETWORKS).map((id) => getChainProvider(id));
}

/** Providers for networks that are actually usable right now. */
export function getEnabledChainProviders(): ChainProvider[] {
  return getChainProviders().filter((p) => {
    const def = getNetwork(p.network);
    return !def.mainnet || env.MAINNET_ENABLED;
  });
}
