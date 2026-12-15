// ORZARYN — typed environment configuration (zod-validated at load)
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  // Phase 2: reject known placeholders so a copied .env.example can't boot prod.
  SESSION_SECRET: z
    .string()
    .min(16)
    .refine(
      (v) => !v.startsWith("change_me") && !v.includes("placeholder") && !v.includes("ci_ephemeral"),
      "SESSION_SECRET must be a real random secret (≥16 chars), not a placeholder",
    ),
  APP_ENV: z.enum(["development", "staging", "production"]).default("staging"),
  APP_URL: z.string().default("http://localhost:3000"),
  // Alchemy serves Solana mainnet-beta + devnet only; devnet USDC (faucet-issued) is the staging asset.
  NETWORK: z.string().default("solana-devnet"),
  USDC_MINT_TESTNET: z.string().default("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"), // Circle devnet USDC mint (historical name kept)
  PLATFORM_FEE_BPS: z.coerce.number().int().min(0).max(1000).default(0),
  ALCHEMY_APP_ID: z.string().optional(),
  ALCHEMY_API_KEY: z.string().optional(),
  ALCHEMY_RPC_HOST: z.string().default("https://solana-devnet.g.alchemy.com/v2"),
  ALCHEMY_WEBHOOK_SECRET: z.string().optional(),
  // Outbox fanout: comma-separated subscriber URLs; HMAC-signed deliveries.
  // Unset/empty → events stay DB-recorded only (audit/MCP consumers read them).
  EVENT_WEBHOOK_URLS: z.string().optional(),
  EVENT_WEBHOOK_SECRET: z
    .string()
    .refine((v) => v === undefined || v.length >= 16, "EVENT_WEBHOOK_SECRET must be ≥16 chars")
    .optional(),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  SESSION_TTL_HOURS: z.coerce.number().int().default(24 * 7),
  CHALLENGE_TTL_MINUTES: z.coerce.number().int().default(10),
  // ADR-009 multi-network gates. Mainnet is NEVER inferred from credentials:
  // it requires an explicit opt-in (G11) plus per-network treasury config.
  // NB: z.coerce.boolean() treats "false" as true — parse strings explicitly.
  MAINNET_ENABLED: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0", "yes", "no"])])
    .transform((v) => v === true || v === "true" || v === "1" || v === "yes")
    .default(false),
  PAYMENT_ASSETS: z.string().default("USDC"),
  TREASURY_ADDRESS_SOLANA_MAINNET: z.string().optional(),
  TREASURY_ADDRESS_SOLANA_DEVNET: z.string().optional(),
  TREASURY_ADDRESS_ETHEREUM_MAINNET: z.string().optional(),
  TREASURY_ADDRESS_ETHEREUM_SEPOLIA: z.string().optional(),
  TREASURY_ADDRESS_BASE_MAINNET: z.string().optional(),
  ALCHEMY_RPC_HOST_SOLANA_MAINNET: z.string().optional(),
  ALCHEMY_RPC_HOST_SOLANA_DEVNET: z.string().optional(),
  ALCHEMY_RPC_HOST_ETHEREUM_MAINNET: z.string().optional(),
  ALCHEMY_RPC_HOST_ETHEREUM_SEPOLIA: z.string().optional(),
  ALCHEMY_RPC_HOST_BASE_MAINNET: z.string().optional(),
  // Phase 2: platform operators (comma-separated emails) for global powers.
  PLATFORM_OPERATOR_EMAILS: z.string().optional(),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  // Fail loudly and early — never run with an invalid financial configuration.
  console.error("[orz:env] INVALID ENVIRONMENT", parsed.error.flatten().fieldErrors);
  throw new Error("Invalid ORZARYN environment configuration");
}

export const env = parsed.data;

/**
 * Chain integration mode:
 * - "live": Alchemy credentials configured; health check must still pass before claiming liveness.
 * - "demo": no credentials; every chain-touching result is explicitly marked DEMO.
 * ADR-007: Agent Wallet signing capability is UNVERIFIED until probed.
 */
export const chainMode: "live" | "demo" = env.ALCHEMY_API_KEY ? "live" : "demo";

export const IS_PROD = env.APP_ENV === "production";
