#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
RPC_URL="${RPC_URL:-http://127.0.0.1:8899}"
SO="${SO:-target/deploy/orzaryn_escrow.so}"
KP="${KP:-target/deploy/orzaryn_escrow-keypair.json}"
SOLANA_TEST_VALIDATOR="${SOLANA_TEST_VALIDATOR:-solana-test-validator}"
VALIDATOR_LOG="${VALIDATOR_LOG:-/tmp/orz-validator.log}"

echo "starting test validator (genesis-embed $SO under $(solana-keygen pubkey "$KP"))..."
"$SOLANA_TEST_VALIDATOR" \
  --bpf-program "$(solana-keygen pubkey "$KP")" "$SO" \
  --mint "$PAYER_MINT" \
  --reset --quiet > "$VALIDATOR_LOG" 2>&1 &
VALIDATOR_PID=$!
trap 'kill $VALIDATOR_PID 2>/dev/null || true' EXIT
sleep 3
curl -sf "$RPC_URL" -o /dev/null || { echo "validator failed"; tail -n 30 "$VALIDATOR_LOG"; exit 1; }
echo "validator up: $RPC_URL"

npm install --prefer-offline
RPC_URL="$RPC_URL" npm run test:behaviour
echo "== BEHAVIOUR SUITE PASS =="
kill $VALIDATOR_PID 2>/dev/null || true
trap - EXIT
