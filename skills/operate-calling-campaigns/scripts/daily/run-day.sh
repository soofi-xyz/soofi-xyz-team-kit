#!/bin/bash
# run-day.sh <day-dir>: live Interprose scrub -> four-lane Solver -> live PRIMARY ZIP per lane -> live check -> staged
# Integrate-ready root. Reads <day-dir>/day.env from prepare-day.sh. Never starts Integrate.
# Resumable: a finished scrub (scrub.log has SCRUB_COMPLETE) and Solver run (solver.txt) are reused; NEW_SOLVER=1 forces a new Solver.
# LANE_SCHEDULE_TABLE_S3_URI=<s3 uri of a lane schedule table> sizes this run's lanes with that table instead of the deployed one.
# Lanes: specialty, first_120_days, high_yield_cuspy, india (offshore). Markers in the log: SCRUB_DONE, SOLVER_STARTED,
# SOLVER_DONE, CAP_<lane>, ZIP_DONE_<lane>, CHECK_DONE, READY, IDENTICAL <lane>, STAGED <root>.
set -euo pipefail
export AWS_PROFILE="${AWS_PROFILE:?set AWS_PROFILE to the verified prod profile}" AWS_REGION=us-east-2 PATH="$HOME/.local/bin:/opt/homebrew/opt/libpq/bin:$PATH"
D=$(cd "${1:?day dir}" && pwd); export D; HERE=$(cd "$(dirname "$0")" && pwd)
set -a; . "$D/day.env"; set +a
[ "$(aws sts get-caller-identity --query Account --output text)" = 014948052063 ] || { echo "wrong AWS account"; exit 1; }
[ -s "$D/r.txt" ] && R=$(cat "$D/r.txt") || echo "$R" > "$D/r.txt"
MB=s3://filterstack-outputbucket7114eb27-iy8s5yb537tj/manual-inputs/normal-daily-calling/$BUSINESS_DATE/$R
SB=s3://solverstack-solveroutputbucketfc58893f-ikin9jpa7mnl
SM=arn:aws:states:us-east-2:014948052063:stateMachine:SolverWorkflowD77833FE-W3ZkCVfoMZko
LANES="specialty first_120_days high_yield_cuspy india"
log(){ echo "$(TZ=America/New_York date +%H:%M:%S) $*"; }
summ(){ aws s3 cp "$SB/$(aws s3 ls "$1" --recursive | awk '{print $4}' | grep '\.json$' | sort | tail -1)" - ; }

# 1. Live Interprose scrub (account + phone), read-only.
if ! grep -q '^SCRUB_COMPLETE' "$D/scrub.log" 2>/dev/null; then
  DEST_ROOT=$MB/live-interprose-scrub bash "$HERE/scrub.sh" > "$D/scrub.log" 2>&1 && echo SCRUB_COMPLETE >> "$D/scrub.log" || { log "SCRUB_FAILED (see scrub.log)"; exit 1; }
fi
log "SCRUB_DONE $(grep '^{"counts' "$D/scrub.log" | python3 -c 'import sys,json; d=json.loads(sys.stdin.read()); print("kept",d["counts"]["solver_input_debts"],"acct",d["exclusions"]["account_debts_by_reason"])' 2>/dev/null || true)"

# 2. Solver: graph_catalog, four lane campaigns, explicit hours. No offshore split.
if [ -s "$D/solver.txt" ] && [ "${NEW_SOLVER:-0}" != 1 ]; then N=$(cat "$D/solver.txt"); log "SOLVER_REUSE $N"; else
  N=normal-daily-graph-catalog-$(date -u +%Y%m%dT%H%M%SZ); echo "$N" > "$D/solver.txt"
  IN="{\"input_s3_uri\": \"$MB/live-interprose-scrub/solver-input/parts/results/\", \"enrichment_source\": \"graph_catalog\", \"payfail_autodetect\": true, \"enable_score_tiers\": true, \"tier_size\": 15000, \"selected_day_of_week\": \"$DAY\", \"schedule_hours\": $HOURS_JSON, \"enable_phone_rotation\": false, \"enable_coverage_pools\": false, \"enable_lane_campaigns\": true$([ "${ENABLE_BACKUP_CAMPAIGNS:-0}" = 1 ] && echo ', "enable_backup_campaigns": true' || true)$([ -n "${LANE_SCHEDULE_TABLE_S3_URI:-}" ] && echo ", \"lane_schedule_table_s3_uri\": \"$LANE_SCHEDULE_TABLE_S3_URI\"" || true)}"
  echo "$IN" > "$D/solver-input.json"
  aws stepfunctions start-execution --state-machine-arn $SM --name "$N" --input "$IN" --query executionArn --output text > /dev/null
  log "SOLVER_STARTED $N"
fi
A=${SM/stateMachine/execution}:$N
landed(){ aws s3 ls "$SB/snf-jobs/$N/run_summaries/" 2>/dev/null | grep -q '\.json' || return 1; for l in $LANES; do aws s3 ls "$SB/snf-jobs/$N/lanes/$l/run_summaries/" 2>/dev/null | grep -q '\.json' || return 1; done; }
until landed; do s=$(aws stepfunctions describe-execution --execution-arn "$A" --query status --output text 2>/dev/null || echo RUNNING); [ "$s" = RUNNING ] || [ "$s" = SUCCEEDED ] || { log "SOLVER_$s"; exit 1; }; sleep 20; done
sleep 5
rm -rf "$D/summ"; mkdir -p "$D/summ"
summ "$SB/snf-jobs/$N/run_summaries/" > "$D/summ/root.json"
for l in $LANES; do summ "$SB/snf-jobs/$N/lanes/$l/run_summaries/" > "$D/summ/$l.json"; done
python3 - <<'PY'
import json,os
D=os.environ['D']; r=json.loads(open(f'{D}/summ/root.json').readline())
assert r.get('lane_campaigns_enabled') is True and r.get('campaign_lane')=='all', (r.get('lane_campaigns_enabled'),r.get('campaign_lane'))
# A reused Solver run must have used the schedule table asked for now; otherwise rerun with NEW_SOLVER=1.
want=os.environ.get('LANE_SCHEDULE_TABLE_S3_URI') or None
if want: assert r.get('lane_schedule_table_s3_uri')==want, ('schedule table', r.get('lane_schedule_table_s3_uri'), 'wanted', want)
print('SCHEDULE', r.get('lane_schedule_version'), r.get('lane_schedule_table_s3_uri'))
for o in r['lane_outputs']:
    s=json.loads(open(f"{D}/summ/{o['lane']}.json").readline()); assert s['campaign_lane']==o['lane']
    assert s.get('lane_schedule_version')==r.get('lane_schedule_version'), (o['lane'], s.get('lane_schedule_version'))
    cap={k:v for k,v in sorted(s['hour_capacities'].items(),key=lambda x:int(x[0])) if v>0}
    open(f"{D}/summ/{o['lane']}.cap",'w').write(json.dumps(cap,separators=(',',':')))
    print('LANE',o['lane'],'scheduled',s['scheduled_count'],'unscheduled',s.get('unscheduled_count'),'compliance',s.get('compliance_excluded_count'),'input',s.get('input_record_count'),'cap',cap)
PY
log "SOLVER_DONE $N"

# 3. Live PRIMARY ZIP correction per lane (parallel) + live check on Solver output (parallel; removals are by debt).
rm -rf "$D"/solout-* "$D"/zipout-* "$D"/final-*; PIDS=""
for l in $LANES; do
  mkdir -p "$D/solout-$l"; aws s3 sync "$SB/snf-jobs/$N/lanes/$l/scheduled_calls/" "$D/solout-$l/" --only-show-errors
  H=$(find "$D/solout-$l" -name '*.csv' | { grep -o 'hour=[0-9]*' || true; } | cut -d= -f2 | sort -un | tr '\n' ' ')
  C=$(cat "$D/summ/$l.cap"); for h in $H; do echo "$C" | grep -q "\"$h\":" || { log "CAP_$l missing hour $h with rows"; exit 1; }; done
  log "CAP_$l $C rows_hours $H"
  [ -n "$H" ] || { log "ZIP_SKIP_$l no rows"; continue; }
  RUN_ID=$(date -u +%Y%m%dT%H%M%SZ)-$l RUN_DATE=$BUSINESS_DATE HOUR_CAPACITIES_JSON=$C \
  SOURCE_URI=$SB/snf-jobs/$N/lanes/$l/scheduled_calls/ DEST_ROOT=$MB/zip-corrected-$l \
  LCID_URI=s3://cdk-slowking-assets-014948052063-us-east-2/f8190a01bffdcf59ec2e9e7382cf3dc394dd2f21b39c0a80e619a840cb1d62cb.csv \
  SOLVER_SCRIPT_URI=s3://cdk-slowking-assets-014948052063-us-east-2/a11ce92dab8c317bd5ecb9e751a82a93affc772e4f8497ab03e4cac195de1249.py \
    python3 "$HERE/zip.py" > "$D/zip-$l.log" 2>&1 & PIDS="$PIDS $l:$!"
done
python3 - <<'PY'
import csv,glob,re,os
D=os.environ['D']; out=open(f'{D}/today.tsv','w')
for lane in ('specialty','first_120_days','high_yield_cuspy','india'):
  for f in glob.glob(f'{D}/solout-{lane}/**/*.csv',recursive=True):
    h=int(re.search(r'hour=(\d+)',f).group(1))
    for row in csv.reader(open(f)):
      if row and row[0].isdigit(): out.write(f"{row[0]}\t{re.sub(r'[^0-9]','',row[4])[-10:]}\t{h}\t{lane}\n")
PY
log "CHECK_STARTED rows $(wc -l < "$D/today.tsv" | tr -d ' ')"
bash "$HERE/live-check.sh" "$D" "$LOOKBACK" > "$D/live-check.log" 2>&1 & P3=$!
for lp in $PIDS; do l=${lp%%:*}; wait "${lp#*:}" || { log "ZIP_FAILED_$l (see zip-$l.log)"; exit 1; }
  log "ZIP_DONE_$l $(grep ZIP_FINAL "$D/zip-$l.log" | python3 -c 'import sys,json; d=json.loads(sys.stdin.read().split("ZIP_FINAL=",1)[1]); print(d["totals"])')"
  mkdir -p "$D/zipout-$l"; aws s3 sync "$MB/zip-corrected-$l/integrate-ready/daily/scheduled_calls/" "$D/zipout-$l/" --only-show-errors
done
wait $P3 || { log "CHECK_FAILED (see live-check.log)"; exit 1; }
log "CHECK_DONE $(grep -E '^TXN' "$D/live-check.log") | $(grep -E '^(REMOVE|KEEP)' "$D/live-check.log" | tr '\n' ' ')"

# 4. Final rows = ZIP-corrected rows minus live-check debts.
python3 - <<'PY'
import csv,glob,os,re,collections,json
D=os.environ['D']
rm={r['debt'] for r in csv.DictReader(open(f'{D}/fast-remove.csv'))}
msg=[]; counts={}
for l in ('specialty','first_120_days','high_yield_cuspy','india'):
    kept=collections.Counter(); os.makedirs(f'{D}/final-{l}',exist_ok=True)
    for f in glob.glob(f'{D}/zipout-{l}/**/*.csv',recursive=True):
        hr=int(re.search(r'hour=(\d+)',f).group(1)); out=os.path.join(f'{D}/final-{l}',os.path.relpath(f,f'{D}/zipout-{l}')); os.makedirs(os.path.dirname(out),exist_ok=True)
        with open(f) as h, open(out,'w') as o:
            for line in h:
                if line.split(',',1)[0] in rm: continue
                o.write(line); kept[hr]+=1
    counts[l]=sum(kept.values()); msg.append(f"{l}: kept {counts[l]} by_hour {sorted(kept.items())}")
json.dump(counts,open(f'{D}/final-counts.json','w'))
open(f'{D}/kept.txt','w').write(f"removed_debts {len(rm)} | "+" | ".join(msg))
PY
for l in $LANES; do aws s3 sync "$D/final-$l/" "$MB/actual-call-filtered-$l/integrate-ready/daily/scheduled_calls/" --sse AES256 --only-show-errors; done
aws s3 cp "$D/fast-remove.csv" "$MB/actual-call-filtered/audit/removed-rows.csv" --sse AES256 --only-show-errors
log "READY $(cat "$D/kept.txt")"

# 5. Stage <ROOT>/run_summaries (lane_outputs -> staged lanes, final counts) and <ROOT>/lanes/<lane>/{scheduled_calls,run_summaries}.
WD=$(echo "$DAY" | tr '[:upper:]' '[:lower:]')
ROOT=$SB/manual-integrate-ready/$WD-daily-interprose-clean-live-zip-actual-calls-lanes/$BUSINESS_DATE/$N; echo "$ROOT" > "$D/dest.txt"
ROOT=$ROOT python3 - <<'PY'
import json,os
D=os.environ['D']; ROOT=os.environ['ROOT']; c=json.load(open(f'{D}/final-counts.json'))
r=json.loads(open(f'{D}/summ/root.json').readline())
for o in r['lane_outputs']: o['output_s3_uri']=f"{ROOT}/lanes/{o['lane']}"; o['scheduled_count']=c[o['lane']]
json.dump(r,open(f'{D}/summ/root-staged.json','w'))
PY
for l in $LANES; do
  [ -z "$(find "$D/final-$l" -name '*.csv' | head -1)" ] || aws s3 sync "$D/final-$l/" "$ROOT/lanes/$l/scheduled_calls/" --sse AES256 --only-show-errors
  aws s3 cp "$D/summ/$l.json" "$ROOT/lanes/$l/run_summaries/run-summary.json" --sse AES256 --only-show-errors
done
aws s3 cp "$D/summ/root-staged.json" "$ROOT/run_summaries/run-summary.json" --sse AES256 --only-show-errors
rm -rf "$D/verify"; aws s3 sync "$ROOT/" "$D/verify/" --only-show-errors
for l in $LANES; do
  if [ -z "$(find "$D/final-$l" -name '*.csv' | head -1)" ]; then log "STAGE_EMPTY $l"; continue; fi
  diff -r "$D/final-$l" "$D/verify/lanes/$l/scheduled_calls" >/dev/null && log "IDENTICAL $l rows=$(find "$D/final-$l" -name '*.csv' -exec cat {} + | wc -l | tr -d ' ')" || { log "MISMATCH $l"; exit 1; }
done
[ -z "$(aws s3 ls "$ROOT/scheduled_calls/" 2>/dev/null)" ] || { log "ROOT_SCHEDULED_CALLS_NOT_EMPTY"; exit 1; }
if grep -q enable_backup_campaigns "$D/solver-input.json" 2>/dev/null; then
  for l in $LANES; do
    [ -n "$(find "$D/final-$l" -name '*.csv' | head -1)" ] || continue
    W=$(find "$D/verify/lanes/$l/scheduled_calls" -name '*.csv' 2>/dev/null | python3 -c 'import sys,re,collections;c=collections.Counter(re.search(r"/window=(fixed|flex)/",p).group(1) if re.search(r"/window=(fixed|flex)/",p) else "MISSING" for p in sys.stdin.read().split());print(dict(c))')
    case "$W" in *MISSING*) log "WINDOW_MISSING $l $W"; exit 1;; esac
    log "WINDOWS $l files $W"
  done
fi
log "STAGED $ROOT"
echo "Integrate ONLY after explicit approval:  $HERE/start-integrate.sh $D"
