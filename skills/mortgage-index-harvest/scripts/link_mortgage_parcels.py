#!/usr/bin/env python3
"""Link recorded-mortgage index records to parcels from the index alone (no documents).

Implements reference/parcel-linking.md section 3 for counties whose parcel id encodes the
plat (Hillsborough FL layout: chars 10-15 block, 16-20 lot) and whose Atlas property row
carries the subdivision name in property_legal_description_text.

Usage:
  link_mortgage_parcels.py --index '<glob of elephant.mortgage-index.v1 jsonl>' [--index ...]
                           --atlas <dir with property.parquet and deed.parquet>
                           --out <dir> [--prefer-later]
Later --index globs win for the same portal record (source.uuid). Writes <out>/links.parquet
(one row per mortgage: instrument, record date, legal kind, status, method, parcel,
flag_check, flag reasons) and <out>/summary.json. Prints counts only, never names.
"""
import argparse, collections, difflib, json, os, re, site, sys

sys.path.append(site.getusersitepackages())

RULES_VERSION = "parcel-linking/2026-12-02c"

LOT_RE = re.compile(r"^(?:(?:PT|PART)\s+(?:OF\s+)?)?(?:LOTS?|L)\s*([0-9]+[A-Z]?|[A-Z])\b")
BLK_RE = re.compile(r"\b(?:BLK|BLOCK|B)\s*([0-9]+[A-Z]?|[A-Z])\b")
STR_RE = re.compile(r"\bS\s*\d+\s*T\s*\d+\s*R\s*\d+")
STOP = {"SUBD", "SUBDIVISION", "SUB", "THE", "OF", "AT", "A", "AND", "UNIT", "PHASE", "PH", "REV", "MAP",
        "ADDITION", "ADD", "ADDN", "REPLAT", "TOWNHOMES", "TOWNHOME", "ESTATES", "VILLAGE", "VILLAGES",
        "SEC", "SECT", "SECTION", "NO", "PT", "PART", "LOT", "LOTS", "BLK", "BLOCK", "PLAT", "PER",
        "REVISED", "CORRECTED", "CORRECT", "CORR", "AMENDED", "AMD", "RESUBD", "ETAL", "ON", "IN", "TO",
        "PHASES", "TRACT", "TR", "PARCEL", "PARCELS", "PAR", "UNITS", "SECTIONS"}
ROMAN = re.compile(r"^(?=[IVX]{2,}$)X{0,3}(IX|IV|V?I{0,3})$")
ORDINAL = {"FIRST": "1ST", "SECOND": "2ND", "THIRD": "3RD", "FOURTH": "4TH", "FIFTH": "5TH"}


def clean(s):
    """Upper-case, delete apostrophes (KING'S -> KINGS), turn other punctuation into spaces."""
    s = (s or "").upper().replace("'", "").replace("’", "")
    return re.sub(r"[^A-Z0-9 ]", " ", s)


def words(s, cut=False):
    """Significant subdivision words: no plat words or their abbreviations (VILL, TWNHMS),
    no ordinals or roman numerals. With cut=True (a parcel text the county cut at 30
    characters), a last word that is the start of a plat word (UNI, PHA, ADDIT) is dropped."""
    toks = clean(s).split()
    out = []
    for n, t in enumerate(toks):
        if t in STOP or t in ORDINAL or not t.isalpha() or len(t) < 2 or ROMAN.match(t): continue
        if any(abbreviates(t, w) for w in STOP if len(w) > 3): continue
        if cut and n == len(toks) - 1 and any(w.startswith(t) for w in STOP): continue
        out.append(t)
    return out


def abbreviates(short, full):
    """Clerk abbreviation of a word: VILL -> VILLAGE (a 3+ letter prefix), or HGTS -> HEIGHTS,
    PK -> PARK, TWNHMS -> TOWNHOMES (same first and last letter, letters in order).
    TR does not abbreviate TERRACE."""
    if len(short) < 2 or len(short) >= len(full) or short[0] != full[0]: return False
    if len(short) >= 3 and full.startswith(short): return True
    if short[-1] != full[-1]: return False
    it = iter(full)
    return all(ch in it for ch in short)


def all_tokens(s):
    """Every token, phase and unit numbers included (tie-break)."""
    return {ORDINAL.get(t, t) for t in clean(s).split()} - {"SUBD", "SUBDIVISION", "THE", "OF", "AT", "AND"}


def shared(a, b):
    """Tie-break score: tokens in common, counting a parcel token cut off at 30 characters
    (ADDITI) as a match for the full word (ADDITION)."""
    return sum(1 for t in a if t in b or any(len(u) >= 4 and t.startswith(u) for u in b))


def norm_field(x):
    """Lot/block value: '000012' -> '12', 'M00000' -> 'M', '00000' -> '0'."""
    if not x: return x
    if x[:1].isalpha(): return x.rstrip("0") or "0"
    return x.lstrip("0") or "0"


def parse_legal(legal):
    s = (legal or "").upper().strip()
    if not s: return {"kind": "blank_legal"}
    if re.match(r"^(UNIT|UNT|U)\s", s) or (re.search(r"#\s*\w+", s) and "CONDO" in s): return {"kind": "condo_unit"}
    if re.search(r"\bSILD\b|\bINST\s*#", s): return {"kind": "other_instrument"}
    if STR_RE.search(s) and not s.startswith("L"): return {"kind": "section_township_range"}
    m = LOT_RE.match(s)
    if not m: return {"kind": "other_legal"}
    lot, rest = m.group(1), s[m.end():]
    b = BLK_RE.search(rest)
    blk = b.group(1) if b else None
    sub = rest[b.end():] if b else rest
    sub = re.sub(r"^(PT|PART|&|AND|THRU|-|,|\d+[A-Z]?|\s)+\b", "", sub.strip()).strip()
    part = bool(re.match(r"^(PT|PART)\b", s) or re.search(r"\bPT\s+(?:OF\s+)?(?:LOTS?|L)\b", s))
    several = bool(re.search(r"&|\bAND\b|\bTHRU\b|,|\bLOTS\b", s))
    return {"kind": "lot_block" if blk else "lot_only", "lot": norm_field(lot), "block": norm_field(blk) if blk else "",
            "sub": sub, "part_lot": part, "several_lots": several}


def sub_agrees(index_sub, parcel_text):
    """Section 3 rule 2. Returns (agrees, near_spelling_only).

    An index word matches a parcel word when it is the same word, a clerk abbreviation of it
    (HGTS / HEIGHTS) or spelled within 0.8 similarity (both 4+ letters). The index name's first
    significant word, its distinctive name, must match. When both names have two or more
    significant words, two must match, so KINGS FOREST never links to KINGS LAKE and
    OAKHURST PARK never links to PARK VILLAGE.
    """
    cut = len((parcel_text or "").strip()) >= 29
    ptoks = words(parcel_text, cut)
    iw, pw = list(dict.fromkeys(words(index_sub))), set(ptoks)
    if not iw or not pw: return False, False
    last = ptoks[-1] if cut and ptoks else None
    def kind(w):
        if w in pw or any(abbreviates(w, p) for p in pw) or (last and len(last) >= 4 and w.startswith(last)): return "exact"
        if len(w) >= 4 and any(len(p) >= 4 and difflib.SequenceMatcher(None, w, p).ratio() >= 0.8 for p in pw): return "near"
        return None
    kinds = [kind(w) for w in iw]
    if kinds[0] is None: return False, False
    need = 2 if len(iw) >= 2 and len(pw) >= 2 else 1
    got = sum(1 for k in kinds if k)
    return got >= need, sum(1 for k in kinds if k == "exact") < need


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--index", action="append", required=True)
    ap.add_argument("--atlas", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--window", type=int, default=2)
    a = ap.parse_args()
    import duckdb
    os.makedirs(a.out, exist_ok=True)
    con = duckdb.connect()

    # 1. Index records, one per portal record id; later --index globs win.
    parts = [f"SELECT {i} src, coalesce(CAST(source.uuid AS VARCHAR), requestIdentifier) rid, instrumentNumber inst, "
             f"CAST(recordDate AS VARCHAR) rec_date, docTypeCode doc, coalesce(legalDescriptions[1], '') legal "
             f"FROM read_json_auto('{g}', format='newline_delimited', union_by_name=true)" for i, g in enumerate(a.index)]
    con.execute("CREATE TABLE m AS SELECT * EXCLUDE (src) FROM (" + " UNION ALL BY NAME ".join(parts) + ") "
                "QUALIFY row_number() OVER (PARTITION BY rid ORDER BY src DESC) = 1")
    ms = con.execute("SELECT inst, rec_date, doc, legal FROM m WHERE inst IS NOT NULL").fetchall()

    parsed = {}
    for inst, d, doc, legal in ms:
        parsed[inst] = (d, doc, parse_legal(legal))

    # 2. Parcel spine: block/lot from the parcel id, subdivision text from the legal field.
    con.execute(f"""
    CREATE TABLE prop AS SELECT property_cid, parcel_identifier pid, upper(coalesce(property_legal_description_text,'')) ptxt,
      substr(parcel_identifier,10,6) braw, substr(parcel_identifier,16,5) lraw
    FROM read_parquet('{a.atlas}/property.parquet') WHERE length(parcel_identifier) = 22""")
    props = con.execute("SELECT pid, ptxt, braw, lraw FROM prop").fetchall()
    pinfo = {pid: (ptxt, norm_field(b), norm_field(l)) for pid, ptxt, b, l in props}
    by_tok = collections.defaultdict(list)  # (word, lot) -> pids
    for pid, (ptxt, b, l) in pinfo.items():
        for w in set(words(ptxt)):
            if len(w) >= 3: by_tok[(w, l)].append(pid)

    def legal_candidates(p):
        """Parcels whose lot and block match and whose subdivision agrees (rule 2)."""
        seen, out = set(), []
        for w in set(words(p["sub"])):
            for pid in by_tok.get((w, p["lot"]), ()):
                if pid in seen: continue
                seen.add(pid)
                ptxt, b, l = pinfo[pid]
                if p["block"] and b != p["block"]: continue
                ok, near = sub_agrees(p["sub"], ptxt)
                if ok: out.append((pid, near))
        return out

    # 3. Rule 2, legal description.
    b_link, b_amb, b_near, b_none = {}, set(), set(), set()
    for inst, (d, doc, p) in parsed.items():
        if p["kind"] not in ("lot_block", "lot_only") or not words(p["sub"]): continue
        cs = legal_candidates(p)
        if not cs: b_none.add(inst); continue
        if len(cs) > 1:
            it = all_tokens(p["sub"])
            scored = sorted(((shared(it, all_tokens(pinfo[pid][0])), pid, near) for pid, near in cs), reverse=True)
            if scored[0][0] == scored[1][0]: b_amb.add(inst); continue
            cs = [(scored[0][1], scored[0][2])]
        b_link[inst] = cs[0][0]
        if cs[0][1]: b_near.add(inst)

    # 4. Rule 1, deed recorded within +/-window instruments; nearest first; the mortgage's own
    #    lot, block and subdivision must agree with the deed's parcel.
    con.execute("""CREATE TABLE d AS SELECT TRY_CAST(d.instrument_number AS BIGINT) di, p.pid
    FROM read_parquet('""" + a.atlas + """/deed.parquet') d JOIN prop p USING (property_cid)
    WHERE regexp_matches(d.instrument_number, '^[0-9]+$')""")
    con.execute("CREATE TABLE mi AS SELECT DISTINCT TRY_CAST(inst AS BIGINT) i FROM m WHERE inst IS NOT NULL")
    adj = con.execute(f"SELECT CAST(mi.i AS VARCHAR), abs(d.di - mi.i), d.pid FROM mi JOIN d ON d.di BETWEEN mi.i - {a.window} "
                      f"AND mi.i + {a.window} AND d.di <> mi.i").fetchall()
    near = collections.defaultdict(lambda: collections.defaultdict(set))
    for inst, dist, pid in adj: near[inst][dist].add(pid)
    a_link, deed_seen = {}, set(near)
    for inst, byd in near.items():
        if inst not in parsed: continue
        p = parsed[inst][2]
        if p["kind"] not in ("lot_block", "lot_only"): continue
        for dist in sorted(byd):
            agree = set()
            for pid in byd[dist]:
                ptxt, b, l = pinfo[pid]
                if l == p["lot"] and (not p["block"] or b == p["block"]) and sub_agrees(p["sub"], ptxt)[0]: agree.add(pid)
            if agree:
                if len(agree) == 1: a_link[inst] = agree.pop()
                break

    # 5. Combine.
    out, yr = [], collections.defaultdict(collections.Counter)
    for inst, (d, doc, p) in parsed.items():
        av, bv = a_link.get(inst), b_link.get(inst)
        if av and bv and av != bv: status, pid = "unlinked_rules_disagree", None
        elif av or bv: status, pid = "linked", av or bv
        elif p["kind"] not in ("lot_block", "lot_only"): status, pid = "unlinked_" + p["kind"], None
        elif not words(p["sub"]): status, pid = "unlinked_no_subdivision_name", None
        elif inst in b_amb: status, pid = "unlinked_several_candidates", None
        else: status, pid = "unlinked_no_parcel_found", None
        method = "both" if av and bv and av == bv else ("deed" if av and not bv else ("legal" if bv and not av else ""))
        reasons = []
        if method == "legal":
            if p.get("part_lot"): reasons.append("part_lot")
            if p.get("several_lots"): reasons.append("several_lots")
            if inst in b_near: reasons.append("near_spelling")
        out.append((inst, d, doc, p["kind"], status, method, pid, bool(reasons), ",".join(reasons)))
        c = yr[(d or "????")[:4]]; c["n"] += 1; c[status] += 1
        if method: c["by_" + method] += 1
        if reasons: c["flag_check"] += 1
        if inst in deed_seen: c["deed_nearby"] += 1
    con.execute("CREATE TABLE links (instrument VARCHAR, record_date VARCHAR, doc_type VARCHAR, legal_kind VARCHAR, status VARCHAR, "
                "method VARCHAR, parcel_identifier VARCHAR, flag_check BOOLEAN, flag_reasons VARCHAR)")
    con.executemany("INSERT INTO links VALUES (?,?,?,?,?,?,?,?,?)", out)
    con.execute(f"COPY links TO '{a.out}/links.parquet' (FORMAT parquet)")
    tot = collections.Counter()
    for c in yr.values(): tot.update(c)
    summary = {"rules": RULES_VERSION, "window": a.window, "records": len(out), "linked": tot["linked"],
               "linked_pct": round(100 * tot["linked"] / max(1, len(out)), 1),
               "both_rules_agree": f"{tot['by_both']}/{tot['by_both'] + tot['unlinked_rules_disagree']}",
               "total": dict(tot), "by_year": {y: dict(c) for y, c in sorted(yr.items())}}
    json.dump(summary, open(f"{a.out}/summary.json", "w"), indent=1)
    for y, c in sorted(yr.items()):
        print(y, f"n={c['n']} linked={c['linked']} ({100 * c['linked'] / c['n']:.1f}%) both={c['by_both']} deed={c['by_deed']} "
              f"legal={c['by_legal']} flag={c['flag_check']} disagree={c['unlinked_rules_disagree']}")
    print("TOTAL", json.dumps({k: summary[k] for k in ("records", "linked", "linked_pct", "both_rules_agree")}))


if __name__ == "__main__":
    main()
