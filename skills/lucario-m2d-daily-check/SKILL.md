---
name: lucario-m2d-daily-check
description: "Running the read-only daily M2D report and health check for one UTC day — Seller Media Transfer report refresh, media pickups and SFTP transfer results, document-processing failures sorted into the handbook buckets, portfolio queues and DLQs, OpenSearch/Neptune/Lambda/DynamoDB health, and waiting Asana Media tasks — then reporting in plain language with open follow-ups. Use when asked to \"check m2d report for 12.21.2026\", \"daily m2d check\", \"m2d report check for today\", or for the M2D daily health check."
---

# Lucario: M2D Daily Report And Health Check

## Purpose

Answer one question for one day: did M2D and the Seller Media Transfer report work, and what is still waiting on a person? Read AWS and Asana, judge each area against the rules below, and report in plain language a non-engineer can act on.

Nothing pages anyone when M2D breaks. Treat this check as the only alarm and do not skip an area because it was fine yesterday.

## Read-Only Contract

This check never changes anything. Do not:

- redrive, replay, purge, move, or delete DLQ or queue messages
- start, rerun, restart, redrive, or stop any Step Functions execution, Lambda, schedule, or Transfer connector job
- set, approve, reject, or complete Asana approval, review, or engineering tasks, and do not send `RERUN_FAILED`
- pause, disable, or edit queues, event source mappings, schedules, alarms, reserved concurrency, or any setting or configuration
- write to Asana in any way: no comments, status changes, or completing the daily "m2d report check" subtask. The user closes it themselves
- run Lucario's mutating actions (`start_media_processing`, `test_media_processing`, `replay_failed_documents`, `manual_run_approval`, `update_portfolio_staging_config`)

Read SQS messages only with `VisibilityTimeout=0` so peeking never hides a message from its consumer. When a finding needs a fix, name the fix and the owner in the report; do not perform it.

## Inputs

- **Check day.** Accept `12.21.2026` (MM.DD.YYYY, the Asana card style), `2026-12-21`, `today`, or `yesterday`. Treat the day as a UTC day, `00:00:00Z` to `24:00:00Z`. When the user's time zone is known from their profile or wording, also show local times next to UTC. If the day is today and still in progress, say which checks cover only the hours so far.
- **Run time.** Run the check for today only after the day's first full report: the 12:15 UTC refresh, which is the first one after the 11:00 UTC ad-hoc scan and the 12:00 UTC Capital One poller, and normally finishes by about 12:40 UTC. When the user asks for today before 12:20 UTC and 12:20 UTC is 30 minutes away or less, tell them the start time in UTC, wait until 12:20 UTC, then run the AWS steps. When it is more than 30 minutes away, do not wait and run nothing: tell them the check can start after 12:20 UTC and give the request to send again then, for example `check m2d report for 12.28.2026` with today's date. If the 12:15 UTC refresh is still `RUNNING` at 12:45 UTC, stop waiting: report on the latest finished refresh and mark the 12:15 run as still running. Run a past day right away.
- **Environment.** Resolve it in this order: explicit wording in the request, Asana task fields, the user or org profile, then runtime configuration (for example an existing AWS profile or config file that names the M2D environment). Because this check is read-only, default to the environment the profile or configuration makes unambiguous (normally the production M2D environment, since the daily check exists for it). If more than one candidate remains, list them and ask once. Show the chosen AWS profile only as `AWS_PROFILE=<selected-profile>`.

## Procedure

Run the steps in order. Steps 1–6 are independent once step 0 passes; run their reads in parallel where the tooling allows. Record each finding with its evidence (execution name, run ID, queue name, metric value, task name) so the report can cite it. Exact commands, metrics, and judgments live in [reference/checks.md](reference/checks.md).

### 0. Preflight

1. Run `aws sts get-caller-identity` with `AWS_PROFILE=<selected-profile>`. Confirm the account and region match the resolved environment from profile, configuration, or stack metadata. Stop on a mismatch.
2. On `ExpiredToken`, `ExpiredTokenException`, or `InvalidClientTokenId`, stop and tell the user to refresh credentials. If the profile holds static temporary keys with an `aws_session_token`, say that `aws sso login` cannot refresh them; they need new keys from their access portal or credential process.
3. Discover the stack, read-only, from evidence in this order: names or ARNs the user gave; CloudFormation stacks in the account and region whose names, tags, or outputs mention `m2d`, `media`, `document`, or `preprocess`, and their outputs; SSM parameters those stacks publish; then the resources those outputs reference. Find: the preprocessing state machine and both document-processing state machines (express and `-large`) with `list-state-machines`; the run-tracker table; per-portfolio processing queues and their `-dlq` queues; the m2d Lambda functions (including neptune-writer); the OpenSearch vector domain; the Neptune clusters; and the Seller Media Transfer report stack and its refresh state machine. Commands are in [reference/checks.md](reference/checks.md#0-preflight). Report what you could not find instead of guessing names. For the full discovery design, the optional reference is `agents/lucario.md` (steps 3–6) in the soofi-xyz-team-kit repository; the check does not need it.
4. Run every date comparison in UTC: prefix CLI commands that filter on dates with `TZ=UTC` or compare epoch seconds. Without it the CLI prints local-offset timestamps (for example `+03:00`) and a string filter on `$START` silently pulls in the last hours of the previous day.
5. Plan cost. The document-processing log group is very large (roughly 200+ GB scanned, about $1, for a day-wide Logs Insights query). Prefer Step Functions history, DynamoDB, CloudWatch metrics, and `FilterLogEvents` with a narrow pattern and window. Run Logs Insights only on short windows around a known failure.

### 1. Seller Media Transfer report

Read the SellerMediaTransferRefresh state machine (scheduled hourly at :15 UTC by EventBridge Scheduler, every day including weekends). For today, wait for the 12:15 UTC run only as the Run time input allows. Report: executions that day by status and any gaps in the hourly cadence; the latest report `generatedAt` and `dataThrough`; transfers that day (succeeded/failed); ledger failures; anomalies; and the Failed Classification "Needs attention" count with any new classification exceptions. The report JSON has no "Needs attention" field: derive it only when the data allows, otherwise write "check the report page". Count transfers across all sellers from `transferTable` rows, selecting the day by `updatedAt` (the rows have no `runDate`); the top-level overview covers only the default (Elevate) scope. Check for the known failure: the StageExport Lambda running near its 900 s timeout and failing with `Sandbox.Timedout`, which pages on-call. Report URL for the user: https://data.springoaks.com/seller-media-transfer/

### 2. Media pickups

Check the per-seller ad-hoc scan (daily 11:00 UTC) and the Capital One SFTP daily poller (12:00 UTC). Judge transfers from `aws transfer list-file-transfer-results` for each connector transfer the poller started, never from the poller's `failedTransfers` log counter, which reports 0 even when transfers fail. Compare multi-part sale files (`_N_of_M`) against what landed in S3 and in the CapitalOneMediaEventLedger; list every expected file that is missing. `RETRIEVE_FILE_NOT_FOUND` / "not extractable" means the file was listed but is unreadable on the seller side: the seller must re-drop it, and the poller does not retry.

### 3. Pipeline failures

Count executions of both document-processing state machines (the express one and the `-large` standard one) from the `AWS/States` CloudWatch metrics (`ExecutionsStarted`, `ExecutionsFailed`, `ExecutionsSucceeded` per state machine for the day). Never count by paging `list-executions`; use it only with `--status-filter FAILED` to get the failed runs' IDs. Then read run-tracker `FAILED` DOC rows for the day. The run-tracker has no status or date index and a Scan is not allowed: list the preprocessing state machine's executions for the day, take each run ID (from the execution input's `runId` for `cap-stagger-*` and GEN `ele-*` executions, whose names do not hold the full ID), and Query each run's partition (`RUN#<runId>`, confirmed with `describe-table`) with a `status = FAILED` filter expression, since a partition can hold about 12,000 rows; the run summary row has sk `RUN`. FAILED DOC rows carry the error in `lastError` and have no failing-step field. A failed preprocessing execution shows only a generic `PreprocessingError`; take the real cause from `lastError`. Group by portfolio and error type, then sort every group into one of the three handbook buckets, the known Interprose 403 issue, or the last-step throttle on a document already in Interprose using [reference/triage-rules.md](reference/triage-rules.md) and apply the seller quirks there. Do not label a group "glitch" unless the error really is a timeout, throttle, or service-unavailable error.

### 4. Queues

For each portfolio processing queue: visible, in flight, delayed, and drain rate. For each `-dlq` queue: depth now vs the previous check (the user's last report, when available; otherwise say "no previous count"), messages sent that day, and the oldest message's age and expiry date. DLQ messages expire after 14 days, and there is no automatic redrive; flag messages approaching expiry. Never redrive: it reruns full AI classification and can re-upload.

### 5. Health

- OpenSearch vector domain: cluster health and `_plugins/_knn/stats` (`circuit_breaker_triggered`, per-node `graph_memory_usage_percentage`, which is already a % of `knn.memory.circuit_breaker.limit`, not of heap; report the busiest data node and ignore 0% nodes that hold no vector shards; `cache_capacity_reached`), plus `KNNCircuitBreakerTriggered` over the day.
- Neptune: there can be several clusters. neptune-writer reaches Persist through an API Gateway URL (`PERSIST_API_URL`), so its configuration names no cluster: pick the live Persist cluster by load (`GremlinRequestsPerSec`), check its writer instance, and name it in the report. Read CPU, `MainRequestQueuePendingRequests`, and Gremlin errors as the change in the cumulative `GremlinErrors` Maximum over the day, not its Sum.
- Lambda: errors and throttles across the m2d functions. neptune-writer has reserved concurrency and can throttle when writes slow down; throttles the state machine retried to success are not failures.
- Run-tracker DynamoDB: throttles split by operation. A daily full-table `Scan` by another consumer throttles around 14:00 UTC and is not an M2D problem.

### 6. Asana Media project (read only)

Find M2D subtasks still incomplete: "Approval required for run <ID>", "Review run <ID>", "Engineering investigation for run <ID>". For each, say what it needs using the approval, review, and engineering rules in [reference/triage-rules.md](reference/triage-rules.md).

### 7. Report

Write the result with [reference/report-template.md](reference/report-template.md): one plain-language line per area (OK / Needs attention / Could not check, with the reason), the day's open follow-ups split into "On us" and "Waiting on others", and a closing verdict: either "Nothing to do today. You can close the daily subtask." or "To do today:" with the "On us" items. Items waiting on a seller or another team never block closing. When quoting run-tracker costs, say that recorded costs overstate Titan embedding cost about 1000× (priced at $0.02 per 1K tokens instead of the real $0.00002 per 1K).

## Out Of Scope

- Fixing anything the check finds. Hand fixes to the operator or the M2D engineering owner, or to Lucario's existing actions in a separate, explicitly requested task.
- Changing the Seller Media Transfer report, the m2d-pipeline repository, or the deployed `lucario-agent` runtime. A runtime action for this check in the Asana bot (for example a `daily_health_check` action) is a proposed future action only; it does not exist today.
- Writing discovered account IDs, ARNs, queue URLs, or endpoints into Asana, skill files, or PRs.
