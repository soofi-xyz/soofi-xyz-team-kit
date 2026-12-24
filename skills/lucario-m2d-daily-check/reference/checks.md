# Daily Check: What To Read And How To Judge It

Every command is read-only. Prefix each with `AWS_PROFILE=<selected-profile>` and pass `--region <resolved-region>`. Replace `<...>` values with names discovered from stack outputs, SSM parameters, or CloudFormation resources. Never paste resolved ARNs, account IDs, or queue URLs into Asana or the report; use logical names (portfolio code, state machine name, queue name).

Use these window values for the check day `D` (UTC):

- `START=D T00:00:00Z`, `END=D+1 T00:00:00Z`
- epoch milliseconds for CloudWatch Logs: `date -u -d "$START" +%s000`

Run every AWS CLI command that compares dates with `TZ=UTC` (for example `export TZ=UTC` once per shell). The CLI prints timestamps such as `startDate` in the local time zone (for example `2026-12-22T23:30:00+03:00`), and a JMESPath filter like `startDate>='$START'` compares strings, so without `TZ=UTC` it silently includes 21:00–24:00Z of the previous day. When unsure, compare epoch seconds instead.

## Contents

- [0. Preflight](#0-preflight)
- [1. Seller Media Transfer report](#1-seller-media-transfer-report)
- [2. Media pickups](#2-media-pickups)
- [3. Pipeline failures](#3-pipeline-failures)
- [4. Queues](#4-queues)
- [5. Health](#5-health)
- [6. Asana Media project](#6-asana-media-project)

## 0. Preflight

```bash
AWS_PROFILE=<selected-profile> aws sts get-caller-identity
```

- Success: compare the account with the environment map resolved from profile/configuration. A mismatch is a stop.
- `ExpiredToken` / `ExpiredTokenException` / `InvalidClientTokenId`: stop. Tell the user to refresh. If `aws configure get aws_session_token --profile <selected-profile>` shows a static session token in the credentials file, `aws sso login` will not help; they need fresh keys.
- `AccessDenied` on a later read: record "Could not check: no permission for <API>" for that area and continue with the others.

Stack discovery (read-only):

```bash
aws cloudformation list-stacks --stack-status-filter CREATE_COMPLETE UPDATE_COMPLETE \
  --query 'StackSummaries[].StackName'                       # pick names with m2d/media/document/preprocess
aws cloudformation describe-stacks --stack-name <m2d-stack> --query 'Stacks[0].{o:Outputs,t:Tags}'
aws cloudformation list-stack-resources --stack-name <m2d-stack> \
  --query 'StackResourceSummaries[].{t:ResourceType,id:PhysicalResourceId}'
aws ssm get-parameters-by-path --path <m2d-ssm-prefix> --recursive --query 'Parameters[].Name'
aws stepfunctions list-state-machines --query 'stateMachines[].name'   # preprocessing, document-processing (express and -large), SellerMediaTransferRefresh
aws sqs list-queues --queue-name-prefix <m2d-prefix>                    # processing queues and their -dlq
aws opensearch list-domain-names
aws neptune describe-db-clusters --query 'DBClusters[].{id:DBClusterIdentifier,members:DBClusterMembers}'
```

Collect: the preprocessing state machine, both document-processing state machines, the run-tracker table, per-portfolio processing queues and DLQs, the m2d Lambda functions (including neptune-writer), the OpenSearch vector domain, the Neptune clusters, and the Seller Media Transfer report stack with its refresh state machine and report bucket.

Cost guard: CloudWatch Logs Insights bills by data scanned. A day-wide query on the document-processing log group scans roughly 200+ GB (about $1 each). Use, in order: Step Functions history and DynamoDB reads, CloudWatch metrics, `aws logs filter-log-events` with a narrow `--filter-pattern` and a window of minutes to an hour, and Logs Insights on a short window only when the others cannot answer.

## 1. Seller Media Transfer report

Read the SellerMediaTransferRefresh state machine and its schedule.

```bash
aws scheduler list-schedules --query 'Schedules[].{n:Name,s:State}'      # find the refresh schedule; confirm ENABLED, rate hourly at :15
TZ=UTC aws stepfunctions list-executions --state-machine-arn <refresh-sm> --max-results 100 \
  --query "executions[?startDate>='$START' && startDate<'$END'].{n:name,s:status,start:startDate,stop:stopDate}"
```

Judge:

- Expect 24 executions for a full day (one per hour at :15). Report the count by status and list missing hours.
- For each `FAILED`, `TIMED_OUT`, or `ABORTED` execution, read `aws stepfunctions get-execution-history --execution-arn <arn> --reverse-order --max-results 20` and name the failing state and error.
- Known failure: StageExport Lambda `Sandbox.Timedout` near the 900 s limit, which pages on-call. Also read the StageExport Lambda's `Duration` metric (Maximum, 1 h period) for the day; report the max and say "close to timeout" above about 800 s even when no run failed.

Latest report: read the report output the last successful execution wrote (from its execution output or the report bucket named in the report stack outputs). Report `generatedAt` and `dataThrough`. Stale means `generatedAt` older than about two hours at check time (for today) or `dataThrough` not reaching the end of the check day (for a past day, read the first report generated after `END`).

From that report, for the check day:

- transfers succeeded / failed
- ledger failures (list file names and reasons)
- anomalies the report flags
- Failed Classification → "Needs attention" count and any new classification exceptions vs the previous day. The report shows only the latest run of each file; pick SYF as "synchrony" under Seller / product.

Reading the report JSON:

- The object is gzip-encoded but its name has no `.gz`. Decompress it (`aws s3 cp s3://<report-bucket>/<key> - | gunzip`) instead of parsing it as plain JSON.
- Its top-level overview covers only the default (Elevate) scope. Count transfers across all sellers from the `transferTable` rows for the check day. The rows have no `runDate`: select the day's rows by `updatedAt` (UTC) within `START`..`END`.
- There is no "Needs attention" field. Derive the count only when the rows clearly support it; otherwise write "check the report page" and give the link.

Give the user the report link: https://data.springoaks.com/seller-media-transfer/

## 2. Media pickups

Two scheduled pickups:

- per-seller ad-hoc scan, daily at 11:00 UTC
- Capital One SFTP daily poller, daily at 12:00 UTC

For each, confirm the schedule fired that day (EventBridge rule or Scheduler schedule, then the Step Functions execution or the poller Lambda's `Invocations` metric) and read its log lines with `filter-log-events` on a window of about 30 minutes after the scheduled time.

Capital One transfers — judge from the Transfer connector, not the poller log:

```bash
aws transfer list-connectors --query 'Connectors[].ConnectorId'
aws transfer list-file-transfer-results --connector-id <connector-id> --transfer-id <transfer-id>
```

Take each `transferId` from the poller's log lines for the day. For each file result read `StatusCode` and `FailureCode`/`FailureMessage`.

- The poller's `failedTransfers` counter reports 0 even when transfers fail. Never use it as evidence of success.
- `RETRIEVE_FILE_NOT_FOUND` with "not extractable": the file was listed but is unreadable on the seller side. The seller must re-drop it; the poller does not retry. Record the file name and add a seller follow-up.
- `IN_PROGRESS` long after the run: report as unfinished.

Expected vs landed:

- From the SFTP listing in the poller log, collect sale files, especially multi-part names like `<sale>_N_of_M`. For each `M`, every part `1..M` is expected.
- Compare with objects that landed in the media source S3 prefix (`aws s3api list-objects-v2 --bucket <media-bucket> --prefix <cap-prefix>`) and with the CapitalOneMediaEventLedger DynamoDB table (query by date or file name; do not scan the whole table when a key or index serves).
- Report each expected-but-missing file by name and why (failed transfer, never listed, landed but no ledger event).

## 3. Pipeline failures

Document processing runs one workflow per document on two state machines: the express one and the `-large` standard one.

Count executions from CloudWatch, never by paging `list-executions`: without a status filter it walks the whole history of the large state machine (it hung for more than 3 minutes) before a client-side date filter applies.

```bash
for m in ExecutionsStarted ExecutionsFailed ExecutionsSucceeded; do
  aws cloudwatch get-metric-statistics --namespace AWS/States --metric-name $m \
    --dimensions Name=StateMachineArn,Value=<state-machine-arn> \
    --start-time "$START" --end-time "$END" --period 86400 --statistics Sum
done
```

Run this for each document-processing state machine (and the preprocessing one). Use `list-executions` only to get the IDs of failed `-large` runs, always with `--status-filter FAILED`:

```bash
TZ=UTC aws stepfunctions list-executions --state-machine-arn <doc-processing-large-sm> --status-filter FAILED --max-results 100 \
  --query "executions[?startDate>='$START' && startDate<'$END']"
```

Express executions are not listed by `list-executions`; use the metrics above for counts and the run-tracker table for details.

Run-tracker (`<prefix>-run-tracker` table): it has no status or date index, and a Scan is off-limits. Reach the day's rows through the runs:

```bash
# 1. The day's runs: preprocessing executions in the window
TZ=UTC aws stepfunctions list-executions --state-machine-arn <preprocessing-sm> --max-results 100 \
  --query "executions[?startDate>='$START' && startDate<'$END'].{n:name,a:executionArn,s:status}"
# 2. For cap-stagger-* and GEN (ele-*) executions the name does not hold the full run ID: read it from the input
aws stepfunctions describe-execution --execution-arn <arn> --query 'input' --output text | jq -r '.runId'
# 3. Read the run summary row, then only the FAILED rows (a partition can hold about 12,000 rows)
aws dynamodb get-item --table-name <run-tracker-table> \
  --key '{"pk":{"S":"RUN#<runId>"},"sk":{"S":"RUN"}}'
aws dynamodb query --table-name <run-tracker-table> \
  --key-condition-expression 'pk = :p' --filter-expression '#s = :f' \
  --expression-attribute-names '{"#s":"status"}' \
  --expression-attribute-values '{":p":{"S":"RUN#<runId>"},":f":{"S":"FAILED"}}'
```

The run partition key is `RUN#<runId>`; still confirm the key attribute names and format with `aws dynamodb describe-table` before the first Query. Read the `RUN` row for run status and counts, then the `FAILED` DOC rows. A FAILED DOC row has no failing-step field: the error is in `lastError`. For each failed row record portfolio, run ID, document key, and the capped `lastError`. If `list-executions` paginates (`nextToken`), follow it until the window is covered.

A failed preprocessing execution shows only a generic `PreprocessingError`. Do not stop there: read the real cause from `lastError` on that run's DOC rows.

Group by portfolio × error type, count, and assign each group a bucket with [triage-rules.md](triage-rules.md). When one run accounts for most failures, say so (a single bad file is different from a widespread outage). For an unexplained group, read one or two failed execution histories, or one short `filter-log-events` window around a failure timestamp, before guessing.

## 4. Queues

For each portfolio processing queue and its `-dlq`:

```bash
aws sqs get-queue-attributes --queue-url <queue-url> --attribute-names \
  ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible ApproximateNumberOfMessagesDelayed
```

From CloudWatch (`AWS/SQS`, per `QueueName`, the check day, 1 h period): `NumberOfMessagesSent` (Sum), `NumberOfMessagesDeleted` (Sum, the drain rate), `ApproximateAgeOfOldestMessage` (Maximum).

Judge:

- Processing queue: visible messages that are not draining (deleted ≈ 0 while visible > 0 for hours) mean the consumer is stuck or its event source mapping is disabled. Read `aws lambda list-event-source-mappings --function-name <consumer>` for `State`; do not change it.
- DLQ: compare depth with the previous check and give the change. Messages sent to a DLQ that day are new failures; tie them to step 3 groups. `ApproximateAgeOfOldestMessage` above about 12 days means messages will expire soon (retention is 14 days); flag it. Record each DLQ's depth, oldest message age, and expiry date (check time minus that age plus 14 days) for the report's DLQ depth line; take the previous count from the user's last report, or write "no previous count".
- Peek a DLQ message only when needed to explain a group, and only with `aws sqs receive-message --queue-url <dlq-url> --visibility-timeout 0 --max-number-of-messages 1`. Never delete, purge, move, or redrive: there is no automatic redrive, and a redrive reruns full AI classification and can re-upload.

## 5. Health

OpenSearch vector domain (sign requests with the selected profile, for example via `awscurl` or an existing SigV4 helper; read-only `GET` only). When a GET has a query string, sign the path with the query already URL-encoded (for example `filter_path=%2A%2A.knn.memory.circuit_breaker.limit`); signing the raw `**` and then sending an encoded path fails with a signature mismatch.

- `GET _cluster/health`: report status (green/yellow/red), unassigned shards.
- `GET _plugins/_knn/stats`: `circuit_breaker_triggered`; per node `graph_memory_usage_percentage`, which is already a percentage of the k-NN circuit-breaker limit (not of JVM heap), so compare it with 100 directly; `cache_capacity_reached`. Data nodes that hold no vector shards show 0%: ignore them and report the busiest data node's value.
- `GET _cluster/settings?include_defaults=true&filter_path=**.knn.memory.circuit_breaker.limit` for the limit (the share of heap the breaker allows), only to explain the numbers.
- CloudWatch `AWS/ES` `KNNCircuitBreakerTriggered` (Maximum, 1 h) over the day.
- Judge: a tripped breaker or memory above about 90% of the limit explains `OpenSearchIndexFailed` / `mapper_parsing_exception` on `[embedding]` failures and is "something broken" for engineering.

Neptune: there can be several clusters in the account. Check the live Persist cluster. neptune-writer reaches Persist through an API Gateway URL (`PERSIST_API_URL`), so its configuration names no cluster. Pick the cluster by load: compare `GremlinRequestsPerSec` (and `CPUUtilization`) across the clusters' writer instances for the day and take the one with live load. Name the chosen cluster in the report by its identifier and say it was chosen by load; do not print the API URL. Use its writer instance (`IsClusterWriter` true in `describe-db-clusters`).

Writer instance metrics (`AWS/Neptune`, `DBInstanceIdentifier` of that writer, the day, 1 h period): `CPUUtilization` (Max), `MainRequestQueuePendingRequests` (Max), and `GremlinErrors` (Maximum). `GremlinErrors` is a cumulative counter: report the day's errors as the last hourly Maximum minus the first, not the Sum (which adds the running total every hour). Sustained high CPU or a growing request queue explains neptune-writer slowness and throttles.

Lambda (`AWS/Lambda`, each m2d function from the stack): `Errors` (Sum), `Throttles` (Sum), `Duration` (Max). neptune-writer has reserved concurrency and throttles when Neptune writes slow down; throttles that the state machine retried to success are not failures. Report them as load, and as failures only when they line up with failed executions in step 3.

Run-tracker DynamoDB (`AWS/DynamoDB`, `TableName` = run-tracker, split by `Operation`): `ThrottledRequests` and `ReadThrottleEvents`/`WriteThrottleEvents`. A daily full-table `Scan` by another consumer throttles around 14:00 UTC; report it as "not an M2D problem". Throttles on `PutItem`/`UpdateItem`/`Query` from M2D functions are M2D findings.

## 6. Asana Media project

Read-only: search or list incomplete subtasks in the Asana project named Media whose names start with:

- "Approval required for run" — read Portfolio, Media, Expected documents
- "Review run" — read Portfolio, Client ID, links to classified output and per-document CSV
- "Engineering investigation for run" — read Expected / Processed / Failed counts and the error list

Summarize each task with [triage-rules.md](triage-rules.md). Do not set approval status, complete, comment on, or reassign any task.
