"""Normalize raw harvested receipts into one permit row per source record.
Usage: normalize.py <jurisdiction> energov|mygov
Output: ../out/<j>/permits.jsonl (one row per unique source record, raw fields retained) + excluded.jsonl"""
import sys, os, json, glob, hashlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lexmap as L
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.join(HERE, "..", "src"); OUT = os.path.join(HERE, "..", "out")
def energov(j):
    rec = {}
    for line in open(os.path.join(SRC, j, "receipts.jsonl")):
        r = json.loads(line); rec[r["file"] if "file" in r else f"p{r['page']:05d}.json"] = r
    seen = {}
    for fn in sorted(glob.glob(os.path.join(SRC, j, "pages", "*.json"))):
        b = os.path.basename(fn); r = rec.get(b)
        if r is None: continue
        for e in json.load(open(fn))["Result"].get("EntityResults") or []:
            if e["CaseId"] in seen: continue
            text = " | ".join(x for x in (e.get("CaseType"), e.get("CaseWorkclass")) if x)
            a = e.get("Address") or {}
            row = {"jurisdiction": j, "vendor": "tyler-energov-css", "source_record_id": e["CaseId"], "permit_number": e["CaseNumber"],
                   "case_type": e.get("CaseType"), "workclass": e.get("CaseWorkclass"), "status_raw": e.get("CaseStatus"),
                   "description": e.get("Description") or None, "address_raw": e.get("AddressDisplay"),
                   "address_line": " ".join(x for x in (a.get("AddressLine1"), a.get("PreDirection"), a.get("AddressLine2"), a.get("StreetTypeName"), a.get("PostDirection")) if x) or None,
                   "unit": a.get("UnitOrSuite") or None, "city_raw": a.get("City") or None, "parcel_raw": e.get("MainParcel") or None,
                   "apply_date_raw": e.get("ApplyDate"), "issue_date_raw": e.get("IssueDate"), "final_date_raw": e.get("FinalDate"),
                   "complete_date_raw": e.get("CompleteDate"), "expire_date_raw": e.get("ExpireDate"),
                   "application_received_date": L.iso_date(e.get("ApplyDate")), "permit_issue_date": L.iso_date(e.get("IssueDate")),
                   "final_inspection_date": L.iso_date(e.get("FinalDate")), "completion_date": L.iso_date(e.get("CompleteDate")),
                   "improvement_type": L.improvement_type(text), "improvement_action": L.improvement_action(text),
                   "improvement_status": L.improvement_status(e.get("CaseStatus")),
                   "source_http_request": {"method": "POST", "url": r["url"], "headers": {"content-type": "application/json"}, "json": r["body"]},
                   "raw_file": f"src/{j}/pages/{b}", "raw_sha256": r["sha256"], "fetched_at": r["fetched_at"],
                   "excluded": bool(L.EXCLUDE.search(text))}
            seen[e["CaseId"]] = row
    return seen.values()
def mygov(j):
    rec = {}
    for line in open(os.path.join(SRC, j, "receipts.jsonl")):
        r = json.loads(line); rec[r["location_id"]] = r
    for lid, r in sorted(rec.items()):
        fn = os.path.join(SRC, j, "projects", lid + ".json")
        if not os.path.exists(fn): continue
        for p in (json.load(open(fn)) or {}).get("projects") or []:
            title = p.get("title") or ""; st = (p.get("status") or "").lower()
            done = p.get("date_completed") if p.get("date_completed", "").startswith(("19", "20")) else None
            status = L.improvement_status(st) if st not in ("complete", "completed", "closed", "finaled", "final") else "Completed"
            yield {"jurisdiction": j, "vendor": "mygov", "source_record_id": str(p.get("project_id") or p.get("id")), "permit_number": p.get("code_id"),
                   "case_type": title, "workclass": None, "status_raw": p.get("status"), "status_type_raw": p.get("status_type"),
                   "description": p.get("description") or None, "address_raw": r.get("location_address"), "address_line": None, "unit": None,
                   "city_raw": None, "parcel_raw": None, "location_id": lid,
                   "apply_date_raw": p.get("date_created"), "issue_date_raw": None, "final_date_raw": None,
                   "complete_date_raw": p.get("date_completed"), "expire_date_raw": None,
                   "application_received_date": L.iso_date(p.get("date_created")), "permit_issue_date": None, "final_inspection_date": None,
                   "completion_date": L.iso_date(done) if status == "Completed" else None,
                   "permit_close_date": L.iso_date(done) if status != "Completed" and done else None,
                   "improvement_type": L.improvement_type(title), "improvement_action": L.improvement_action(title),
                   "improvement_status": status,
                   "source_http_request": {"method": "POST", "url": r["url"], "headers": {"content-type": "application/x-www-form-urlencoded"},
                                           "body": f"module=pi&location_id={lid}"},
                   "raw_file": f"src/{j}/projects/{lid}.json", "raw_sha256": r["sha256"], "fetched_at": r["fetched_at"],
                   "excluded": bool(L.EXCLUDE.search(title))}
def main():
    j, kind = sys.argv[1:3]
    rows = list(energov(j) if kind == "energov" else mygov(j))
    os.makedirs(os.path.join(OUT, j), exist_ok=True)
    n = {"kept": 0, "excluded": 0}
    with open(os.path.join(OUT, j, "permits.jsonl"), "w") as k, open(os.path.join(OUT, j, "excluded.jsonl"), "w") as x:
        for r in rows:
            (x if r["excluded"] else k).write(json.dumps(r) + "\n"); n["excluded" if r["excluded"] else "kept"] += 1
    print(j, n)
if __name__ == "__main__": main()
