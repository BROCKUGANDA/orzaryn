// ORZARYN — payment intents (ADR-009).
// A payment intent is an instruction to send funds to the platform treasury on
// a given network. Nothing is credited on trust: the treasury balance only
// moves after the transfer is OBSERVED ON-CHAIN and reaches the confirmation
// depth configured for that network.
//
// Custody model (honest): the platform treasury address receives the funds.
// Until an on-chain escrow programme or a custody signer is configured, the
// internal escrow/ledger is authoritative for releases (settlementMode
// LEDGER_ONLY) — this module never claims an on-chain transfer that did not
// happen.
import { db } from "@/lib/db";
import { AppError } from "./errors";
import { logger } from "./logger";
import { audit } from "./audit";
import { sha256 } from "./crypto";
import { formatFromMinor } from "./money";
import { post, ledgerIdempotencyKey } from "./ledger";
import { getChainProvider } from "./chain";
import {
  assertNetworkAssetUsable,
  assetOnNetwork,
  getNetwork,
  networkAvailability,
  treasuryAddressFor,
  type NetworkId,
} from "./chain/registry";
import { paymentPublicId } from "./ids";

const log = logger("payments");

export interface CreateIntentInput {
  orgId: string;
  asset: string;
  network: string;
  amountMinor: bigint;
  treasuryAccountId?: string;
  createdBy: string;
  memo?: string;
}

export async function createPaymentIntent(input: CreateIntentInput) {
  const networkId = input.network as NetworkId;
  assertNetworkAssetUsable(networkId, input.asset);

  const availability = networkAvailability(networkId);
  if (!availability.enabled) {
    throw new AppError("FORBIDDEN", `Network ${networkId} is not available: ${availability.reason}`);
  }

  const assetDef = assetOnNetwork(networkId, input.asset);
  if (!assetDef) throw new AppError("VALIDATION_ERROR", `Asset ${input.asset} is not supported on ${networkId}`);
  if (input.amountMinor < assetDef.minAmount) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Minimum deposit is ${formatFromMinor(assetDef.minAmount, input.asset)} ${input.asset}`,
    );
  }
  if (input.amountMinor > assetDef.maxAmount) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Maximum deposit is ${formatFromMinor(assetDef.maxAmount, input.asset)} ${input.asset}`,
    );
  }

  const destination = treasuryAddressFor(networkId);
  if (!destination) {
    throw new AppError("FORBIDDEN", `No treasury address configured for ${networkId}`);
  }

  // The treasury account mirrors the on-chain treasury for this (asset, network).
  const treasury = await db.treasuryAccount.findFirst({
    where: { orgId: input.orgId, asset: input.asset, network: networkId },
  });
  if (!treasury) {
    throw new AppError(
      "NOT_FOUND",
      `No treasury account for ${input.asset} on ${networkId}. Create one before requesting a deposit.`,
    );
  }

  const intent = await db.paymentIntent.create({
    data: {
      publicId: paymentPublicId(),
      orgId: input.orgId,
      treasuryAccountId: treasury.id,
      asset: input.asset,
      network: networkId,
      amount: input.amountMinor,
      destinationAddress: destination,
      status: "PENDING",
      requiredConfirmations: assetDef.confirmations,
      expiresAt: new Date(Date.now() + 2 * 3_600_000),
      memo: input.memo ?? null,
      createdBy: input.createdBy,
    },
  });

  await audit({
    orgId: input.orgId,
    actorType: "USER",
    actorId: input.createdBy,
    action: "payment.intent_created",
    resourceType: "payment_intent",
    resourceId: intent.publicId,
    metadata: {
      asset: input.asset,
      network: networkId,
      amount: input.amountMinor.toString(),
      destination,
    },
  });

  log.info("payment.intent_created", {
    intentId: intent.publicId,
    network: networkId,
    asset: input.asset,
    amount: input.amountMinor.toString(),
  });

  return intent;
}

/**
 * Observe the chain for deposits matching pending intents and credit the
 * treasury once the transfer is confirmed. Idempotent: a given intent is
 * credited at most once (guarded by the creditedAt null condition).
 */
export async function syncPaymentIntents(): Promise<{ checked: number; credited: number }> {
  const now = new Date();
  const pending = await db.paymentIntent.findMany({
    where: {
      status: { in: ["PENDING", "DETECTED"] },
      expiresAt: { gt: now },
    },
    orderBy: { createdAt: "asc" },
    take: 25,
  });

  if (pending.length === 0) return { checked: 0, credited: 0 };

  // Group by (network, destination) so each address is scanned once.
  const groups = new Map<string, typeof pending>();
  for (const p of pending) {
    const key = `${p.network}|${p.destinationAddress}`;
    const list = groups.get(key) ?? [];
    list.push(p);
    groups.set(key, list);
  }

  let checked = 0;
  let credited = 0;

  for (const [key, intents] of groups) {
    const [network, address] = key.split("|");

    for (const asset of new Set(intents.map((i) => i.asset))) {
      const provider = getChainProvider(network);
      let observations;
      try {
        observations = await provider.scanIncomingDeposits({ address, asset });
      } catch (e) {
        log.warn("payment.scan_failed", {
          network,
          asset,
          error: e instanceof Error ? e.message : "unknown",
        });
        continue;
      }
      checked++;

      const slot = await provider.getSlot().catch(() => ({ slot: 0, mode: "demo" as const }));
      const latest = slot.mode === "live" ? slot.slot : 0;

      for (const intent of intents) {
        if (intent.asset !== asset) continue;
        const match = observations.find(
          (o) => !!o.txRef && !intent.chainTxRef && o.amountMinor === intent.amount,
        );
        if (!match) continue;

        const confirmations = latest > 0 ? Math.max(0, latest - Number(match.blockRef)) + 1 : 1;
        const required = intent.requiredConfirmations;

        if (confirmations < required) {
          await db.paymentIntent.updateMany({
            where: { id: intent.id, status: "PENDING" },
            data: { status: "DETECTED", chainTxRef: match.txRef, confirmations, detectedAt: new Date() },
          });
          continue;
        }

        // Credit the treasury exactly once.
        const creditedRow = await db.paymentIntent.updateMany({
          where: { id: intent.id, status: { in: ["PENDING", "DETECTED"] }, creditedAt: null },
          data: {
            status: "CREDITED",
            chainTxRef: match.txRef,
            confirmations,
            confirmedAt: new Date(),
            creditedAt: new Date(),
            senderAddress: match.from,
          },
        });
        if (creditedRow.count !== 1) continue;

        const treasury = intent.treasuryAccountId
          ? await db.treasuryAccount.findUnique({ where: { id: intent.treasuryAccountId } })
          : null;
        if (treasury) {
          await db.treasuryAccount.update({
            where: { id: treasury.id },
            data: { trackBalance: { increment: intent.amount } },
          });
          const tx = await db.treasuryTx.create({
            data: {
              accountId: treasury.id,
              type: "DEPOSIT",
              amount: intent.amount,
              txSignature: match.txRef,
              status: "CONFIRMED",
              sourceType: "PAYMENT_INTENT",
              sourceId: intent.id,
              createdBy: intent.createdBy,
            },
          });
          await post({
            orgId: intent.orgId,
            entryType: "ESCROWED",
            direction: "DEBIT",
            account: `org:${intent.orgId}:treasury`,
            amount: intent.amount,
            asset: intent.asset,
            network: intent.network,
            sourceType: "TREASURY_TX",
            sourceId: tx.id,
            memo: `Deposit ${formatFromMinor(intent.amount, intent.asset)} ${intent.asset} on ${intent.network} (${match.txRef})`,
            idempotencyKey: ledgerIdempotencyKey(["DEPOSIT", intent.id]),
          });
        }

        await audit({
          orgId: intent.orgId,
          actorType: "SYSTEM",
          actorId: "payment-worker",
          action: "payment.credited",
          resourceType: "payment_intent",
          resourceId: intent.publicId,
          metadata: { txRef: match.txRef, confirmations, amount: intent.amount.toString() },
        });
        credited++;
        log.info("payment.credited", { intentId: intent.publicId, txRef: match.txRef });
      }
    }
  }

  return { checked, credited };
}

/** Mark intents that nobody funded in time as expired. */
export async function expirePaymentIntents(): Promise<number> {
  const r = await db.paymentIntent.updateMany({
    where: { status: { in: ["PENDING", "DETECTED"] }, expiresAt: { lt: new Date() } },
    data: { status: "EXPIRED" },
  });
  return r.count;
}

/** Stable fingerprint of an intent — used by reconciliation records. */
export function intentFingerprint(intent: {
  publicId: string;
  amount: bigint;
  network: string;
  asset: string;
}): string {
  return sha256(`${intent.publicId}|${intent.network}|${intent.asset}|${intent.amount}`).slice(0, 16);
}

export function describeNetwork(networkId: string) {
  const def = getNetwork(networkId);
  return {
    id: def.id,
    label: def.label,
    kind: def.kind,
    mainnet: def.mainnet,
    settlement: def.settlement,
    treasuryAddress: treasuryAddressFor(networkId) ?? null,
  };
}