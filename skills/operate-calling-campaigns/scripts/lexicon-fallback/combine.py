#!/usr/bin/env python3
"""combine.py <hour-dir> <prev-day-dir>

Apply rule results (<hour-dir>/out/*.csv) and live-check removals (<hour-dir>/live/fast-remove.csv) to the
previous day's final rows for that hour; write <hour-dir>/final/<lane>/hour=H/... and <hour-dir>/final-summary.json.
A debt-level fail removes the debt; a phone-level fail removes that (debt, phone); no row counts as a pass
(reported per rule as no_row). Rule 00 is skipped (Filter-only phone-owner check).
"""
import collections, csv, glob, json, os, re, sys

D, P = sys.argv[1:3]
SKIP = {'00_has_single_version_2_phone_owner'}
PHONE = {'00', '08', '23', '31', '32', '33', '34', '37'}
LANES = ('specialty', 'first_120_days', 'high_yield_cuspy', 'india')
sel = [l.rstrip('\n').split('\t') for l in open(f'{D}/sel.tsv')]
hours = {int(h) for _, _, h, _ in sel}
debts, pairs = {d for d, *_ in sel}, {(d, p) for d, p, *_ in sel}
bad_debt, bad_pair, report = collections.defaultdict(set), collections.defaultdict(set), {}
for f in sorted(glob.glob(f'{D}/out/*.csv')):
    rule = os.path.basename(f)[:-4]; ph = rule[:2] in PHONE
    seen, fail = set(), set()
    for debt, phone, ok in csv.reader(open(f)):
        k = (debt, phone) if ph else debt; seen.add(k)
        if ok != 't': fail.add(k)
    u = pairs if ph else debts; fail &= u
    report[rule] = {'level': 'phone' if ph else 'debt', 'failed': len(fail), 'no_row': len(u - seen), 'skipped': rule in SKIP}
    if rule not in SKIP:
        for k in fail: (bad_pair if ph else bad_debt)[k].add(rule)
live = {r['debt'] for r in csv.DictReader(open(f'{D}/live/fast-remove.csv'))}
for d in live: bad_debt[d].add('live_check')
removed, lanes = collections.Counter(), {}
for lane in LANES:
    kept = collections.Counter()
    for f in glob.glob(f'{P}/final-{lane}/**/*.csv', recursive=True):
        hr = int(re.search(r'hour=(\d+)', f).group(1))
        if hr not in hours: continue
        out = os.path.join(D, 'final', lane, os.path.relpath(f, f'{P}/final-{lane}'))
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(f) as h, open(out, 'w') as o:
            for line in h:
                row = next(csv.reader([line])); debt, phone = row[0], re.sub(r'[^0-9]', '', row[4])[-10:]
                why = bad_debt.get(debt, set()) | bad_pair.get((debt, phone), set())
                if why: removed[','.join(sorted(why))] += 1; continue
                o.write(line); kept[hr] += 1
    lanes[lane] = {'kept': sum(kept.values()), 'by_hour': dict(sorted(kept.items()))}
s = {'rules': report, 'live_check_debts': len(live), 'removed_rows': sum(removed.values()),
     'removed_rows_by_rules': dict(removed.most_common()), 'lanes': lanes}
json.dump(s, open(f'{D}/final-summary.json', 'w'), indent=1)
print(json.dumps({k: s[k] for k in ('live_check_debts', 'removed_rows', 'lanes')}))
