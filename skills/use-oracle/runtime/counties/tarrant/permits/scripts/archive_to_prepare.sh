#!/usr/bin/env bash
# Archive the Tarrant TX permit work to s3://elephant-oracle-prepare (prepare-archive.md).
# Usage: TARRANT_WORK=<work dir> AWS_PROFILE=<prism profile> archive_to_prepare.sh [--dry-run]
# ORACLE_RUNTIME overrides the runtime path when the script is run from a copy.
# TARRANT_WORK holds src/, raw-runtime/, out/, stage*/ and code/ (default: current directory).
# Safe to re-run: captures are content-addressed and existing receipts are skipped.
set -uo pipefail
DRY=${1:-}
ROOT=$(cd "${TARRANT_WORK:-.}" && pwd)
# The Oracle runtime (skills/use-oracle/runtime); defaults to this script's place in the kit.
RUNTIME=${ORACLE_RUNTIME:-$(cd "$(dirname "$0")/../../../.." && pwd)}
SUMMARY=$ROOT/archive-summary${DRY:+-dry}
mkdir -p "$SUMMARY"
cd "$RUNTIME" || exit 1

if [ -z "$DRY" ]; then
  acct=$(aws sts get-caller-identity --query Account --output text) || exit 1
  [ "$acct" = 008402584743 ] || { echo "profile is account $acct, not Prism 008402584743" >&2; exit 1; }
  aws s3api head-bucket --bucket elephant-oracle-prepare || exit 1
fi

fails=0
up() { # <label> <args...>
  local label=$1; shift
  echo "== $label"
  if npm run -s archive -- upload --state tx --county tarrant "$@" $DRY > "$SUMMARY/$label.json" 2> "$SUMMARY/$label.err"; then
    python3 -c "import json,sys;d=json.load(open(sys.argv[1]));print(json.dumps(d['captures']))" "$SUMMARY/$label.json"
  else
    echo "   FAILED (see $SUMMARY/$label.err)"; fails=$((fails+1))
  fi
}
jk() { echo "${1//_/-}"; }

# Collector name per jurisdiction, from counties/tarrant/permits/sources.json.
collector() {
  python3 - "$RUNTIME/counties/tarrant/permits/sources.json" "$1" <<'EOF'
import json,sys
for s in json.load(open(sys.argv[1]))["issuers"]:
    if s["jurisdictionKey"] == sys.argv[2]:
        print(s.get("collector") or s.get("vendor") or "manual"); break
else:
    print("manual")
EOF
}

# 1. Bulk downloads: one capture per jurisdiction download folder.
for d in "$ROOT"/src/*/; do
  j=$(basename "$d"); case $j in arlington-2026-12) k=arlington;; *) k=$(jk "$j");; esac
  up "bulk-$j" --source "permits-$k" --kind bulk --dir "$d" \
    --tool "permit-bulk collect $(collector "$k")" --run tarrant-permits-2026-11
done
up "bulk-southlake-runtime" --source permits-southlake --kind bulk --dir "$ROOT/raw-runtime/southlake" \
  --tool "permit-bulk collect energov-search --keywords (Mac Studio egress)" --run tarrant-permits-2026-12 \
  --notes "raw runtime output before conversion to src/southlake"

# 2. Derived per jurisdiction: normalized permits, parcel matches, match report.
for d in "$ROOT"/out/*/; do
  j=$(basename "$d"); k=$(jk "$j")
  up "derived-$j" --source "permits-$k" --kind derived --dir "$d" \
    --tool "normalize.py + reconcile_permits.py" --run tarrant-permits-2026-11 --derived-from "permits-$k"
done

# 3. Data groups (Property Improvement + Seed, one zip per property), split automatically.
up "groups-2026-11" --source groups --kind derived --dir "$ROOT/stage/tarrant-property_improvement" \
  --tool "build_group.py" --run tarrant-pi-2026-11 --derived-from permits
up "groups-2026-12" --source groups --kind derived --dir "$ROOT/stage-2026-12/group" \
  --tool "build_group.py" --run tarrant-pi-2026-12 --derived-from permits

# 4. Publish dirs: CAR, tables, hash CSV and the CLI logs, without the Atlas git clone.
for run in stage stage-2026-12; do
  pub="$ROOT/.publish-$run"; rm -rf "$pub"; mkdir -p "$pub"
  (cd "$ROOT/$run" && find . -path ./atlas -prune -o -path ./group -prune \
     -o -path ./tarrant-property_improvement -prune -o -type f -print | pax -rwl "$pub")
  up "publish-$run" --source publish --kind derived --dir "$pub" \
    --tool "elephant-cli hash/validate/export-tables" --run "tarrant-pi-${run#stage-}" --derived-from groups
done

# 5. Run state: the scripts and summaries that produced the above.
rs="$ROOT/.runs"; rm -rf "$rs"; mkdir -p "$rs"
(cd "$ROOT" && { find code -type f; ls out/summary.jsonl* *.json *.csv *.md *.log 2>/dev/null; } | pax -rwl "$rs")
up "runs" --source runs --kind derived --dir "$rs" --tool "tarrant permit pipeline" --run tarrant-permits-2026-11

echo "failed uploads: $fails (summaries in $SUMMARY)"
exit $((fails > 0))
