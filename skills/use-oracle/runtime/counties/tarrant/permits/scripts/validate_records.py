"""Validate every new property_improvement record against the live lexicon class schema (class_pi.json, fetched by CID
bafkreid5jnt3qgp4qmb4iea6klbdpprd6evpgrpc3gofseol4s3kdljeam). Usage: validate_records.py <jurisdiction>..."""
import sys, os, json, collections, datetime
from jsonschema import Draft7Validator, FormatChecker
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, "..", "out")
sys.path.insert(0, HERE); import build_group as B
schema = json.load(open(os.path.join(HERE, "..", "atlas", "class_pi.json")))
fc = FormatChecker()
@fc.checks("date")
def _d(v):
    if v is None: return True
    datetime.date.fromisoformat(v); return True
@fc.checks("currency")
def _c(v): return True
V = Draft7Validator(schema, format_checker=fc)
tot = collections.Counter(); errs = collections.Counter()
recs = B.new_records(sys.argv[1:])
for acct, rs in recs.items():
    for r in rs:
        tot["records"] += 1
        for e in V.iter_errors(r):
            errs[f"{'/'.join(map(str, e.path))}: {e.message[:120]}"] += 1
print(json.dumps({"checked": tot["records"], "error_kinds": errs.most_common(20)}, indent=1))
