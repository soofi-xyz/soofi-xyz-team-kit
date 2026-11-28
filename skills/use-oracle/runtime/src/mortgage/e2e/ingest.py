import json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from persist import post
res = json.load(open('resolved.json')); log = open('ingest-ledger.jsonl', 'a')
for c in res:
    g = json.load(open(f'groups/{c}.persist.json'))
    s, b = post('validate', g)
    if not (s == 200 and b.get('data', {}).get('valid')): print(c, 'INVALID', s, b); continue
    for a in range(5):
        s, b = post('ingest', g, timeout=300)
        if s == 200 or (400 <= s < 500 and s != 429): break
        time.sleep(10 * (a + 1))
    d = b.get('data', {}) if isinstance(b, dict) else {}
    vs = [v['@value'] for v in d.get('vertices', {}).get('upserted', [])]
    es = [e['@value'] for e in d.get('edges', {}).get('upserted', [])]
    rec = {'county': c, 'status': s, 'vertices': [(v['label'], v['id']['@value']) for v in vs], 'edges': [(e['label'], e['id']['@value']) for e in es], 't': time.strftime('%Y-%m-%dT%H:%M:%S')}
    if s != 200: rec['error'] = json.dumps(b)[:500]
    log.write(json.dumps(rec) + '\n'); log.flush()
    print(c, s, [l for l, _ in rec['vertices']], [l for l, _ in rec['edges']], rec.get('error', ''))
