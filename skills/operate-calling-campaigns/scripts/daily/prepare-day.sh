#!/bin/bash
# prepare-day.sh YYYY-MM-DD <filter-execution-arn> [hours]
# Reads a SUCCEEDED CALLING Filter's output stats and writes $WORK/<date>/day.env for run-day.sh.
#   hours: comma list, e.g. 12,13,14. Default Mon-Thu 8..21, Fri 8..17. Saturday has no default: ask the user.
# Read-only on AWS. Starts nothing. WORK defaults to ./calling-work.
set -euo pipefail
export AWS_PROFILE="${AWS_PROFILE:?set AWS_PROFILE to the verified prod profile}" AWS_REGION=us-east-2
DATE=${1:?YYYY-MM-DD}; FA=${2:?filter execution ARN}; HOURS=${3:-}
[ "$(aws sts get-caller-identity --query Account --output text)" = 014948052063 ] || { echo "wrong AWS account"; exit 1; }
B=s3://filterstack-outputbucket7114eb27-iy8s5yb537tj
[ "$(aws stepfunctions describe-execution --execution-arn "$FA" --query status --output text)" = SUCCEEDED ] || { echo "Filter not SUCCEEDED"; exit 1; }
FID=${FA##*:}
# The Filter output prefix is filter/<start-timestamp>/<execution-name>; the timestamp is UTC and can fall on the previous day.
PFX=$(for d in "$DATE" "$(python3 -c "import datetime as d;print(d.date.fromisoformat('$DATE')-d.timedelta(days=1))")"; do aws s3 ls $B/filter/ | awk '{print $2}' | grep "^$d"; done |
  while read -r p; do aws s3 ls "$B/filter/$p$FID/aggregated-statistics.json" >/dev/null 2>&1 && echo "$p" && break; done) || true
[ -n "$PFX" ] || { echo "no Filter output for $FID"; exit 1; }
P=$B/filter/$PFX$FID
read -r I F PH RJ <<<"$(aws s3 cp "$P/aggregated-statistics.json" - | python3 -c 'import json,sys;d=json.load(sys.stdin);print(d["input_debts_count"],d["filtered_debts_count"],d["filtered_phone_numbers_count"],d["not_passed_rules_debts_count"])')"
[ -n "${RJ:-}" ] || { echo "could not read $P/aggregated-statistics.json"; exit 1; }
N=$(aws s3 ls "$P/parts/results/" | grep -cE 'batch_[0-9]+_results\.json$')
D=${WORK:-$PWD/calling-work}/$DATE; mkdir -p "$D"
python3 - "$DATE" "$HOURS" > "$D/day.env" <<PY
import sys, datetime as dt
date, hours = sys.argv[1:]
d = dt.date.fromisoformat(date)
if hours: hrs = [int(h) for h in hours.split(',')]
elif d.weekday() <= 3: hrs = list(range(8, 22))
elif d.weekday() == 4: hrs = list(range(8, 18))
else: sys.exit(f'{d:%A}: pass the hours explicitly (ask the user)')
assert all(8 <= h <= 21 for h in hrs), 'Solver accepts hours 8..21'
print(f"BUSINESS_DATE={date}\nDAY={d.strftime('%A').upper()}\nHOURS_JSON='{hrs}'\nLOOKBACK={d - dt.timedelta(days=6)}")
print("R=$(date -u +%Y%m%dT%H%M%SZ)")
print("FILTER_EXECUTION_ARN=$FA\nSOURCE_URI=$P/parts/results/")
print("EXPECTED_FILES=$N EXPECTED_DEBTS=$F EXPECTED_PHONE_ENTRIES=$PH")
print("FILTER_INPUT_DEBTS=$I FILTER_PASSED_DEBTS=$F FILTER_PHONE_ENTRIES=$PH FILTER_REJECTED_DEBTS=$RJ")
PY
cat "$D/day.env"
echo "Launch (VPN must reach Interprose):  nohup $(cd "$(dirname "$0")" && pwd)/run-day.sh $D > $D/run.log 2>&1 &"
