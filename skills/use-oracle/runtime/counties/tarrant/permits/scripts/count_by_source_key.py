"""Count the staged Tarrant property_improvement group by the permit-sources report's observed key."""
import json, os, re, sys, zipfile
from multiprocessing import Pool
from collections import defaultdict
G = sys.argv[1]
ARC = re.compile(r'^services[0-9]*\.arcgis\.com$')
DATES = ('permit_issue_date','application_received_date','final_inspection_date','completion_date','permit_close_date')
def key(url):
    s = re.sub(r'^(?:https?://|//)', '', url or '', flags=re.I).split('?')[0].lower()
    host, _, path = s.partition('/')
    host = re.sub(r':(?:80|443)$', '', re.sub(r'^www\.', '', host))
    segs = [p for p in path.split('/') if p]
    if (host == 'aca-prod.accela.com' or ARC.fullmatch(host)) and segs: return f'{host}/{segs[0]}'
    return host
def scan(names):
    out = defaultdict(lambda: [0, set(), None, None])
    for n in names:
        with zipfile.ZipFile(os.path.join(G, n)) as z:
            for m in z.namelist():
                if not re.fullmatch(r'property_improvement_\d+\.json', m): continue
                r = json.loads(z.read(m)); k = key((r.get('source_http_request') or {}).get('url'))
                o = out[k]; o[0] += 1; o[1].add(n)
                ds = [r[d] for d in DATES if r.get(d)]
                if ds:
                    lo, hi = min(ds), max(ds)
                    o[2] = lo if o[2] is None or lo < o[2] else o[2]; o[3] = hi if o[3] is None or hi > o[3] else o[3]
    return {k: (v[0], v[1], v[2], v[3]) for k, v in out.items()}
if __name__ == '__main__':
    names = sorted(f for f in os.listdir(G) if f.endswith('.zip'))
    chunks = [names[i::32] for i in range(32)]
    tot = defaultdict(lambda: [0, set(), None, None])
    with Pool(8) as p:
        for part in p.imap_unordered(scan, chunks):
            for k, (c, props, lo, hi) in part.items():
                t = tot[k]; t[0] += c; t[1] |= props
                if lo and (t[2] is None or lo < t[2]): t[2] = lo
                if hi and (t[3] is None or hi > t[3]): t[3] = hi
    res = {k: {'records': v[0], 'properties': len(v[1]), 'min_date': v[2], 'max_date': v[3]} for k, v in tot.items()}
    json.dump(res, sys.stdout, indent=1, sort_keys=True)
