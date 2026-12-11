import json, os, glob, collections
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "out")
rows = []
for d in sorted(glob.glob(os.path.join(OUT, "*", "match_report.json"))):
    j = os.path.basename(os.path.dirname(d)); r = json.load(open(d))
    dates = []; st = collections.Counter(); ty = 0
    for line in open(os.path.join(OUT, j, "permits.jsonl")):
        p = json.loads(line); x = p.get("permit_issue_date") or p.get("application_received_date")
        if x: dates.append(x)
        ty += p.get("improvement_type") is not None
    dates.sort(); n = r["permits"]
    rows.append(dict(j=j, harvested=n, matched=r["matched_permits"], permit_match_pct=r["permit_match_pct"], parcels=r["tad_parcels_in_city"],
                     parcels_with_permit=r["parcels_with_permit_in_city"], parcel_cov=r["parcel_coverage_pct"],
                     first=dates[len(dates)//1000] if dates else None, p_min=dates[0] if dates else None, last=dates[-1] if dates else None,
                     typed_pct=round(100*ty/max(1,n),1)))
for r in rows: print(json.dumps(r))
