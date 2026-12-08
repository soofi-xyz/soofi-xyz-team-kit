#!/bin/bash
# stage.sh <hour-dir> <prev-day-dir> <YYYY-MM-DD>: stage <hour-dir>/final as a four-lane Integrate root
# (same layout as run-day.sh; lane run summaries come from the previous day's Solver). Writes <hour-dir>/dest.txt.
# Integrate only after explicit approval:
#   aws stepfunctions start-execution --state-machine-arn <Integrate ARN> --name <weekday>-call-lexicon-h<H>-<ts> \
#     --input "{\"input_s3_uri\":\"$(cat <hour-dir>/dest.txt)/scheduled_calls/\"}"
set -euo pipefail
export AWS_PROFILE="${AWS_PROFILE:?set AWS_PROFILE to the verified prod profile}" AWS_REGION=us-east-2
H=$(cd "$1" && pwd); P=$(cd "$2" && pwd); DATE=$3; SUMM=$P/summ; N=$(cat "$P/solver.txt")
WD=$(python3 -c "import datetime as d;print(d.date.fromisoformat('$DATE').strftime('%A').lower())")
SB=s3://solverstack-solveroutputbucketfc58893f-ikin9jpa7mnl
ROOT=$SB/manual-integrate-ready/$WD-daily-interprose-lexicon-rules-on-previous-schedule/$DATE/$N-lexicon-$(basename "$H")-$(date -u +%Y%m%dT%H%M%SZ)
echo "$ROOT" > "$H/dest.txt"
LANES="specialty first_120_days high_yield_cuspy india"
ROOT=$ROOT H=$H SUMM=$SUMM python3 - <<'PY'
import json,os
H,ROOT,SUMM=os.environ['H'],os.environ['ROOT'],os.environ['SUMM']
c=json.load(open(f'{H}/final-summary.json'))['lanes']
r=json.loads(open(f'{SUMM}/root.json').readline())
for o in r['lane_outputs']: o['output_s3_uri']=f"{ROOT}/lanes/{o['lane']}"; o['scheduled_count']=c[o['lane']]['kept']
json.dump(r,open(f'{H}/root-staged.json','w'))
PY
has(){ [ -d "$H/final/$1" ] && [ -n "$(find "$H/final/$1" -name '*.csv' -size +0)" ]; }
for l in $LANES; do
  has $l && aws s3 sync "$H/final/$l/" "$ROOT/lanes/$l/scheduled_calls/" --sse AES256 --only-show-errors || echo "EMPTY $l"
  aws s3 cp "$SUMM/$l.json" "$ROOT/lanes/$l/run_summaries/run-summary.json" --sse AES256 --only-show-errors
done
aws s3 cp "$H/root-staged.json" "$ROOT/run_summaries/run-summary.json" --sse AES256 --only-show-errors
aws s3 cp "$H/final-summary.json" "$ROOT/audit/lexicon-rules-summary.json" --sse AES256 --only-show-errors
rm -rf "$H/verify"; aws s3 sync "$ROOT/lanes/" "$H/verify/" --only-show-errors
for l in $LANES; do has $l || continue
  diff -r "$H/final/$l" "$H/verify/$l/scheduled_calls" >/dev/null && echo "IDENTICAL $l rows=$(find "$H/final/$l" -name '*.csv' -exec cat {} + | wc -l | tr -d ' ')" || { echo "MISMATCH $l"; exit 1; }
done
echo "STAGED $ROOT"
