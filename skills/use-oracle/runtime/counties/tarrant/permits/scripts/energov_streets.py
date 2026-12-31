"""EnerGov CSS harvester partitioned under the 10,000-hit Elasticsearch window.
mode all:     page the whole permit index (only when total < 10,000)
mode streets: one ExactMatch keyword query per distinct situs street core name of the jurisdiction's TAD parcels;
              streets whose hit count is >= 10,000 fall back to one ExactMatch query per parcel address.
Usage: energov_streets.py <jurisdiction> <TAD city label> all|streets [--workers N]
"""
import sys, os, json, time, hashlib, re, threading, concurrent.futures as cf, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from energov_harvest import CONF, body, SRC
import duckdb
CAP = 10000; SIZE = 1000
SUFFIX = set("ST AVE AV DR RD LN CT CIR BLVD PKWY WAY TR TRL PL HWY FWY LOOP PT TER CV XING RUN PATH SQ ROW BND PASS VW HL HLS PK ALY CRES WALK EXPY TERR TRCE TRAIL LANE DRIVE ROAD STREET AVENUE COURT PLACE CIRCLE PKY PKWAY BLV BV CR CI TRL TL WY HTS PLZ STRA FRWY".split())
DIRS = set("N S E W NE NW SE SW".split())
def core(street):
    t = street.split()
    while t and t[0] in DIRS: t = t[1:]
    while len(t) > 1 and (t[-1] in SUFFIX or t[-1] in DIRS): t = t[:-1]
    return " ".join(t)
def post(j, kw, page, exact=True, tries=6):
    base, tn, tu = CONF[j]; url = base + "/api/energov/search/search"
    bd = body(page, SIZE, "IssueDate", False); bd["Keyword"] = kw; bd["ExactMatch"] = exact and bool(kw)
    b = json.dumps(bd).encode()
    hdr = {"Content-Type": "application/json;charset=utf-8", "tenantId": "1", "tenantName": tn, "Tyler-TenantUrl": tu,
           "Tyler-Tenant-Culture": "en-US", "User-Agent": "Mozilla/5.0 (compatible; public-records-harvest)"}
    err = None
    for a in range(tries):
        try:
            t0 = time.time()
            raw = urllib.request.urlopen(urllib.request.Request(url, data=b, method="POST", headers=hdr), timeout=180).read()
            r = json.loads(raw)
            if not r.get("Success", True): raise RuntimeError("Success=false " + str(r.get("ErrorMessage"))[:150])
            return url, bd, raw, r["Result"], time.time() - t0
        except Exception as e:
            err = e; time.sleep(min(60, 3 * 2 ** a))
    raise RuntimeError(f"{j} {kw!r} p{page}: {err}")
class Harvest:
    def __init__(s, j):
        s.j = j; s.d = os.path.join(SRC, j, "pages"); os.makedirs(s.d, exist_ok=True)
        s.lock = threading.Lock(); s.rec = open(os.path.join(SRC, j, "receipts.jsonl"), "a")
        s.qlog = open(os.path.join(SRC, j, "queries.jsonl"), "a")
        s.done = set()
        p = os.path.join(SRC, j, "queries.jsonl")
        for line in open(p):
            try: q = json.loads(line); s.done.add(q["keyword"]) if q.get("status") == "complete" else None
            except Exception: pass
    def save(s, kw, page, u, bd, raw, R, dt):
        key = hashlib.sha1(kw.encode()).hexdigest()[:12]
        fn = os.path.join(s.d, f"{key}_p{page:03d}.json"); tmp = fn + ".tmp"
        open(tmp, "wb").write(raw); os.replace(tmp, fn)
        with s.lock:
            s.rec.write(json.dumps({"keyword": kw, "page": page, "file": os.path.basename(fn), "url": u, "method": "POST", "body": bd,
                "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw), "rows": len(R.get("EntityResults") or []),
                "permits_found": R.get("PermitsFound"), "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "secs": round(dt, 2)}) + "\n"); s.rec.flush()
    def query(s, kw):
        """returns ('complete'|'over_cap', total)"""
        if kw in s.done: return "skip", 0
        u, bd, raw, R, dt = post(s.j, kw, 1); total = R.get("PermitsFound") or 0
        if total >= CAP:
            s.log(kw, "over_cap", total); return "over_cap", total
        s.save(kw, 1, u, bd, raw, R, dt)
        for p in range(2, (total + SIZE - 1) // SIZE + 1):
            s.save(kw, p, *post(s.j, kw, p))
        s.log(kw, "complete", total); return "complete", total
    def log(s, kw, st, total):
        with s.lock:
            s.qlog.write(json.dumps({"keyword": kw, "status": st, "permits_found": total, "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}) + "\n"); s.qlog.flush()
def main():
    j, city, mode = sys.argv[1:4]; a = sys.argv[4:]
    w = int(a[a.index("--workers") + 1]) if "--workers" in a else 3
    open(os.path.join(SRC, j, "queries.jsonl") if os.path.isdir(os.path.join(SRC, j)) else os.devnull, "a").close()
    os.makedirs(os.path.join(SRC, j), exist_ok=True); open(os.path.join(SRC, j, "queries.jsonl"), "a").close()
    H = Harvest(j); t0 = time.time()
    if mode == "all":
        st, tot = H.query("")  # empty keyword with ExactMatch False == whole index
        print(j, st, tot); return
    con = duckdb.connect()
    addrs = [r[0] for r in con.sql(f"select distinct trim(split_part(addr, ',', 1)) from '{SRC}/../atlas/situs.parquet' where split_part(addr, ',', 2) ilike ' {city}'").fetchall()]
    streets = {}
    for ad in addrs:
        m = re.match(r"^\d+[A-Z]?\s+(.*)$", ad)
        if not m: continue
        c = core(m.group(1))
        if c: streets.setdefault(c, []).append(ad)
    print(j, "addresses", len(addrs), "street cores", len(streets), flush=True)
    over = []; n = 0; rows = 0
    with cf.ThreadPoolExecutor(w) as ex:
        futs = {ex.submit(H.query, c): c for c in sorted(streets)}
        for f in cf.as_completed(futs):
            st, tot = f.result(); n += 1; rows += tot if st == "complete" else 0
            if st == "over_cap": over.append(futs[f])
            if n % 100 == 0: print(j, n, "/", len(streets), "hits", rows, "elapsed", round(time.time() - t0), flush=True)
    print(j, "over-cap streets", over, flush=True)
    with cf.ThreadPoolExecutor(w) as ex:
        for st, tot in ex.map(H.query, [ad for c in over for ad in streets[c]]): pass
    json.dump({"jurisdiction": j, "tad_city": city, "mode": mode, "streets": len(streets), "over_cap_streets": over,
               "completed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "secs": round(time.time() - t0)},
              open(os.path.join(SRC, j, "manifest.json"), "w"), indent=1)
    print(j, "DONE secs", round(time.time() - t0), flush=True)
if __name__ == "__main__": main()
