"""MyGov (public.mygov.us) per-address permit harvester, keyed by TAD situs addresses.
Anonymous: GET /<tenant>/lookup (session cookie) -> POST /<tenant>/getLookupResults address_search
-> POST /oac/home/getLocationModuleProjects module=pi location_id.
Usage: mygov_harvest.py <jurisdiction> <tenant> "<TAD city>" [--workers N] [--limit N]
"""
import sys, os, json, time, re, hashlib, threading, http.cookiejar, urllib.request, urllib.parse, concurrent.futures as cf
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from energov_streets import core
import duckdb
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.join(HERE, "..", "src")
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130 Safari/537.36"
tl = threading.local()
def opener(tenant):
    if getattr(tl, "op", None) is None:
        cj = http.cookiejar.CookieJar(); op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
        op.addheaders = [("User-Agent", UA), ("X-Requested-With", "XMLHttpRequest")]
        op.open(f"https://public.mygov.us/{tenant}/lookup", timeout=60).read(); tl.op = op
    return tl.op
def post(tenant, url, data, tries=6):
    err = None
    for a in range(tries):
        try:
            raw = opener(tenant).open(url, urllib.parse.urlencode(data).encode(), timeout=60).read()
            return raw, json.loads(raw)
        except Exception as e:
            err = e; tl.op = None; time.sleep(min(60, 2 * 2 ** a))
    raise RuntimeError(f"{url} {data}: {err}")
def main():
    j, tenant, city = sys.argv[1:4]; a = sys.argv[4:]
    w = int(a[a.index("--workers") + 1]) if "--workers" in a else 3
    lim = int(a[a.index("--limit") + 1]) if "--limit" in a else None
    d = os.path.join(SRC, j); os.makedirs(os.path.join(d, "projects"), exist_ok=True)
    con = duckdb.connect()
    addrs = [r[0] for r in con.sql(f"select distinct trim(split_part(addr, ',', 1)) from '{SRC}/../atlas/situs.parquet' where split_part(addr, ',', 2) ilike ' {city}' order by 1").fetchall()]
    if lim: addrs = addrs[:lim]
    lk_path = os.path.join(d, "lookups.jsonl"); done = set()
    if os.path.exists(lk_path):
        for line in open(lk_path):
            try: done.add(json.loads(line)["tad_address"])
            except Exception: pass
    lock = threading.Lock(); lk = open(lk_path, "a"); rec = open(os.path.join(d, "receipts.jsonl"), "a")
    seen_loc = set(os.path.splitext(f)[0] for f in os.listdir(os.path.join(d, "projects")))
    stats = {"lookups": 0, "locations": 0, "projects": 0}
    def fetch_loc(l):
        lid = str(l["location_id"])
        with lock:
            if lid in seen_loc: return lid
            seen_loc.add(lid)
        pu = "https://public.mygov.us/oac/home/getLocationModuleProjects"
        praw, p = post(tenant, pu, {"module": "pi", "location_id": lid})
        fn = os.path.join(d, "projects", lid + ".json"); open(fn + ".tmp", "wb").write(praw); os.replace(fn + ".tmp", fn)
        with lock:
            rec.write(json.dumps({"location_id": lid, "location_address": l.get("address"), "url": pu, "method": "POST",
                "form": {"module": "pi", "location_id": lid}, "sha256": hashlib.sha256(praw).hexdigest(), "bytes": len(praw),
                "projects": len((p or {}).get("projects") or []) if isinstance(p, dict) else None,
                "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}) + "\n"); rec.flush()
            stats["locations"] += 1; stats["projects"] += len((p or {}).get("projects") or []) if isinstance(p, dict) else 0
        return lid
    def lookup(q):
        u = f"https://public.mygov.us/{tenant}/getLookupResults"
        raw, locs = post(tenant, u, {"address_search": q}); return u, raw, locs or []
    def log(ad, q, u, raw, n, out):
        with lock:
            lk.write(json.dumps({"tad_address": ad, "query": q, "url": u, "results": n, "matched_locations": out,
                                 "lookup_sha256": hashlib.sha256(raw).hexdigest(), "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}) + "\n"); lk.flush()
            stats["lookups"] += 1
    def per_address(ad):
        m = re.match(r"^(\d+)[A-Z]?\s+(.*)$", ad)
        if not m: return
        num, c = m.group(1), core(m.group(2)); q = f"{num} {c}"
        u, raw, locs = lookup(q)
        hits = [l for l in locs if str(l.get("address", "")).upper().startswith(num + " ") and c.upper() in str(l.get("address", "")).upper()]
        log(ad, q, u, raw, len(locs), [fetch_loc(l) for l in hits])
    def one(street):
        c, ads = street
        ads = [a for a in ads if a not in done]
        if not ads: return
        u, raw, locs = lookup(c)
        if len(locs) >= 100:
            for ad in ads: per_address(ad)
            return
        for ad in ads:
            m = re.match(r"^(\d+)[A-Z]?\s+(.*)$", ad)
            if not m: continue
            num = m.group(1)
            hits = [l for l in locs if str(l.get("address", "")).upper().startswith(num + " ") and c.upper() in str(l.get("address", "")).upper()]
            log(ad, c, u, raw, len(locs), [fetch_loc(l) for l in hits])
    streets = {}
    for ad in addrs:
        m = re.match(r"^(\d+)[A-Z]?\s+(.*)$", ad)
        if m: streets.setdefault(core(m.group(2)), []).append(ad)
    addrs_by_street = sorted(streets.items())
    t0 = time.time(); print(j, "addresses", len(addrs), "already", len(done), flush=True)
    with cf.ThreadPoolExecutor(w) as ex:
        for i, _ in enumerate(ex.map(one, addrs_by_street)):
            if i % 100 == 0: print(j, i, "/", len(addrs_by_street), stats, "elapsed", round(time.time() - t0), flush=True)
    json.dump({"jurisdiction": j, "tenant": tenant, "tad_city": city, "addresses": len(addrs), **stats,
               "completed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "secs": round(time.time() - t0)},
              open(os.path.join(d, "manifest.json"), "w"), indent=1)
    print(j, "DONE", stats, round(time.time() - t0), flush=True)
if __name__ == "__main__": main()
