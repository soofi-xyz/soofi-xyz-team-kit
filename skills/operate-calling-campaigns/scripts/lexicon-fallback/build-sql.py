#!/usr/bin/env python3
"""build-sql.py <lexicon-rulesets-dir> <YYYY-MM-DD> <out-dir> [ruleset]

Convert one lexicon ruleset's Spark SQL rules to PostgreSQL for Interprose (spring schema).
Writes <out-dir>/NN_<rule>.sql and <out-dir>/rules.txt. Default ruleset: phone-interactions,
the only active ruleset whose context matches {call-solver, PHONE, NORMAL_DAILY, HOURLY}.
Get the rulesets with: git archive origin/main src/data/rulesets | tar -x  (lexicon repo).
"""
import datetime as dt, json, os, re, sys
from zoneinfo import ZoneInfo

src, date, out = sys.argv[1:4]
ruleset = sys.argv[4] if len(sys.argv) > 4 else 'phone-interactions'
d = dt.date.fromisoformat(date)
start = lambda x: dt.datetime.combine(x, dt.time(), ZoneInfo('America/New_York')).astimezone(dt.timezone.utc).strftime("'%Y-%m-%dT%H:%M:%S.000Z'")
q = lambda x: f"'{x.isoformat()}'"
P = {'__TODAY_START__': start(d), '__TOMORROW_START__': start(d + dt.timedelta(days=1)),
     '__TODAY_DAY_OF_WEEK__': d.strftime('%A').upper(), '__LOCAL_DAY_OF_WEEK__': d.strftime('%A').upper(),
     '__THIRTY_DAYS_AGO__': q(d - dt.timedelta(days=30)), '__FIVE_YEARS_AGO__': q(d.replace(year=d.year - 5)),
     '__SEVEN_DAYS_AGO__': q(d - dt.timedelta(days=7)), '__ONE_DAY_AGO__': q(d - dt.timedelta(days=1)), '__TODAY__': q(d)}
rs = json.load(open(f'{src}/{ruleset}/ruleset.json'))
os.makedirs(out, exist_ok=True); names = []
for r in rs['rules']:
    s = open(f"{src}/" + r['query_path'].rsplit('.', 1)[0] + '.sql').read()
    for k in sorted(P, key=len, reverse=True):  # quoted placeholder first, so values are not double-quoted
        s = s.replace("'" + k + "'", "'" + P[k].strip("'") + "'").replace(k, P[k])
    s = re.sub(r"INTERVAL\s+(\d+)\s+(\w+)", r"INTERVAL '\1 \2'", s, flags=re.I)
    s = re.sub(r'\bAS\s+STRING\b', 'AS text', s, flags=re.I)
    s = re.sub(r'\bregexp_replace\s*\(', 'pg_temp.rr(', s, flags=re.I)  # Spark replaces all matches
    s = re.sub(r'\bINSTR\s*\(', 'strpos(', s, flags=re.I)
    s = re.sub(r'\bRLIKE\b', '~', s, flags=re.I)
    s = s.replace('\\\\', '\\').strip().rstrip(';')
    n = f"{r['order']:02d}_{r['id']}"; names.append(n)
    open(f'{out}/{n}.sql', 'w').write(s)
open(f'{out}/rules.txt', 'w').write('\n'.join(names) + '\n')
print(f'{len(names)} rules -> {out}')
