"""Reconcile the Tarrant permit gap-fill artifacts (out/<jurisdiction>/) with gates modeled on
use-oracle's reconcile-county.mjs permit gates. This harvest ran outside Restate, so there is no
CountyLedger: the gates are computed from the artifact files.

Usage: python3 -I code/reconcile_permits.py <run dir>   (writes <run dir>/reconcile-manifest.json)
"""
import hashlib, json, os, sys
from collections import Counter

run = sys.argv[1]
out = os.path.join(run, 'out')
jurs = sorted(d for d in os.listdir(out) if os.path.isdir(os.path.join(out, d)))

def rows(path):
    if not os.path.exists(path):
        return
    with open(path) as fh:
        for line in fh:
            if line.strip():
                yield json.loads(line)

gates = {}
per = {}
total_matched = 0
all_keys = Counter()
failures = []
for j in jurs:
    d = os.path.join(out, j)
    n_perm = sum(1 for _ in rows(os.path.join(d, 'permits.jsonl')))
    matched = list(rows(os.path.join(d, 'matched.jsonl')))
    n_unm, unm_reasons, unm_no_reason = 0, Counter(), 0
    for r in rows(os.path.join(d, 'unmatched.jsonl')):
        n_unm += 1
        if r.get('match_method'):
            unm_reasons[r['match_method']] += 1
        else:
            unm_no_reason += 1
    n_exc = sum(1 for _ in rows(os.path.join(d, 'excluded.jsonl')))
    m_no_parcel = sum(1 for r in matched if not r.get('request_identifier_parcel'))
    m_no_raw = sum(1 for r in matched if not (r.get('raw_sha256') and r.get('source_http_request')))
    keys = Counter((r.get('case_type') or '', r.get('permit_number') or '', r.get('source_record_id') or '') for r in matched)
    dup = sum(c - 1 for c in keys.values() if c > 1)
    for (ct, pn, _), c in keys.items():
        all_keys[(j, ct, pn)] += c
    total_matched += len(matched)
    # permits.jsonl holds improvement permits only; excluded.jsonl (non-improvements) is separate.
    accounted = len(matched) + n_unm
    per[j] = {
        'permits': n_perm, 'matched': len(matched), 'unmatched': n_unm, 'excluded': n_exc,
        'accounted': accounted, 'unmatched_reasons': dict(unm_reasons), 'unmatched_without_reason': unm_no_reason,
        'matched_without_parcel': m_no_parcel, 'matched_without_provenance': m_no_raw,
        'duplicate_keys_in_matched': dup,
    }
    if accounted != n_perm:
        failures.append(f'{j}: permits {n_perm} != matched+unmatched {accounted}')

def gate(name, ok, detail):
    gates[name] = {'ok': ok, 'detail': detail}

gate('permits_accounted', all(p['accounted'] == p['permits'] for p in per.values()),
     'every improvement permit is matched or unmatched (non-improvements kept apart in excluded.jsonl)' + ('' if not failures else f': {failures}'))
gate('permits_linked', all(p['unmatched_without_reason'] == 0 and p['matched_without_parcel'] == 0 for p in per.values()),
     'every matched permit carries a parcel; every unmatched one a reason')
gate('provenance', all(p['matched_without_provenance'] == 0 for p in per.values()),
     'every matched permit carries source_http_request and raw_sha256')
gate('no_duplicate_keys', all(p['duplicate_keys_in_matched'] == 0 for p in per.values()),
     'no (case_type, permit_number, source_record_id) repeats within a jurisdiction')
gate('matches_published', total_matched == 430291,
     f'matched total {total_matched} vs 430,291 new records in archive baguqeerauyztzy3dbtg4k7sod62q4rfiege3dct7fwvwk7kvt5z4askk6j7a')
not_run = {
    'seed_accounted / seed_complete / ready_hash_coverage / ledger_files_agree': 'no CountyLedger: the harvest ran as standalone scripts, not Restate',
    'tombstones_excluded': 'no tombstone list in this run; parcels came from the published TX/tarrant/county archive',
    'permits_complete': 'blocked and no-source jurisdictions listed in the hand-back; not machine-checked here',
}
manifest = {'run_dir': run, 'jurisdictions': per, 'gates': gates, 'not_run': not_run,
            'all_gates_ok': all(g['ok'] for g in gates.values())}
with open(os.path.join(run, 'reconcile-manifest.json'), 'w') as fh:
    json.dump(manifest, fh, indent=2)
print(json.dumps({'gates': gates, 'all_gates_ok': manifest['all_gates_ok']}, indent=1))
for j, p in per.items():
    print(j, {k: p[k] for k in ('permits', 'matched', 'unmatched', 'excluded', 'duplicate_keys_in_matched')})
