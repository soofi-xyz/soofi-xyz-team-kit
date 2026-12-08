#!/bin/bash
# prep-hour.sh <lex-dir> <prev-day-dir> <YYYY-MM-DD> <hour>
# Fallback when today's Filter is missing or late: re-check one hour of the previous day's final schedule
# (<prev-day-dir>/final-<lane>, from run-day.sh) against live Interprose using the lexicon rule SQL.
# Needs <lex-dir>/sql from build-sql.py. Writes <lex-dir>/h<H>/{sel.tsv,out/,live/}. Then run combine.py and stage.sh.
# Runs in parallel: live check (daily/live-check.sh), direct rules 06/31/32, and the generic rules (8 at a time).
# Generic run skips 00 (Filter-only phone-owner check), 06/31/32 (direct), and 08/21/22/23/33 (too slow at
# hour scale; live check covers active/unsafe phones, account status and 7-in-7).
set -uo pipefail
: "${AWS_PROFILE:?set AWS_PROFILE to the verified prod profile}"
L=$(cd "$1" && pwd); P=$(cd "$2" && pwd); DATE=$3; H=$4; HERE=$(cd "$(dirname "$0")" && pwd)
LOOKBACK=$(python3 -c "import datetime as d;print(d.date.fromisoformat('$DATE')-d.timedelta(days=6))")
[ -s "$L/sel.tsv" ] || P=$P python3 - > "$L/sel.tsv" <<'PY'
import csv,glob,os,re
P=os.environ['P']
for lane in ('specialty','first_120_days','high_yield_cuspy','india'):
  for f in glob.glob(f'{P}/final-{lane}/**/*.csv',recursive=True):
    h=int(re.search(r'hour=(\d+)',f).group(1))
    for row in csv.reader(open(f)):
      if row and row[0].isdigit(): print(f"{row[0]}\t{re.sub(r'[^0-9]','',row[4])[-10:]}\t{h}\t{lane}")
PY
D=$L/h$H; mkdir -p "$D/out" "$D/live"
awk -F'\t' -v h="$H" '$3==h' "$L/sel.tsv" > "$D/sel.tsv"; echo "SEL $(wc -l < "$D/sel.tsv")"
cp "$D/sel.tsv" "$D/live/today.tsv"
( bash "$HERE/../daily/live-check.sh" "$D/live" "$LOOKBACK" > "$D/live/live-check.log" 2>&1 && echo "LIVE_CHECK_DONE removed_rows $(($(wc -l < "$D/live/fast-remove.csv")-1))" || echo "LIVE_CHECK_FAILED (see $D/live/live-check.log)" ) &
( bash "$HERE/direct-rules.sh" "$D/sel.tsv" "$D/out" "$DATE" > "$D/direct.log" 2>&1; echo "DIRECT_DONE $(grep '^R' "$D/direct.log" | tr '\n' ' ') $(grep -m1 ERROR "$D/direct.log")" ) &
grep -v -E '^(00|06|08|21|22|23|31|32|33)_' "$L/sql/rules.txt" |
  xargs -P 8 -n 1 bash -c 'S=$(date +%s); bash "$0/run-rule.sh" "$3" "$1/sel.tsv" "$2/sql" "$1/out" > "$1/out/$3.log" 2>&1; echo "$3 $(( $(date +%s)-S ))s $(grep -h ^RESULT "$1/out/$3.log" || grep -i -m1 error "$1/out/$3.log" | cut -c1-160)"' "$HERE" "$D" "$L"
wait; echo "HOUR_${H}_RULES_DONE"
