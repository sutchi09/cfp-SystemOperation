#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   bash backend/infra/testdata/seed_dynamodb.sh [profile]
#
# If profile is omitted, default AWS CLI profile/credentials are used.

PROFILE_OPT=""
if [[ "${1:-}" != "" ]]; then
  PROFILE_OPT="--profile $1"
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TESTDATA_DIR="${SCRIPT_DIR}"
OUT_DIR="${TESTDATA_DIR}/generated-seed"

python3 "${TESTDATA_DIR}/build_dynamodb_seed_requests.py" \
  --config "${TESTDATA_DIR}/seed_config.json"

for f in "${OUT_DIR}"/*.json; do
  echo "apply: ${f}"
  # shellcheck disable=SC2086
  aws dynamodb batch-write-item ${PROFILE_OPT} --cli-input-json "file://${f}"
done

echo "done."
