// ORZARYN — asset primitives (client-safe: no env, no I/O).
// Every monetary value in ORZARYN is an integer in the asset's minor units.
// Decimals differ per asset (USDC 6, SOL 9, ETH 18) and MUST be looked up
// here — never hardcoded — or accounting silently drifts by orders of magnitude.
export const ASSET_SYMBOLS = ["USDC", "SOL", "ETH"] as const;
export type AssetSymbol = (typeof ASSET_SYMBOLS)[number];

export const ASSET_DECIMALS: Record<AssetSymbol, number> = {
  USDC: 6,
  SOL: 9,
  ETH: 18,
};

export function isKnownAsset(asset: string): asset is AssetSymbol {
  return Object.prototype.hasOwnProperty.call(ASSET_DECIMALS, asset);
}

export function decimalsForAsset(asset: string): number {
  if (!isKnownAsset(asset)) throw new Error(`Unsupported asset ${asset}`);
  return ASSET_DECIMALS[asset];
}
