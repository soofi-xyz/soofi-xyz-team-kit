#!/usr/bin/env python3
"""Decide whether an SMS send really went out. Read-only (Step Functions, S3, DynamoDB).

For each `SmsOrchestrationWorkflowStateMachine` execution it reads:
  expected  - the final debt count you certified (pass --expected), else the
              debts Campaign Assignment received;
  rendered  - render_result generated items (texts with a rendered body);
  sent      - texts handed to Quiq: the sum of `submittedCount` over the
              lifecycle's dispatch chunks in the SMS dispatch backlog table.

Verdict:
  FAILED  - the run failed or stopped before the lifecycle; 0 rendered; or every
            chunk is finished and sent is 0 or below (1 - tolerance) x expected;
            or a chunk EXPIRED / TIMED_OUT with texts not handed to Quiq.
  PENDING - texts are scheduled for later hours; the send is not done yet.
  DONE    - every chunk finished, rendered > 0, sent > 0 and
            sent >= (1 - tolerance) x expected.
  UNKNOWN - the dispatch chunk rows have expired (the table keeps them 7 days),
            so the sent count can no longer be read.

Usage:
  sms_send_verdict.py --execution-arn <arn> [--expected 2063] [--tolerance 0.10] \
      [--profile soc-prod] [--region us-east-2]

Prints JSON per execution plus an `asana` line with expected, rendered and sent.
Exit code 0 = DONE, 1 = FAILED, 2 = PENDING, 3 = UNKNOWN.
"""
import argparse
import json
import sys

DEFAULT_TOLERANCE = 0.10
FINISHED = {"COMPLETED", "EXPIRED", "TIMED_OUT"}
LOST = {"EXPIRED", "TIMED_OUT"}
BAD_RUN = {"FAILED", "TIMED_OUT", "ABORTED"}


def verdict(*, status, lifecycle_started, expected, rendered, chunks, tolerance=DEFAULT_TOLERANCE):
    """Pure decision. `chunks` is a list of dicts with state, itemCount, submittedCount, skippedCount."""
    sent = sum(c.get("submittedCount", 0) for c in chunks)
    skipped = sum(c.get("skippedCount", 0) for c in chunks)
    states = {}
    for c in chunks:
        states[c.get("state", "MISSING")] = states.get(c.get("state", "MISSING"), 0) + 1
    floor = int((1 - tolerance) * expected) if expected else 0
    counts = {"expected": expected, "rendered": rendered, "sent": sent, "skipped": skipped,
              "chunks": len(chunks), "chunk_states": states, "tolerance": tolerance, "sent_floor": floor}

    if status in BAD_RUN and not lifecycle_started:
        return "FAILED", f"execution {status} before the send lifecycle started", counts
    if rendered == 0:
        return "FAILED", "0 texts rendered; read render_error in the render failure manifest", counts
    if not lifecycle_started:
        return "PENDING", "rendering finished but the send lifecycle has not started", counts
    if not chunks:
        return "PENDING", "the lifecycle has no dispatch chunks registered yet", counts
    if all(c.get("state") == "MISSING" for c in chunks):
        return "UNKNOWN", "dispatch chunk rows are kept 7 days and this run's rows are gone", counts
    lost = [c for c in chunks if c.get("state") in LOST and c.get("submittedCount", 0) < c.get("itemCount", 0)]
    if lost:
        unsent = sum(c.get("itemCount", 0) - c.get("submittedCount", 0) for c in lost)
        return "FAILED", f"{len(lost)} chunk(s) expired or timed out with {unsent} texts not handed to Quiq", counts
    if any(c.get("state") not in FINISHED for c in chunks):
        return "PENDING", "texts are still scheduled for later hours", counts
    if sent == 0:
        return "FAILED", "every chunk finished but no text was handed to Quiq", counts
    if sent < floor:
        return "FAILED", f"sent {sent} is below {floor} ({int((1 - tolerance) * 100)}% of expected {expected})", counts
    return "DONE", "every chunk finished and the sent count is within tolerance", counts


def history(sfn, arn, reverse=False):
    token = None
    while True:
        kw = {"executionArn": arn, "maxResults": 1000, "reverseOrder": reverse}
        if token:
            kw["nextToken"] = token
        r = sfn.get_execution_history(**kw)
        yield from r["events"]
        token = r.get("nextToken")
        if not token:
            return


def state_outputs(events):
    for e in events:
        d = e.get("stateExitedEventDetails")
        if not d:
            continue
        try:
            out = json.loads(d.get("output") or "null")
        except json.JSONDecodeError:
            continue
        if isinstance(out, dict):
            yield d["name"], out


def read_orchestration(sfn, arn):
    desc = sfn.describe_execution(executionArn=arn)
    events = list(history(sfn, arn))
    assignment = render = None
    for _, out in state_outputs(events):
        if out.get("campaign_assignment"):
            assignment = out["campaign_assignment"]
        if isinstance(out.get("render_result"), dict):
            render = out["render_result"]
    child = None
    for e in events:
        d = e.get("taskSubmittedEventDetails")
        if d and "ExecutionArn" in (d.get("output") or "") and ":SmsLifecycleWorkflow" in d["output"]:
            child = json.loads(d["output"])["ExecutionArn"]
    return desc, assignment or {}, render or {}, child


def rendered_count(render):
    for key in ("generatedItemCount", "renderedItemCount"):
        if isinstance(render.get(key), int):
            return render[key]
    return 0


def lifecycle_chunk_ids(sfn, s3, child):
    ids = []
    for _, out in state_outputs(history(sfn, child, reverse=True)):
        plan = out.get("dispatchPlan")
        if isinstance(plan, dict) and plan.get("bucketName") and plan.get("key"):
            body = json.loads(s3.get_object(Bucket=plan["bucketName"], Key=plan["key"])["Body"].read())
            ids += [c["chunkId"] for c in body.get("chunks", [])]
        ids += [i for i in out.get("dispatchChunkIds") or [] if isinstance(i, str)]
        if ids:
            return sorted(set(ids))
    return []


def backlog_table(ddb):
    for page in ddb.get_paginator("list_tables").paginate():
        for name in page["TableNames"]:
            if "SmsDispatchBacklogTable" in name:
                return name
    raise SystemExit("SMS dispatch backlog table not found")


def read_chunks(ddb, table, ids):
    rows = []
    for i in range(0, len(ids), 100):
        req = {table: {"Keys": [{"chunkId": {"S": c}} for c in ids[i:i + 100]]}}
        while req:
            r = ddb.batch_get_item(RequestItems=req)
            for it in r["Responses"].get(table, []):
                rows.append({
                    "state": it.get("state", {}).get("S", "MISSING"),
                    **{k: int(it.get(k, {}).get("N", 0)) for k in ("itemCount", "submittedCount", "skippedCount", "terminalCount")},
                })
            req = r.get("UnprocessedKeys") or None
    found = len(rows)
    rows += [{"state": "MISSING", "itemCount": 0, "submittedCount": 0, "skippedCount": 0}] * (len(ids) - found)
    return rows


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("--execution-arn", action="append", required=True)
    p.add_argument("--expected", type=int, action="append", help="final debts per execution, in the same order")
    p.add_argument("--tolerance", type=float, default=DEFAULT_TOLERANCE)
    p.add_argument("--profile", default="soc-prod")
    p.add_argument("--region", default="us-east-2")
    a = p.parse_args(argv)
    if a.expected and len(a.expected) != len(a.execution_arn):
        p.error("pass one --expected per --execution-arn")

    import boto3
    session = boto3.Session(profile_name=a.profile, region_name=a.region)
    sfn, s3, ddb = session.client("stepfunctions"), session.client("s3"), session.client("dynamodb")
    table = backlog_table(ddb)
    worst = 0
    for n, arn in enumerate(a.execution_arn):
        desc, assignment, render, child = read_orchestration(sfn, arn)
        expected = a.expected[n] if a.expected else int(assignment.get("debts_received") or 0)
        chunks = read_chunks(ddb, table, lifecycle_chunk_ids(sfn, s3, child)) if child else []
        result, reason, counts = verdict(status=desc["status"], lifecycle_started=bool(child), expected=expected,
                                         rendered=rendered_count(render), chunks=chunks, tolerance=a.tolerance)
        counts.update({"assigned": assignment.get("debts_received"), "missing": assignment.get("missing_debt_count"),
                       "render_failed": render.get("failedItemCount")})
        print(json.dumps({"execution": arn.split(":")[-1], "status": desc["status"], "verdict": result,
                          "reason": reason, **counts,
                          "asana": f"Expected {counts['expected']:,}, rendered {counts['rendered']:,}, sent to Quiq {counts['sent']:,}"
                                   f" ({counts['skipped']:,} skipped at send time) - {result}"}, indent=1))
        worst = max(worst, {"DONE": 0, "PENDING": 2, "UNKNOWN": 3, "FAILED": 4}[result])
    return {0: 0, 2: 2, 3: 3, 4: 1}[worst]


if __name__ == "__main__":
    sys.exit(main())
