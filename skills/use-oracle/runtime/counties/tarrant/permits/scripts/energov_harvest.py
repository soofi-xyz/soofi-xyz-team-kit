"""Tyler EnerGov CSS bulk permit harvester (anonymous public search API).
Usage: energov_harvest.py <jurisdiction> [--probe] [--page-size N] [--workers N]
Writes immutable raw page receipts to ../src/<jurisdiction>/pages/p<NNNNN>.json plus receipts.jsonl.
"""
import sys, json, time, hashlib, os, urllib.request, concurrent.futures as cf, threading
CONF = {
  "grand_prairie": ("https://egov.gptx.org/EnerGov_Prod/SelfService", "GrandPrairieTXProd", "GrandPrairieTXProd"),
  "hurst":         ("https://css.hursttx.gov/EnerGov_Prod/SelfService", "HurstTXProd", "HurstTXProd"),
  "colleyville":   ("https://selfservice.colleyville.com/energov_prod/selfservice", "EnerGovProd", "home"),
  "keller":        ("https://cityofkellertx-energovweb.tylerhost.net/apps/selfservice", "cityofkellertxprod", "cityofkellertxprod"),
  "trophy_club":   ("https://energovweb.trophyclub.org/EnerGovProd/SelfService", "TrophyClubTXProd", "TrophyClubTXProd"),
  "southlake":     ("https://energov.cityofsouthlake.com/EnerGov_Prod/SelfService", None, None),
}
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.join(HERE, "..", "src")
def crit(**kw):
    c = {"PageNumber": 0, "PageSize": 0, "SortBy": None, "SortAscending": False}; c.update(kw); return c
def body(page, size, sortby="CaseNumber", asc=True):
    pc = dict(PermitNumber=None, PermitTypeId="none", PermitWorkclassId="none", PermitStatusId="none", ProjectName=None,
              IssueDateFrom=None, IssueDateTo=None, Address=None, Description=None, ExpireDateFrom=None, ExpireDateTo=None,
              FinalDateFrom=None, FinalDateTo=None, ApplyDateFrom=None, ApplyDateTo=None, SearchMainAddress=False, ContactId=None,
              TypeId=None, WorkClassIds=None, ParcelNumber=None, ExcludeCases=None, EnableDescriptionSearch=False,
              PageNumber=page, PageSize=size, SortBy=sortby, SortAscending=asc)
    return dict(Keyword="", ExactMatch=False, SearchModule=1, FilterModule=2, SearchMainAddress=False, PlanCriteria=crit(),
                PermitCriteria=pc, InspectionCriteria=crit(), CodeCaseCriteria=crit(), RequestCriteria=crit(),
                BusinessLicenseCriteria=crit(), ProfessionalLicenseCriteria=crit(), LicenseCriteria=crit(), ProjectCriteria=crit(),
                PlanSortList=[], PermitSortList=[], InspectionSortList=[], CodeCaseSortList=[], RequestSortList=[], LicenseSortList=[],
                ProjectSortList=[], PageNumber=page, PageSize=size, SortBy=sortby, SortAscending=asc)
def fetch(j, page, size, tries=6):
    base, tn, tu = CONF[j]
    url = base + "/api/energov/search/search"
    b = json.dumps(body(page, size)).encode()
    hdr = {"Content-Type": "application/json;charset=utf-8", "tenantId": "1", "tenantName": tn, "Tyler-TenantUrl": tu,
           "Tyler-Tenant-Culture": "en-US", "User-Agent": "Mozilla/5.0 (compatible; public-records-harvest)"}
    for a in range(tries):
        t0 = time.time()
        try:
            raw = urllib.request.urlopen(urllib.request.Request(url, data=b, method="POST", headers=hdr), timeout=120).read()
            r = json.loads(raw)
            if not r.get("Success", True) and not r.get("Result"):
                raise RuntimeError("Success=false " + str(r.get("ErrorMessage"))[:200])
            return url, b, raw, r, time.time() - t0
        except Exception as e:
            err = e; time.sleep(min(60, 2 ** a))
    raise RuntimeError(f"{j} page {page}: {err}")
def run(j, size=100, workers=2, maxpages=None):
    d = os.path.join(SRC, j, "pages"); os.makedirs(d, exist_ok=True)
    url, b, raw, r, dt = fetch(j, 1, size)
    total = r["Result"]["PermitsFound"] if "PermitsFound" in r["Result"] else r["Result"].get("TotalFound")
    pages = (total + size - 1) // size
    if maxpages: pages = min(pages, maxpages)
    print(j, "total", total, "pages", pages, "first page s", round(dt, 2), flush=True)
    lock = threading.Lock(); rec = open(os.path.join(SRC, j, "receipts.jsonl"), "a")
    def one(p):
        fn = os.path.join(d, f"p{p:05d}.json")
        if os.path.exists(fn): return 0
        u, bb, raw, rr, dt = fetch(j, p, size)
        n = len(rr["Result"].get("EntityResults") or [])
        tmp = fn + ".tmp"; open(tmp, "wb").write(raw); os.replace(tmp, fn)
        with lock:
            rec.write(json.dumps({"page": p, "url": u, "method": "POST", "body_sha256": hashlib.sha256(bb).hexdigest(),
                                  "body": json.loads(bb), "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw),
                                  "rows": n, "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "secs": round(dt, 2)}) + "\n"); rec.flush()
        return n
    t0 = time.time(); done = 0
    with cf.ThreadPoolExecutor(workers) as ex:
        for i, n in enumerate(ex.map(one, range(1, pages + 1))):
            done += n
            if i % 200 == 0: print(j, "page", i + 1, "/", pages, "rows", done, "elapsed", round(time.time() - t0), flush=True)
    json.dump({"jurisdiction": j, "total_reported": total, "page_size": size, "pages": pages, "sort": "CaseNumber asc",
               "completed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, open(os.path.join(SRC, j, "manifest.json"), "w"), indent=1)
    print(j, "DONE rows", done, "secs", round(time.time() - t0), flush=True)
if __name__ == "__main__":
    j = sys.argv[1]; a = sys.argv[2:]
    size = int(a[a.index("--page-size") + 1]) if "--page-size" in a else 100
    w = int(a[a.index("--workers") + 1]) if "--workers" in a else 2
    if "--probe" in a:
        for s in (100, 500, 1000):
            try:
                u, b, raw, r, dt = fetch(j, 1, s, tries=1); R = r["Result"]; e = R.get("EntityResults") or []
                print(j, "size", s, "rows", len(e), "total", R.get("PermitsFound"), "secs", round(dt, 2), "bytes", len(raw))
            except Exception as ex: print(j, "size", s, "ERR", ex)
        if e: print(json.dumps(e[0])[:2500])
    else:
        run(j, size, w, int(a[a.index("--max-pages") + 1]) if "--max-pages" in a else None)
