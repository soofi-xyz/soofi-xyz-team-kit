#!/usr/bin/env python3
"""Offline tests for the operate-sms-campaigns send checks (no AWS, no network).

Covers the template gate and dry-run summary in sms_preflight.py and the
verdict rules in sms_send_verdict.py, including the 23 Dec 2026 Pull-forward
case: a body without {{short_url}} must stop before scheduling, and a run with
0 rendered texts must never be called done.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / "skills" / "operate-sms-campaigns" / "reference" / "scripts"
sys.path.insert(0, str(SCRIPTS))

import sms_preflight as pf  # noqa: E402
import sms_send_verdict as sv  # noqa: E402

SCHEMA = {"required_variables": [{"name": "short_url", "reason": "graph ingest"}]}
GOOD = {
    "template_id": "t-1",
    "active": True,
    "variables": ["short_url", "state", "first_name"],
    "bodies": {
        "english": "Hi {{first_name}}: {{short_url}}{% if state == 'CA' %} Lic.{% endif %} Reply BYE.",
        "spanish": "Hola {{first_name}}: {{short_url}}{% if state == 'CA' %} Lic.{% endif %} Responda BYE.",
    },
}
PULL_FORWARD_1223 = {
    "template_id": "a3f8d2c1",
    "active": True,
    "variables": ["first_name", "offer_amount"],
    "bodies": {
        "english": "{{first_name}}, pay {{offer_amount}} by 12/31. Reply BYE.",
        "spanish": "{{first_name}}, pague {{offer_amount}} antes del 31/12. Responda BYE.",
    },
}


def chunk(state, items, submitted=None, skipped=0):
    return {"state": state, "itemCount": items, "submittedCount": items if submitted is None else submitted,
            "skippedCount": skipped}


class TemplateGate(unittest.TestCase):
    def test_required_variables_reads_schema_objects(self):
        self.assertEqual(pf.required_variables(SCHEMA), ["short_url"])
        self.assertEqual(pf.required_variables(["short_url"]), ["short_url"])

    def test_good_template_passes(self):
        self.assertEqual(pf.template_gate(GOOD, ["short_url"]), [])

    def test_pull_forward_1223_stops_in_both_languages(self):
        reasons = pf.template_gate(PULL_FORWARD_1223, ["short_url"])
        self.assertIn("english body does not print required variable(s): short_url", reasons)
        self.assertIn("spanish body does not print required variable(s): short_url", reasons)

    def test_inactive_template_stops(self):
        self.assertIn("template is not active on main", pf.template_gate({**GOOD, "active": False}, ["short_url"]))

    def test_undeclared_variable_stops(self):
        body = GOOD["bodies"]["english"] + " {{ balance | round(2) }}"
        reasons = pf.template_gate({**GOOD, "bodies": {"english": body}}, ["short_url"])
        self.assertEqual(reasons, ["english body uses variable(s) not listed in variables: balance"])

    def test_loop_variables_are_not_template_variables(self):
        body = "{% for o in offers %}{{ o }}{% endfor %} {{short_url}}"
        t = {**GOOD, "variables": ["offers", "short_url"], "bodies": {"english": body}}
        self.assertEqual(pf.template_gate(t, ["short_url"]), [])

    def test_older_single_body_format(self):
        t = {"active": True, "variables": ["short_url"], "body": "Visit {{short_url}}"}
        self.assertEqual(pf.template_gate(t, ["short_url"]), [])


class DryRunSummary(unittest.TestCase):
    def test_all_generated_passes(self):
        summary, reasons = pf.summarize_dry_run({"status": "completed", "generated": 50, "failed": 0, "missing_data": 0}, 50)
        self.assertEqual(reasons, [])
        self.assertEqual(summary["generated"], 50)

    def test_missing_data_stops_with_field_names(self):
        result = {"status": "completed_with_gaps", "generated": 48, "failed": 0, "missing_data": 2,
                  "results": [{"status": "missing_data", "missing_fields": ["offer_expiration"]},
                              {"status": "missing_data", "missing_fields": ["offer_expiration", "account_balance"]}]}
        summary, reasons = pf.summarize_dry_run(result, 50)
        self.assertEqual(summary["missing_fields"], ["account_balance", "offer_expiration"])
        self.assertEqual(reasons, ["2 of 50 sample debts lack render data (account_balance, offer_expiration)"])

    def test_failed_stops(self):
        _, reasons = pf.summarize_dry_run({"status": "completed_with_errors", "generated": 49, "failed": 1, "missing_data": 0}, 50)
        self.assertEqual(reasons, ["1 of 50 sample texts failed to render"])

    def test_short_sample_stops(self):
        _, reasons = pf.summarize_dry_run({"status": "completed", "generated": 40, "failed": 0, "missing_data": 0}, 50)
        self.assertEqual(reasons, ["only 40 of 50 sample texts rendered"])

    def test_seeded_sample_is_stable_and_deduplicated(self):
        ids = [str(i) for i in range(200)] + ["5", "5"]
        a = pf.seeded_sample(ids, 20, "camp-1")
        self.assertEqual(a, pf.seeded_sample(list(reversed(ids)), 20, "camp-1"))
        self.assertEqual(len(set(a)), 20)
        self.assertNotEqual(a, pf.seeded_sample(ids, 20, "camp-2"))


class Verdict(unittest.TestCase):
    def run_verdict(self, **kw):
        base = {"status": "RUNNING", "lifecycle_started": True, "expected": 100, "rendered": 97,
                "chunks": [chunk("COMPLETED", 60), chunk("COMPLETED", 37)]}
        base.update(kw)
        return sv.verdict(**base)

    def test_done_within_tolerance(self):
        result, _, counts = self.run_verdict()
        self.assertEqual(result, "DONE")
        self.assertEqual(counts["sent"], 97)

    def test_pull_forward_1223_zero_rendered_is_failed(self):
        result, reason, _ = self.run_verdict(status="SUCCEEDED", lifecycle_started=False, expected=110,
                                             rendered=0, chunks=[])
        self.assertEqual(result, "FAILED")
        self.assertIn("0 texts rendered", reason)

    def test_later_hours_pending(self):
        result, _, _ = self.run_verdict(chunks=[chunk("COMPLETED", 60), chunk("PENDING", 37, submitted=0)])
        self.assertEqual(result, "PENDING")

    def test_expired_chunk_with_unsent_texts_fails(self):
        result, reason, _ = self.run_verdict(chunks=[chunk("COMPLETED", 60), chunk("EXPIRED", 37, submitted=10)])
        self.assertEqual(result, "FAILED")
        self.assertIn("27 texts not handed to Quiq", reason)

    def test_nothing_handed_to_quiq_fails(self):
        result, reason, _ = self.run_verdict(chunks=[chunk("COMPLETED", 60, submitted=0, skipped=60)])
        self.assertEqual(result, "FAILED")
        self.assertEqual(reason, "every chunk finished but no text was handed to Quiq")

    def test_below_tolerance_fails(self):
        result, reason, counts = self.run_verdict(expected=100, rendered=80,
                                                  chunks=[chunk("COMPLETED", 80, submitted=85 - 5)])
        self.assertEqual(result, "FAILED")
        self.assertEqual(counts["sent_floor"], 90)
        self.assertIn("below 90", reason)

    def test_run_failed_before_lifecycle(self):
        result, _, _ = self.run_verdict(status="FAILED", lifecycle_started=False, chunks=[])
        self.assertEqual(result, "FAILED")

    def test_rendered_but_lifecycle_not_started_is_pending(self):
        result, _, _ = self.run_verdict(lifecycle_started=False, chunks=[])
        self.assertEqual(result, "PENDING")

    def test_missing_chunk_rows_keep_it_pending(self):
        result, _, _ = self.run_verdict(chunks=[chunk("COMPLETED", 60), {"state": "MISSING", "itemCount": 0,
                                                                         "submittedCount": 0, "skippedCount": 0}])
        self.assertEqual(result, "PENDING")

    def test_expired_rows_are_unknown_not_pending(self):
        missing = {"state": "MISSING", "itemCount": 0, "submittedCount": 0, "skippedCount": 0}
        result, reason, _ = self.run_verdict(status="SUCCEEDED", chunks=[missing, missing])
        self.assertEqual(result, "UNKNOWN")
        self.assertIn("kept 7 days", reason)

    def test_rendered_count_prefers_generated(self):
        self.assertEqual(sv.rendered_count({"generatedItemCount": 5, "renderedItemCount": 7}), 5)
        self.assertEqual(sv.rendered_count({"renderedItemCount": 7}), 7)
        self.assertEqual(sv.rendered_count({}), 0)


if __name__ == "__main__":
    unittest.main(verbosity=1)
