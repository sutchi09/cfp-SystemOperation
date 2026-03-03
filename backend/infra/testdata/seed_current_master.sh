#!/usr/bin/env bash
set -euo pipefail

# Seed script for current master data (org-current + sensor-setting-current).
# Input format: one JSON object per line:
# {"tableName":"...","item":{...}}
#
# Usage:
#   ./backend/infra/testdata/seed_current_master.sh
#   ./backend/infra/testdata/seed_current_master.sh --dry-run
#   AWS_PROFILE=your-profile AWS_REGION=ap-northeast-1 ./backend/infra/testdata/seed_current_master.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INPUT_FILE="${SCRIPT_DIR}/dynamodb-jsonview-current-master-all-test-dev.ndjson"
DRY_RUN=0

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --input=*) INPUT_FILE="${arg#*=}" ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: $0 [--dry-run] [--input=/path/to/file.ndjson]" >&2
      exit 1
      ;;
  esac
done

if ! command -v aws >/dev/null 2>&1; then
  echo "aws CLI is required but not found." >&2
  exit 1
fi

if [[ ! -f "$INPUT_FILE" ]]; then
  echo "Input file not found: $INPUT_FILE" >&2
  exit 1
fi

echo "Input: $INPUT_FILE"
echo "Region: ${AWS_REGION:-<default>}"
echo "Profile: ${AWS_PROFILE:-<default>}"
[[ "$DRY_RUN" -eq 1 ]] && echo "Mode: DRY-RUN (no put-item call)"

count=0
fail=0

while IFS=$'\t' read -r table item_json; do
  [[ -z "${table:-}" ]] && continue
  count=$((count + 1))
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[DRY-RUN] #$count table=$table item=$item_json"
    continue
  fi

  if aws dynamodb put-item --table-name "$table" --item "$item_json" >/dev/null; then
    echo "[OK] #$count table=$table"
  else
    echo "[NG] #$count table=$table" >&2
    fail=$((fail + 1))
  fi
done < <(
  python3 - "$INPUT_FILE" <<'PY'
import json
import sys

path = sys.argv[1]
with open(path, "r", encoding="utf-8") as f:
    for i, line in enumerate(f, start=1):
        line = line.strip()
        if not line:
            continue
        obj = json.loads(line)
        table = obj["tableName"]
        item = json.dumps(obj["item"], ensure_ascii=False, separators=(",", ":"))
        print(f"{table}\t{item}")
PY
)

echo "Done. total=$count failed=$fail"
[[ "$fail" -eq 0 ]]
