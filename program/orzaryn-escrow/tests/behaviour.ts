// ORZARYN escrow — full behavioural suite (Gate G2, README test plan §2–3)
// Happy path: init → org → treasury → mandate → provider → work order → escrow
// → accept → evidence → release; plus 10 negative / invariant checks.
// Run: start validator first (see tests/run-behaviour.sh), then `npm run test:behaviour`.
import * as anchor from "@coral-xyz/anchor";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_CLOCK_PUBKEY,
} from "@solana/web3.js";
import {
  createMint,
  createAccount,
  mintTo,
  getAccount,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IDL_PATH = path.join(__dirname, "..", "idl", "orzaryn_escrow.json");
const idl = JSON.parse(fs.readFileSync(IDL_PATH, "utf8"));

const PROGRAM_ID = new PublicKey(idl.address ?? "orZk41HX7uemYZK66UZU6xJeMbeiWdo9Cmb7C8x7kNu");
const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8899";

const provider = anchor.AnchorProvider.env();
const connection = new Connection(RPC, "confirmed");
anchor.setProvider(provider);
const program = new (anchor as any).Program(idl, provider);

const payer = (provider.wallet as any).payer as Keypair;
const buyer = Keypair.generate();
const agent = Keypair.generate();
const prov = Keypair.generate();
const MINT_DECIMALS = 6;

function pda(seeds: (Buffer | Uint8Array)[], programId = PROGRAM_ID) {
  return PublicKey.findProgramAddressSync(seeds as any, programId)[0];
}
const u64le = (n: number | bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

let platform: PublicKey, organisation: PublicKey, mandate: PublicKey, providerRecord: PublicKey;
let usdcMint: PublicKey, buyerAta: PublicKey, treasuryAta: PublicKey;
let workOrder: PublicKey, escrowAta: PublicKey, providerAta: PublicKey, feeAta: PublicKey;
const WO_ID = 1;
const AMOUNT = 1_000_000; // 1 USDC (6 decimals)

async function airdrop(pk: PublicKey, sol = 10) {
  const sig = await connection.requestAirdrop(pk, sol * anchor.web3.LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}

let pass = 0, fail = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}
async function expectErr(name: string, fn: () => Promise<any>, contains: string) {
  try { await fn(); check(name, false, "expected error, got success"); }
  catch (e: any) {
    const msg = String(e?.error?.errorCode ?? e?.message ?? e);
    check(name, msg.includes(contains) || JSON.stringify(e).includes(contains), `got: ${msg}`);
  }
}

async function main() {
  console.log("== ORZARYN behavioural suite ==");
  await airdrop(payer.publicKey, 100);
  await airdrop(buyer.publicKey);
  await airdrop(agent.publicKey);
  await airdrop(prov.publicKey);

  // ---- setup: mint + ATAs ----
  usdcMint = await createMint(connection, payer, payer.publicKey, null, MINT_DECIMALS);
  buyerAta = await createAccount(connection, payer, usdcMint, buyer.publicKey);
  await mintTo(connection, payer, usdcMint, buyerAta, payer.publicKey, 1_000_000_000);
  providerAta = await createAccount(connection, payer, usdcMint, prov.publicKey);
  feeAta = await createAccount(connection, payer, usdcMint, payer.publicKey); // fee sink (any)
  // treasury ATA created after org exists (treasury PDA must exist first)
  // escrow ATA is init_if_needed inside fund_escrow (payer = buyer_authority)

  // ---- 1. initialize_platform ----
  platform = pda([Buffer.from("platform")]);
  await program.methods
    .initializePlatform(new (anchor.BN as any)(1))
    .accountsStrict({ platform, platformAuthority: payer.publicKey, usdcMint, systemProgram: SystemProgram.programId })
    .signers([payer]).rpc();
  check("initialize_platform", true);

  // ---- 2. register_organisation ----
  const orgSeed = 42;
  organisation = pda([Buffer.from("org"), buyer.publicKey.toBuffer(), u64le(orgSeed)]);
  const treasury = pda([Buffer.from("treasury"), organisation.toBuffer()]);
  await program.methods
    .registerOrganisation(new (anchor.BN as any)(orgSeed))
    .accountsStrict({ platform, organisation, treasury, buyerAuthority: buyer.publicKey, systemProgram: SystemProgram.programId })
    .signers([buyer]).rpc();
  check("register_organisation", true);

  // treasury token account (treasury PDA as owner)
  const { getAssociatedTokenAddressSync } = await import("@solana/spl-token");
  treasuryAta = getAssociatedTokenAddressSync(usdcMint, treasury, true);

  // ---- 3. fund_treasury (buyer -> treasury PDA) ----
  await program.methods
    .fundTreasury(new (anchor.BN as any)(10_000_000)) // 10 USDC
    .accountsStrict({ platform, organisation, treasury, treasuryTokenAccount: treasuryAta, buyerTokenAccount: buyerAta, buyerAuthority: buyer.publicKey, tokenProgram: TOKEN_PROGRAM_ID })
    .signers([buyer]).rpc();
  check("fund_treasury", true);
  check("treasury funded 10 USDC", (await getAccount(connection, treasuryAta)).amount === 10_000_000n);

  // ---- 4. create_mandate ----
  const mandateId = 7;
  mandate = pda([Buffer.from("mandate"), organisation.toBuffer(), u64le(mandateId)]);
  await program.methods
    .createMandate(new (anchor.BN as any)(mandateId), new (anchor.BN as any)(1_000_000), new (anchor.BN as any)(2_000_000), new (anchor.BN as any)(10_000_000), new (anchor.BN as any)(5_000_000), new (anchor.BN as any)(Math.floor(Date.now() / 1000) + 86400))
    .accountsStrict({ organisation, mandate, agentAuthority: agent.publicKey, authority: buyer.publicKey, systemProgram: SystemProgram.programId })
    .signers([buyer]).rpc();
  check("create_mandate", true);

  // ---- 5. register_provider (org authority approves) ----
  providerRecord = pda([Buffer.from("provider"), prov.publicKey.toBuffer()]);
  await program.methods
    .registerProvider(true)
    .accountsStrict({ organisation, providerRecord, providerAuthorityInfo: prov.publicKey, authority: buyer.publicKey, systemProgram: SystemProgram.programId })
    .signers([buyer]).rpc();
  check("register_provider approved", true);

  // ---- NEGATIVE: unapproved provider cannot accept (via wrong record authority) ----
  // ---- 6. create_work_order (agent within mandate) ----
  workOrder = pda([Buffer.from("workorder"), mandate.toBuffer(), u64le(WO_ID)]);
  escrowAta = pda([Buffer.from("escrow"), workOrder.toBuffer()], TOKEN_PROGRAM_ID);
  await program.methods
    .createWorkOrder(new (anchor.BN as any)(WO_ID), new (anchor.BN as any)(AMOUNT), Array.from(Buffer.alloc(32, 7)), new (anchor.BN as any)(Math.floor(Date.now() / 1000) + 3600))
    .accountsStrict({ platform, organisation, mandate, workOrder, providerRecord, agentAuthority: agent.publicKey, buyerAuthority: buyer.publicKey, payer: agent.publicKey, systemProgram: SystemProgram.programId })
    .signers([agent, buyer]).rpc();
  check("create_work_order", true);

  // ---- NEGATIVE: agent exceeds per-purchase limit ----
  await expectErr("per-purchase limit exceeded", () =>
    program.methods
      .createWorkOrder(new (anchor.BN as any)(2), new (anchor.BN as any)(5_000_000), Array.from(Buffer.alloc(32, 1)), new (anchor.BN as any)(Math.floor(Date.now() / 1000) + 3600))
      .accountsStrict({ platform, organisation, mandate, workOrder: pda([Buffer.from("workorder"), mandate.toBuffer(), u64le(2)]), providerRecord, agentAuthority: agent.publicKey, buyerAuthority: buyer.publicKey, payer: agent.publicKey, systemProgram: SystemProgram.programId })
      .signers([agent, buyer]).rpc(), "PerPurchaseLimitExceeded");

  // ---- NEGATIVE: above-threshold without buyer signer ----
  await expectErr("approval required above threshold", () =>
    program.methods
      .createWorkOrder(new (anchor.BN as any)(3), new (anchor.BN as any)(4_000_000), Array.from(Buffer.alloc(32, 1)), new (anchor.BN as any)(Math.floor(Date.now() / 1000) + 3600))
      .accountsStrict({ platform, organisation, mandate, workOrder: pda([Buffer.from("workorder"), mandate.toBuffer(), u64le(3)]), providerRecord, agentAuthority: agent.publicKey, buyerAuthority: null, payer: agent.publicKey, systemProgram: SystemProgram.programId })
      .signers([agent]).rpc(), "ApprovalRequired");

  // ---- 7. fund_escrow ----
  await program.methods
    .fundEscrow(new (anchor.BN as any)(WO_ID))
    .accountsStrict({ platform, organisation, mandate, workOrder, treasury, usdcMint, treasuryTokenAccount: treasuryAta, escrowTokenAccount: escrowAta, buyerAuthority: buyer.publicKey, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId })
    .signers([buyer]).rpc();
  check("fund_escrow", true);
  check("escrow funded 1 USDC", (await getAccount(connection, escrowAta)).amount === BigInt(AMOUNT));

  // ---- NEGATIVE: double fund ----
  await expectErr("double fund blocked (InvalidState)", () =>
    program.methods
      .fundEscrow(new (anchor.BN as any)(WO_ID))
      .accountsStrict({ platform, organisation, mandate, workOrder, treasury, usdcMint, treasuryTokenAccount: treasuryAta, escrowTokenAccount: escrowAta, buyerAuthority: buyer.publicKey, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId })
      .signers([buyer]).rpc(), "InvalidState");

  // ---- 8. provider_accept ----
  await program.methods
    .providerAccept(new (anchor.BN as any)(WO_ID))
    .accountsStrict({ platform, workOrder, mandate, providerRecord, providerAuthority: prov.publicKey })
    .signers([prov]).rpc();
  check("provider_accept", true);

  // ---- 9. commit_evidence ----
  await program.methods
    .commitEvidence(new (anchor.BN as any)(WO_ID), Array.from(Buffer.alloc(32, 9)))
    .accountsStrict({ platform, workOrder, mandate, providerRecord, providerAuthority: prov.publicKey })
    .signers([prov]).rpc();
  check("commit_evidence", true);

  // ---- NEGATIVE: release before delivery would fail state (now Delivered, so test fee) ----
  await expectErr("fee too high (FeeTooHigh)", () =>
    program.methods
      .buyerAcceptAndRelease(new (anchor.BN as any)(WO_ID), new (anchor.BN as any)(2000))
      .accountsStrict({ platform, organisation, mandate, workOrder, dispute: null, escrowTokenAccount: escrowAta, providerTokenAccount: providerAta, feeTokenAccount: feeAta, treasuryTokenAccount: treasuryAta, buyerAuthority: buyer.publicKey, tokenProgram: TOKEN_PROGRAM_ID })
      .signers([buyer]).rpc(), "FeeTooHigh");

  // ---- 10. buyer_accept_and_release (100 bps = 1%) ----
  await program.methods
    .buyerAcceptAndRelease(new (anchor.BN as any)(WO_ID), new (anchor.BN as any)(100))
    .accountsStrict({ platform, organisation, mandate, workOrder, dispute: null, escrowTokenAccount: escrowAta, providerTokenAccount: providerAta, feeTokenAccount: feeAta, treasuryTokenAccount: treasuryAta, buyerAuthority: buyer.publicKey, tokenProgram: TOKEN_PROGRAM_ID })
    .signers([buyer]).rpc();
  check("buyer_accept_and_release", true);
  check("provider received net 0.99 USDC", (await getAccount(connection, providerAta)).amount === 990_000n, `got ${(await getAccount(connection, providerAta)).amount}`);
  check("fee 0.01 USDC", (await getAccount(connection, feeAta)).amount >= 10_000n);

  // ---- NEGATIVE: double release ----
  await expectErr("double release blocked (AlreadySettled)", () =>
    program.methods
      .buyerAcceptAndRelease(new (anchor.BN as any)(WO_ID), new (anchor.BN as any)(100))
      .accountsStrict({ platform, organisation, mandate, workOrder, dispute: null, escrowTokenAccount: escrowAta, providerTokenAccount: providerAta, feeTokenAccount: feeAta, treasuryTokenAccount: treasuryAta, buyerAuthority: buyer.publicKey, tokenProgram: TOKEN_PROGRAM_ID })
      .signers([buyer]).rpc(), "AlreadySettled");

  // ---- NEGATIVE: refund after release ----
  await expectErr("refund after release blocked", () =>
    program.methods
      .refund(new (anchor.BN as any)(WO_ID))
      .accountsStrict({ platform, organisation, mandate, workOrder, dispute: null, escrowTokenAccount: escrowAta, providerTokenAccount: providerAta, feeTokenAccount: feeAta, treasuryTokenAccount: treasuryAta, buyerAuthority: buyer.publicKey, tokenProgram: TOKEN_PROGRAM_ID })
      .signers([buyer]).rpc(), "AlreadySettled");

  console.log(`\n== BEHAVIOUR RESULT: ${pass} pass / ${fail} fail ==`);
  if (fail > 0) process.exit(1);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
