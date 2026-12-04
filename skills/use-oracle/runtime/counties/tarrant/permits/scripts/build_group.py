"""Build the TX/tarrant property_improvement group directory (one subdirectory per property: Seed root + Property
Improvement root), merging the currently registered records (reconstructed from the published Atlas tables of
archive baguqeerahcobnmca44etjkstsisykasevkbn2uvdsmito6aow4qysxjipsua) with newly harvested jurisdictions.
Usage: build_group.py <out-dir> [--accts a,b,c] [--only-new] [--jurisdictions j1,j2]"""
import sys, os, json, glob, hashlib, collections
import duckdb
HERE = os.path.dirname(os.path.abspath(__file__)); ATL = os.path.join(HERE, "..", "atlas"); OUT = os.path.join(HERE, "..", "out")
SEED = os.environ.get("TARRANT_SEED_SCHEMA", "bafkreibhurphpjdq33ysit57jtzmdldgngepsdbsw4vm7esawth2ezgaxu")
PI = os.environ.get("TARRANT_PI_SCHEMA", "bafkreicyzywzwhmguojpi2otgrwsyi37le3u4lnavljbxu76cnrudxaxfu")
PI_REQUIRED = ("source_http_request", "request_identifier", "improvement_type", "improvement_status", "completion_date", "contractor_type")
PI_FIELDS = ("application_received_date", "completion_date", "contractor_type", "fee", "final_inspection_date", "improvement_action",
             "improvement_status", "improvement_type", "is_disaster_recovery", "is_owner_builder", "permit_close_date", "permit_issue_date",
             "permit_number", "permit_required", "private_provider_inspections", "private_provider_plan_review", "request_identifier",
             "source_http_request")
def clean(row, json_cols=("source_http_request",), keep_null=()):
    o = {}
    for k, v in row.items():
        if k in ("cid", "property_cid", "data_group_cid", "atlas_scope"): continue
        if v is None:
            if k in keep_null: o[k] = None
            continue
        if k in json_cols and isinstance(v, str): v = json.loads(v)
        if isinstance(v, float) and v.is_integer(): v = int(v)
        o[k] = v
    return o
import zipfile
class Zip:
    """One ZIP per property (group-dir child), written atomically."""
    def __init__(s, path): s.path = path; s.files = {}
    def add(s, name, obj): s.files[name] = json.dumps(obj, separators=(",", ":"), ensure_ascii=False)
    def close(s):
        tmp = s.path + ".tmp"
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
            for n in sorted(s.files): z.writestr(zipfile.ZipInfo(n, (2026, 11, 27, 0, 0, 0)), s.files[n], zipfile.ZIP_DEFLATED)
        os.replace(tmp, s.path)
def new_records(jurisdictions):
    by_acct = collections.defaultdict(list); ids = set()
    for j in jurisdictions:
        p = os.path.join(OUT, j, "matched.jsonl")
        if not os.path.exists(p): continue
        for line in open(p):
            r = json.loads(line)
            rid = f"{j}:{r['permit_number'] or r['source_record_id']}"
            if rid in ids: rid = f"{j}:{r['permit_number']}:{r['source_record_id']}"
            ids.add(rid)
            rec = {"request_identifier": rid, "source_http_request": r["source_http_request"], "improvement_type": r["improvement_type"],
                   "improvement_status": r["improvement_status"], "completion_date": r["completion_date"], "contractor_type": None}
            for k in ("application_received_date", "permit_issue_date", "final_inspection_date", "permit_close_date", "improvement_action", "permit_number"):
                if r.get(k): rec[k] = r[k]
            rec["permit_required"] = True
            by_acct[r["request_identifier_parcel"]].append(rec)
    return by_acct
def main():
    out = sys.argv[1]; a = sys.argv[2:]
    juris = a[a.index("--jurisdictions") + 1].split(",") if "--jurisdictions" in a else [os.path.basename(d) for d in glob.glob(os.path.join(OUT, "*")) if os.path.isdir(d)]
    only = set(a[a.index("--accts") + 1].split(",")) if "--accts" in a else None
    new = {} if "--existing-only" in a else new_records(juris)
    c = duckdb.connect()
    c.sql(f"create view parcel as select * from '{ATL}/parcel.parquet'")
    existing_pc = {r[0] for r in c.sql(f"select distinct property_cid from '{ATL}/pi_existing.parquet'").fetchall()}
    acct_pc = dict(c.sql("select request_identifier, property_cid from parcel").fetchall())
    pc_acct = {v: k for k, v in acct_pc.items()}
    targets = set() if "--only-new" in a else {pc_acct[p] for p in existing_pc if p in pc_acct}
    targets |= set(new)
    if only: targets &= only
    targets = sorted(targets); print("properties", len(targets), "new-record properties", len(set(new) & set(targets)), flush=True)
    c.sql("create temp table t(acct varchar)"); c.executemany("insert into t values (?)", [[x] for x in targets])
    c.sql("create temp table tp as select t.acct, p.property_cid from t join parcel p on p.request_identifier=t.acct")
    def rows(sql):
        cur = c.execute(sql); cols = [d[0] for d in cur.description]
        for r in cur.fetchall(): yield dict(zip(cols, r))
    seed_addr = {r["request_identifier"]: r for r in rows(f"select a.* from '{ATL}/address.parquet' a join '{ATL}/ahp.parquet' h on h.from_cid=a.cid join tp on tp.acct=a.request_identifier")}
    parcels = {r["request_identifier"]: r for r in rows(f"select p.* from parcel p join tp on tp.acct=p.request_identifier")}
    props = {r["request_identifier"]: r for r in rows(f"select p.* from '{ATL}/property.parquet' p join tp on tp.acct=p.request_identifier")}
    old = collections.defaultdict(list)
    for r in rows(f"select e.*, r.relationship_cid from '{ATL}/pi_existing.parquet' e join '{ATL}/pi_rel_existing.parquet' r on r.to_cid=e.cid and r.property_cid=e.property_cid join tp on tp.property_cid=e.property_cid order by r.relationship_cid"):
        old[r["property_cid"]].append(r)
    os.makedirs(out, exist_ok=True); n_old = n_new = 0
    for acct in targets:
        z = Zip(os.path.join(out, acct + ".zip")); dump = lambda p, o: z.add(p, o); d = ""
        dump(os.path.join(d, f"{SEED}.json"), {"label": "Seed", "relationships": {"address_has_parcel": {"/": "./address_has_parcel.json"}}})
        dump(os.path.join(d, "address_has_parcel.json"), {"from": {"/": "./address.json"}, "to": {"/": "./parcel.json"}})
        dump(os.path.join(d, "address.json"), clean(seed_addr[acct])); dump(os.path.join(d, "parcel.json"), clean(parcels[acct]))
        dump(os.path.join(d, "property.json"), clean(props[acct]))
        recs = [clean(r, keep_null=PI_REQUIRED) for r in old.get(acct_pc[acct], [])]
        for r in recs: r.pop("relationship_cid", None)
        n_old += len(recs); recs += new.get(acct, []); n_new += len(new.get(acct, []))
        links = []
        for i, r in enumerate(recs, 1):
            dump(os.path.join(d, f"property_improvement_{i}.json"), r)
            dump(os.path.join(d, f"property_has_property_improvement_{i}.json"), {"from": {"/": "./property.json"}, "to": {"/": f"./property_improvement_{i}.json"}})
            links.append({"/": f"./property_has_property_improvement_{i}.json"})
        dump(os.path.join(d, f"{PI}.json"), {"label": "Property Improvement", "relationships": {"property_has_property_improvement": links}})
        z.close()
    print("written", len(targets), "existing records", n_old, "new records", n_new)
if __name__ == "__main__": main()
