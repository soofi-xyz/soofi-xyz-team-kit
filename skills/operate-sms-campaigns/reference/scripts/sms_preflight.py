#!/usr/bin/env python3
"""Check an SMS send before it is scheduled. Sends nothing.

1. Template gate: the template is active on templates-inventory `main`, every
   variable in `schemas/sms-required-variables.json` appears in each language
   body, and every variable a body uses is listed in `variables`.
2. Audience dry run: a seeded sample of the final audience is rendered through
   Jigglypuff with `dry_run: true` (no short links minted, no artifacts, no
   text_message graph ingest). Any `failed` or `missing_data` subject stops.
3. Expected count: prints the final debt count, which is the number of texts
   the run should schedule.

The dry run skips the short-link and graph-ingest checks of a real render, so a
template without `{{short_url}}` still dry-runs as `generated`. The template
gate is what stops that case; both parts must pass.

Usage:
  sms_preflight.py --template-id <uuid> --final <final>/parts/results/ \
      --api-url <jigglypuff content-generation API> [--sample 50] [--seed <campaign-id>] \
      [--templates-dir <templates-inventory checkout at main>]
  sms_preflight.py --template-id <uuid> --templates-dir <checkout> --gate-only

Exit code 0 = PASS, 1 = STOP. Prints counts and field names only, never
customer values.
"""
import argparse
import hashlib
import json
import os
import re
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

INVENTORY = "https://github.com/Spring-Oaks-Capital-LLC/templates-inventory.git"
VAR_RE = re.compile(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*)")
TAG_RE = re.compile(r"\{%-?\s*(?:if|elif|for\s+\w+\s+in)\s+(?:not\s+)?([A-Za-z_][A-Za-z0-9_]*)")
LOOP_RE = re.compile(r"\{%-?\s*for\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\b")
TERMINAL = ("completed", "completed_with_errors", "completed_with_gaps", "failed")


def ssl_context():
    for mod in ("certifi", "botocore"):
        try:
            m = __import__(mod)
        except ImportError:
            continue
        path = m.where() if mod == "certifi" else os.path.join(os.path.dirname(m.__file__), "cacert.pem")
        if os.path.exists(path):
            return ssl.create_default_context(cafile=path)
    return ssl.create_default_context()


def bodies_of(template):
    if isinstance(template.get("bodies"), dict):
        return {k: v for k, v in template["bodies"].items() if isinstance(v, str)}
    return {"body": template["body"]} if isinstance(template.get("body"), str) else {}


def used_variables(body):
    return (set(VAR_RE.findall(body)) | set(TAG_RE.findall(body))) - set(LOOP_RE.findall(body))


def required_variables(schema):
    items = schema.get("required_variables", []) if isinstance(schema, dict) else schema
    return [i["name"] if isinstance(i, dict) else str(i) for i in items]


def template_gate(template, required):
    """Return a list of stop reasons for one template (empty list = pass)."""
    reasons = []
    if template.get("active") is not True:
        reasons.append("template is not active on main")
    bodies = bodies_of(template)
    if not bodies:
        reasons.append("template has no SMS body")
    declared = set(template.get("variables") or [])
    for lang, body in sorted(bodies.items()):
        used = used_variables(body)
        missing = [v for v in required if v not in used]
        if missing:
            reasons.append(f"{lang} body does not print required variable(s): {', '.join(missing)}")
        undeclared = sorted(used - declared)
        if undeclared:
            reasons.append(f"{lang} body uses variable(s) not listed in variables: {', '.join(undeclared)}")
    return reasons


def find_template(templates_dir, template_id):
    hits = []
    for path in sorted(Path(templates_dir, "sms").glob("*.json")):
        if path.name.endswith(".query.json"):
            continue
        try:
            data = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        ident = str(data.get("template_identifier") or data.get("template_id") or data.get("id") or "")
        if ident.split(":")[-1] == template_id:
            hits.append((path, data))
    return hits


def clone_main():
    tmp = tempfile.mkdtemp(prefix="templates-inventory-")
    subprocess.run(["git", "clone", "-q", "--depth", "1", INVENTORY, tmp], check=True)
    return tmp


def load_audience(final):
    ids = []
    paths = sorted(Path(final).glob("*.json")) if Path(final).is_dir() else [Path(final)]
    for path in paths:
        data = json.loads(path.read_text())
        rows = data.get("results", []) if isinstance(data, dict) else data
        ids += [str(r.get("debt_identifier") or r.get("debt_id")) for r in rows]
    return ids


def seeded_sample(ids, n, seed):
    return sorted(set(ids), key=lambda i: hashlib.sha256(f"{seed}|{i}".encode()).hexdigest())[:n]


def http_json(url, ctx, body=None):
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"accept": "application/json", "content-type": "application/json"},
                                 method="POST" if body is not None else "GET")
    with urllib.request.urlopen(req, timeout=60, context=ctx) as r:
        return json.loads(r.read() or b"{}")


def dry_run(api_url, template_id, ids, batch_id, timeout_s=600):
    ctx = ssl_context()
    api_url = api_url.rstrip("/")
    http_json(f"{api_url}/content-generation/batches", ctx, {
        "batch_id": batch_id, "channel": "sms", "dry_run": True, "output_formats": ["text"],
        "subject_identifiers": ids, "subject_type": "debt", "template_identifier": template_id,
    })
    deadline = time.time() + timeout_s
    while True:
        r = http_json(f"{api_url}/content-generation/batches/{batch_id}/results", ctx)
        if r.get("status") in TERMINAL:
            return r
        if time.time() > deadline:
            raise TimeoutError(f"dry-run batch {batch_id} still {r.get('status')} after {timeout_s}s")
        time.sleep(5)


def summarize_dry_run(result, sample_size):
    """Return (summary, stop reasons) from a dry-run results response."""
    rows = result.get("results") or []
    missing = sorted({f for r in rows for f in (r.get("missing_fields") or [])})
    errors = sorted({(r.get("error") or "")[:160] for r in rows if r.get("status") == "failed"} - {""})
    summary = {
        "status": result.get("status"),
        "sample": sample_size,
        "generated": result.get("generated", 0),
        "failed": result.get("failed", 0),
        "missing_data": result.get("missing_data", 0),
        "missing_fields": missing,
        "errors": errors,
        "template_source": (result.get("template_source") or {}).get("reference"),
    }
    reasons = []
    if summary["failed"]:
        reasons.append(f"{summary['failed']} of {sample_size} sample texts failed to render")
    if summary["missing_data"]:
        reasons.append(f"{summary['missing_data']} of {sample_size} sample debts lack render data"
                       + (f" ({', '.join(missing)})" if missing else ""))
    if summary["generated"] != sample_size and not reasons:
        reasons.append(f"only {summary['generated']} of {sample_size} sample texts rendered")
    return summary, reasons


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("--template-id", required=True)
    p.add_argument("--templates-dir", help="templates-inventory checkout at main (default: fresh shallow clone)")
    p.add_argument("--final", help="final parts/results/ directory or one results JSON")
    p.add_argument("--api-url", help="Jigglypuff content-generation API base URL")
    p.add_argument("--sample", type=int, default=50)
    p.add_argument("--seed", default="sms-preflight")
    p.add_argument("--gate-only", action="store_true")
    a = p.parse_args(argv)
    if not a.gate_only and not (a.final and a.api_url):
        p.error("--final and --api-url are required unless --gate-only")

    reasons, report = [], {"template_id": a.template_id}
    templates_dir = a.templates_dir or clone_main()
    required = required_variables(json.loads(Path(templates_dir, "schemas", "sms-required-variables.json").read_text()))
    hits = find_template(templates_dir, a.template_id)
    if len(hits) != 1:
        reasons.append(f"expected one SMS template with this id on main, found {len(hits)}")
    else:
        path, template = hits[0]
        report["template"] = path.name
        reasons += template_gate(template, required)
    report["required_variables"] = required

    if not a.gate_only:
        ids = load_audience(a.final)
        report["expected_texts"] = len(set(ids))
        if not ids:
            reasons.append("final audience is empty")
        elif not reasons:
            sample = seeded_sample(ids, a.sample, a.seed)
            batch_id = f"preflight-{hashlib.sha256((a.seed + a.template_id).encode()).hexdigest()[:12]}-{int(time.time())}"
            try:
                summary, dr_reasons = summarize_dry_run(dry_run(a.api_url, a.template_id, sample, batch_id), len(sample))
            except (urllib.error.URLError, TimeoutError, ValueError) as exc:
                summary, dr_reasons = {"error": str(exc)[:300]}, [f"dry run did not complete: {str(exc)[:200]}"]
            report["dry_run"] = summary
            reasons += dr_reasons

    report["result"] = "STOP" if reasons else "PASS"
    report["reasons"] = reasons
    print(json.dumps(report, indent=1))
    return 1 if reasons else 0


if __name__ == "__main__":
    sys.exit(main())
