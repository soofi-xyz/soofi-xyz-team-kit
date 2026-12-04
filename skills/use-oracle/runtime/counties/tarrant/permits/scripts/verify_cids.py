"""Compute linked-layout DAG-JSON CIDs for every property directory and compare against the registered Atlas tables:
seed root == county property_cid; PI records present in the registered archive keep their CIDs; PI root vs registered."""
import sys, os, json, glob, duckdb
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dagcid
ATL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "atlas")
SEED = "bafkreibhurphpjdq33ysit57jtzmdldgngepsdbsw4vm7esawth2ezgaxu"; PI = "bafkreicyzywzwhmguojpi2otgrwsyi37le3u4lnavljbxu76cnrudxaxfu"
import zipfile
def resolve(d, name, memo):
    if name in memo: return memo[name]
    obj = json.loads(d.read(name))
    def walk(v):
        if isinstance(v, dict):
            if set(v) == {"/"} and v["/"].startswith("./"): return {"/": resolve(d, v["/"][2:], memo)}
            return {k: walk(x) for k, x in v.items()}
        if isinstance(v, list): return [walk(x) for x in v]
        return v
    memo[name] = dagcid.cid(walk(obj)); return memo[name]
def main():
    g = sys.argv[1]; dirs = sorted(glob.glob(os.path.join(g, "*.zip")))
    if len(sys.argv) > 2: dirs = dirs[:int(sys.argv[2])]
    c = duckdb.connect()
    pc = dict(c.sql(f"select request_identifier, property_cid from '{ATL}/parcel.parquet'").fetchall())
    oldroot = dict(c.sql(f"select property_cid, \"{PI}\" from '{ATL}/pi_properties_existing.parquet'").fetchall())
    oldrec = {r[0] for r in c.sql(f"select cid from '{ATL}/pi_existing.parquet'").fetchall()}
    s = dict(props=0, seed_ok=0, root_same=0, root_diff=0, old_rec_found=0, recs=0)
    for d in dirs:
        acct = os.path.basename(d)[:-4]; memo = {}; zp = d; d = zipfile.ZipFile(zp)
        seed = resolve(d, f"{SEED}.json", memo); root = resolve(d, f"{PI}.json", memo)
        s["props"] += 1; s["seed_ok"] += seed == pc.get(acct)
        if seed in oldroot: s["root_same" if oldroot[seed] == root else "root_diff"] += 1
        for f in d.namelist():
            if f.startswith("property_improvement_"):
                s["recs"] += 1; s["old_rec_found"] += memo.get(f) in oldrec
    print(json.dumps(s))
if __name__ == "__main__": main()
