#!/usr/bin/env python3
"""Exercise the Transform configuration API helper without network or AWS calls."""

import hashlib
import importlib.util
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "skills" / "configure-transform-product" / "scripts" / "transform_api.py"
spec = importlib.util.spec_from_file_location("transform_api", SCRIPT)
transform_api = importlib.util.module_from_spec(spec)
spec.loader.exec_module(transform_api)

SQL = "SELECT 1 AS id\n"
RULE = {
    "id": "alpha-to-canon",
    "version": "1.0.0",
    "status": "ENABLED",
    "from": "alpha",
    "to": "canon",
    "outputs": [{"dataset": "member", "queries": [{"path": "queries/member.sql"}]}],
}


class TransformApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        version_dir = Path(self.tmp.name) / "mappings" / "alpha-to-canon" / "1.0.0"
        (version_dir / "queries").mkdir(parents=True)
        (version_dir / "mapping.json").write_text(json.dumps(RULE))
        (version_dir / "queries" / "member.sql").write_text(SQL)

    def tearDown(self):
        self.tmp.cleanup()

    def add_version(self, version, sql):
        version_dir = Path(self.tmp.name) / "mappings" / "alpha-to-canon" / version
        (version_dir / "queries").mkdir(parents=True)
        (version_dir / "mapping.json").write_text(json.dumps({**RULE, "version": version}))
        (version_dir / "queries" / "member.sql").write_text(sql)

    def run_cli(self, argv, status=200, responses=None):
        calls = []
        replies = list(responses or [])

        def fake_request(method, url, api_key, body=None):
            calls.append((method, url, api_key, body))
            if replies:
                return replies.pop(0)
            return status, {"ok": 200 <= status < 300, "data": {}}

        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(transform_api, "request", fake_request), \
                mock.patch.dict("os.environ", {"PRISM_API_KEY": "test-key"}), redirect_stdout(out), redirect_stderr(err):
            code = transform_api.main(["--api-url", "https://api.example/v1", *argv])
        self.stderr = err.getvalue()
        return code, calls, json.loads(out.getvalue())

    def registered(self, rule, sql):
        files = [
            {"path": "mapping.json", "sha256": hashlib.sha256(json.dumps(rule, separators=(",", ":")).encode()).hexdigest()},
            {"path": "queries/member.sql", "sha256": hashlib.sha256(sql.encode()).hexdigest()},
        ]
        return {"ok": True, "data": {"mapping_id": rule["id"], "version": rule["version"], "files": files, "rule": rule}}

    def test_bundle_sets_query_digests_and_sends_rule_and_queries(self):
        code, calls, _ = self.run_cli(["validate", self.tmp.name])
        self.assertEqual(code, 0)
        method, url, api_key, body = calls[0]
        self.assertEqual((method, url, api_key), ("POST", "https://api.example/v1/transform/mappings/validate", "test-key"))
        self.assertEqual(body["queries"], {"queries/member.sql": SQL})
        digest = hashlib.sha256(SQL.encode()).hexdigest()
        self.assertEqual(body["rule"]["outputs"][0]["queries"][0]["sha256"], digest)

    def test_validate_reports_server_digests(self):
        expected = self.registered(RULE, SQL)
        code, _, result = self.run_cli(["validate", self.tmp.name], responses=[(200, expected)])
        self.assertEqual(code, 0)
        self.assertEqual(result["outcome"], "valid")
        self.assertEqual(result["files"], expected["data"]["files"])
        self.assertIn("alpha-to-canon@1.0.0: valid", self.stderr)
        self.assertIn(f"mapping.json sha256={expected['data']['files'][0]['sha256']} (digest of the stored compact JSON)", self.stderr)

    def test_register_reports_created_unchanged_and_conflict(self):
        self.add_version("1.1.0", SQL)
        self.add_version("1.2.0", "SELECT 2 AS id\n")
        conflict = {"ok": False, "error": {"type": "MappingVersionConflict", "message": "different content"}}
        responses = [(201, self.registered(RULE, SQL)), (200, self.registered(RULE, SQL)), (409, conflict)]
        code, calls, results = self.run_cli(["register", self.tmp.name], responses=responses)
        self.assertEqual(code, 1)
        self.assertEqual(calls[0][:2], ("PUT", "https://api.example/v1/transform/mappings/alpha-to-canon/versions/1.0.0"))
        self.assertEqual([r["outcome"] for r in results], ["created", "unchanged", "failed"])
        self.assertEqual(results[0]["files"][1]["path"], "queries/member.sql")
        self.assertEqual(results[2]["files"], [])
        self.assertIn("alpha-to-canon@1.0.0: created", self.stderr)
        self.assertIn("alpha-to-canon@1.1.0: unchanged", self.stderr)
        self.assertIn("alpha-to-canon@1.2.0: failed: HTTP 409 MappingVersionConflict: different content", self.stderr)
        self.assertIn("publish a new version", self.stderr)

    def test_register_succeeds_when_every_version_is_created_or_unchanged(self):
        self.add_version("1.1.0", SQL)
        responses = [(201, self.registered(RULE, SQL)), (200, self.registered(RULE, SQL))]
        code, _, results = self.run_cli(["register", self.tmp.name], responses=responses)
        self.assertEqual(code, 0)
        self.assertEqual([r["outcome"] for r in results], ["created", "unchanged"])

    def test_get_root_matches_reformatted_mapping_json(self):
        version_dir = Path(self.tmp.name) / "mappings" / "alpha-to-canon" / "1.0.0"
        (version_dir / "mapping.json").write_text(json.dumps(RULE, indent=4, sort_keys=True) + "\n")
        stored_rule = json.loads(json.dumps(RULE))
        stored_rule["outputs"][0]["queries"][0]["sha256"] = hashlib.sha256(SQL.encode()).hexdigest()
        code, calls, result = self.run_cli(
            ["get", "alpha-to-canon", "1.0.0", "--root", self.tmp.name],
            responses=[(200, self.registered(stored_rule, SQL))],
        )
        self.assertEqual(code, 0)
        self.assertEqual(calls[0][:2], ("GET", "https://api.example/v1/transform/mappings/alpha-to-canon/versions/1.0.0"))
        self.assertEqual([(r["path"], r["result"]) for r in result["comparison"]],
                         [("mapping.json", "content matches"), ("queries/member.sql", "content matches")])
        self.assertIn("mapping.json: content matches (compared by parsed JSON content)", self.stderr)

    def test_get_root_reports_changed_sql(self):
        stored_rule = json.loads(json.dumps(RULE))
        stored_rule["outputs"][0]["queries"][0]["sha256"] = hashlib.sha256(SQL.encode()).hexdigest()
        version_dir = Path(self.tmp.name) / "mappings" / "alpha-to-canon" / "1.0.0"
        (version_dir / "queries" / "member.sql").write_text("SELECT 1 AS id -- edited\n")
        code, _, result = self.run_cli(
            ["get", "alpha-to-canon", "1.0.0", "--root", self.tmp.name],
            responses=[(200, self.registered(stored_rule, SQL))],
        )
        self.assertEqual(code, 1)
        rows = {r["path"]: r["result"] for r in result["comparison"]}
        self.assertEqual(rows, {"mapping.json": "content differs", "queries/member.sql": "content differs"})
        self.assertIn("queries/member.sql: content differs (compared by sha256 of file bytes)", self.stderr)

    def test_get_without_root_keeps_plain_output(self):
        code, _, result = self.run_cli(["get", "alpha-to-canon", "1.0.0"])
        self.assertEqual(code, 0)
        self.assertEqual(set(result), {"target", "status", "response"})
        self.assertEqual(self.stderr, "")

    def test_run_routes(self):
        request_file = Path(self.tmp.name) / "request.json"
        request_file.write_text(json.dumps({"requestContractVersion": 2}))
        _, calls, _ = self.run_cli(["start", str(request_file), "--transaction-id", "run-1"], status=202)
        self.assertEqual(calls[0][3]["transaction_id"], "run-1")
        _, calls, _ = self.run_cli(["status", "run-1"])
        self.assertEqual(calls[0][:2], ("GET", "https://api.example/v1/transform/runs/run-1"))
        _, calls, _ = self.run_cli(["approve", "run-1", "--reject", "--reviewed-by", "reviewer"])
        self.assertEqual(calls[0][1], "https://api.example/v1/transform/runs/run-1/approval")
        self.assertEqual(calls[0][3], {"approved": False, "reviewedBy": "reviewer"})

    def test_request_sends_explicit_user_agent(self):
        sent = []

        class Response:
            status = 200

            def read(self):
                return b'{"ok": true}'

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

        def fake_urlopen(http_request, timeout):
            sent.append(http_request)
            return Response()

        with mock.patch.object(transform_api.urllib.request, "urlopen", fake_urlopen):
            status, payload = transform_api.request("GET", "https://api.example/transform/mappings/a/versions", "test-key")
        self.assertEqual((status, payload), (200, {"ok": True}))
        user_agent = sent[0].get_header("User-agent")
        self.assertEqual(user_agent, transform_api.USER_AGENT)
        self.assertNotIn("Python-urllib", user_agent)
        self.assertEqual(sent[0].get_header("X-api-key"), "test-key")

    def test_missing_api_url_exits(self):
        with mock.patch.dict("os.environ", {}, clear=True), self.assertRaises(SystemExit):
            transform_api.main(["list", "alpha-to-canon"])

    def test_elephant_module_validate_register_activate_and_compare(self):
        with tempfile.TemporaryDirectory() as elephant_root:
            handler_src = "export async function handler() {}\n"
            elephant_rule = {
                "id": "county-archive-to-elephant-county",
                "version": "1.0.0",
                "status": "ENABLED",
                "engine": "elephant",
                "from": "county-archive",
                "to": "elephant-county",
                "inputs": [{"table": "archive", "format": "zip"}],
                "output": {
                    "shape": "merkle-dag",
                    "format": "elephant-car",
                    "options": {"dataGroup": "County"},
                },
                "module": {"path": "handler.js", "sha256": "0" * 64},
            }
            vdir = Path(elephant_root) / "mappings" / elephant_rule["id"] / "1.0.0"
            vdir.mkdir(parents=True)
            (vdir / "mapping.json").write_text(json.dumps(elephant_rule))
            (vdir / "handler.js").write_text(handler_src)

            digest = hashlib.sha256(handler_src.encode()).hexdigest()
            code, calls, _ = self.run_cli(["validate", elephant_root])
            self.assertEqual(code, 0)
            self.assertEqual(calls[0][:2], ("POST", "https://api.example/v1/transform/mappings/validate"))
            self.assertEqual(calls[0][3]["module"], {"handler.js": handler_src})
            self.assertEqual(calls[0][3]["rule"]["module"]["sha256"], digest)
            self.assertNotIn("queries", calls[0][3])

            code, calls, _ = self.run_cli(["register", elephant_root, "--activate"], status=201)
            self.assertEqual(code, 0)
            self.assertEqual(
                calls[0][:2],
                ("PUT", "https://api.example/v1/transform/mappings/county-archive-to-elephant-county/versions/1.0.0"),
            )
            self.assertIs(calls[0][3]["activate"], True)
            self.assertEqual(calls[0][3]["module"], {"handler.js": handler_src})

            stored_rule = json.loads(json.dumps(elephant_rule))
            stored_rule["module"]["sha256"] = digest
            registered_payload = {
                "ok": True,
                "data": {
                    "mapping_id": elephant_rule["id"],
                    "version": "1.0.0",
                    "rule": stored_rule,
                    "files": [
                        {
                            "path": "mapping.json",
                            "sha256": hashlib.sha256(
                                json.dumps(stored_rule, separators=(",", ":")).encode()
                            ).hexdigest(),
                        },
                        {"path": "handler.js", "sha256": digest},
                    ],
                },
            }
            code, _, result = self.run_cli(
                ["get", elephant_rule["id"], "1.0.0", "--root", elephant_root],
                responses=[(200, registered_payload)],
            )
            self.assertEqual(code, 0)
            self.assertEqual(
                [(r["path"], r["result"]) for r in result["comparison"]],
                [("mapping.json", "content matches"), ("handler.js", "content matches")],
            )

    def test_transaction_subcommand(self):
        tx_file = Path(self.tmp.name) / "tx.json"
        tx_file.write_text(
            json.dumps(
                {
                    "contractVersion": 3,
                    "from": "county-archive",
                    "to": "elephant-county",
                    "inputs": {"archive": {"s3Uri": "s3://bucket/county/1.zip"}},
                }
            )
        )
        code, calls, _ = self.run_cli(["transaction", str(tx_file), "--transaction-id", "tx-1"])
        self.assertEqual(code, 0)
        self.assertEqual(calls[0][:2], ("POST", "https://api.example/v1/transform/transactions"))
        self.assertEqual(calls[0][3]["transaction_id"], "tx-1")


if __name__ == "__main__":
    unittest.main()
