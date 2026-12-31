"""Match normalized permits to TAD parcels (request_identifier = TAD account).
Order: (1) printed parcel id equal to a TAD account; (2) unique (house number, street core) among the jurisdiction's
TAD situs parcels; (3) unique (number, core, unit). Ambiguous or unresolved permits stay unmatched (never forced).
Usage: match.py <jurisdiction> "<TAD CITY>"[,"<ALT>"]  -> ../out/<j>/matched.jsonl, unmatched.jsonl, match_report.json"""
import sys, os, re, json, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from energov_streets import core, SUFFIX, DIRS
import duckdb
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, "..", "out"); ATL = os.path.join(HERE, "..", "atlas")
UNIT_TOK = {"APT", "UNIT", "STE", "SUITE", "#", "BLDG", "LOT", "SP", "SPC", "TRLR", "RM", "FL"}
CITY_TOK = {"TX", "TEXAS", "GPR", "USA"}
def parse(street, cities=()):
    s = re.sub(r"[.,]", " ", (street or "").upper()); s = re.sub(r"UNIT:\s*", " UNIT ", s); s = re.sub(r"\s+", " ", s).strip()
    if "," in (street or ""): s = re.sub(r"[.]", " ", street.upper().split(",")[0]); s = re.sub(r"UNIT:\s*", " UNIT ", s); s = re.sub(r"\s+", " ", s).strip()
    for c in sorted(cities, key=len, reverse=True):
        s = re.sub(r"\s" + re.escape(c) + r"(\s+(TX|TEXAS)\b.*)?$", "", s)
    t = s.split()
    while t and (re.fullmatch(r"\d{5}(-\d{4})?", t[-1]) or t[-1] in CITY_TOK): t.pop()
    m = re.match(r"^(\d+)(?:-?[A-Z])?$", t[0]) if t else None
    if not m: return None
    num = m.group(1); rest = t[1:]; unit = None
    for i, tok in enumerate(rest):
        if tok in UNIT_TOK or tok.startswith("#"):
            u = " ".join(rest[i + 1:]) if tok in UNIT_TOK else tok.lstrip("#") + " ".join(rest[i + 1:])
            unit = u.replace(" ", "") or None; rest = rest[:i]; break
    c = core(" ".join(rest))
    if not c: return None
    sfx = next((x for x in reversed(rest) if x in SUFFIX), None)
    d = next((x for x in rest if x in DIRS), None)
    return (num, c, unit, sfx, d)
def main():
    j = sys.argv[1]; cities = [c.strip() for c in sys.argv[2].split(",")]
    con = duckdb.connect()
    situs = con.sql(f"select acct, trim(split_part(addr, ',', 1)) street, trim(split_part(addr, ',', 2)) city from '{ATL}/situs.parquet'").fetchall()
    accts = {a for a, _, _ in situs}
    by_key = collections.defaultdict(set); attrs = {}; city_parcels = set()
    for a, st, city in situs:
        if (city or "").upper() not in cities: continue
        city_parcels.add(a); k = parse(st)
        if not k: continue
        by_key[k[:2]].add(a); attrs[a] = k
    alias = set(cities) | {"GRAND PRAIRIE", "GPR"}
    stats = collections.Counter(); matched_accts = set()
    with open(os.path.join(OUT, j, "matched.jsonl"), "w") as mo, open(os.path.join(OUT, j, "unmatched.jsonl"), "w") as uo:
        for line in open(os.path.join(OUT, j, "permits.jsonl")):
            r = json.loads(line); acct = None; how = None
            pr = (r.get("parcel_raw") or "").strip()
            if re.fullmatch(r"\d{8}", pr) and pr in accts: acct, how = pr, "printed_parcel_id"
            else:
                k = parse(r.get("address_line") or "", ()) if r.get("address_line") else None
                if not k: k = parse(r.get("address_raw") or "", alias)
                if k and r.get("unit") and not k[2]: k = (k[0], k[1], re.sub(r"\s", "", r["unit"].upper()), k[3], k[4])
                if not k: how = "no_parseable_address"
                else:
                    cand = by_key.get(k[:2], set())
                    if len(cand) == 1: acct, how = next(iter(cand)), "address_unique"
                    elif len(cand) > 1:
                        cu = cand
                        for idx, label in ((3, "suffix"), (4, "directional"), (2, "unit")):
                            if k[idx]:
                                f = {a for a in cu if attrs[a][idx] == k[idx]}
                                if f: cu = f
                            if len(cu) == 1: break
                        if len(cu) == 1: acct, how = next(iter(cu)), "address_disambiguated"
                        else: how = "ambiguous_multi_parcel"
                    else: how = "address_not_in_jurisdiction_parcels"
            stats[how] += 1; r["match_method"] = how
            if acct:
                r["request_identifier_parcel"] = acct; matched_accts.add(acct); mo.write(json.dumps(r) + "\n")
            else: uo.write(json.dumps(r) + "\n")
    rep = {"jurisdiction": j, "tad_cities": cities, "tad_parcels_in_city": len(city_parcels), "permits": sum(stats.values()),
           "matched_permits": sum(v for k, v in stats.items() if k in ("printed_parcel_id", "address_unique", "address_disambiguated")),
           "parcels_with_permit": len(matched_accts), "parcels_with_permit_in_city": len(matched_accts & city_parcels),
           "parcel_coverage_pct": round(100 * len(matched_accts & city_parcels) / max(1, len(city_parcels)), 2), "methods": dict(stats)}
    rep["permit_match_pct"] = round(100 * rep["matched_permits"] / max(1, rep["permits"]), 2)
    json.dump(rep, open(os.path.join(OUT, j, "match_report.json"), "w"), indent=1); print(json.dumps(rep))
if __name__ == "__main__": main()
