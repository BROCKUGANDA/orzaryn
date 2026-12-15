#!/usr/bin/env bash
# Deploy orzaryn-escrow to Solana devnet (KI-1: localnet -> devnet).
# Prereqs: WSL Ubuntu with solana-cli; funded payer at ~/.config/solana/id.json.
# The program keypair (target/deploy/orzaryn_escrow-keypair.json) fixes the program ID
# to orZk41HX7uemYZK66UZU6xJeMbeiWdo9Cmb7C8x7kNu so localnet and devnet share one ID.
set -euo pipefail

PROG_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SO="$PROG_DIR/target/deploy/orzaryn_escrow.so"
KEYPAIR="$PROG_DIR/target/deploy/orzaryn_escrow-keypair.json"
EXPECTED_ID="orZk41HX7uemYZK66UZU6xJeMbeiWdo9Cmb7C8x7kNu"

solana config set --url devnet
ACTUAL_ID="$(solana-keygen pubkey "$KEYPAIR")"
[ "$ACTUAL_ID" = "$EXPECTED_ID" ] || { echo "FATAL: keypair $ACTUAL_ID != expected $EXPECTED_ID"; exit 1; }

echo "== funding check =="
BALANCE="$(solana balance | awk '{print $1}')"
echo "payer balance: $BALANCE SOL"
if awk "BEGIN{exit !($BALANCE < 2.5)}"; then
  echo "FATAL: need >= 2.5 SOL (program rent ~1.79 SOL + fees). Run: solana airdrop 2 (repeat) or https://faucet.solana.com"
  exit 1
fi

echo "== deploying =="
solana program deploy "$SO" \
  --program-id "$KEYPAIR" \
  --url devnet \
  --with-compute-unit-price 10000

echo "== post-deploy verification =="
solana account "$EXPECTED_ID" --url devnet
echo "DEVNET_DEPLOYED program_id=$EXPECTED_ID"
