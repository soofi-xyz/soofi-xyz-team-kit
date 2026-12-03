# Batch repair with Enact (`Batch.FixWithAgent`)

A `Batch` state may set `FixWithAgent` to automatically hand failed items to an Enact agent, sleep at zero compute cost on `.waitForTaskToken` until Enact delivers its signed `run.ended` webhook, and reprocess **only** the failed items in a loop up to `MaxLoops` times (default `10`).

## Template shape

```json
{
  "Type": "Batch",
  "ItemsFile": { "Uri.$": "$.input.itemsUri", "Format": "JSONL" },
  "ResultsFormat": "OUTPUTS_JSONL",
  "MaxConcurrency.$": "$.input.concurrency",
  "Context": { "county.$": "$.input.county" },
  "Steps": {
    "StartAt": "Transform",
    "States": {
      "Transform": {
        "Type": "Product",
        "Invoke": "api",
        "Request": { "Method": "POST", "Path": "/transform/transactions" },
        "Parameters": {
          "transaction_id.$": "States.Format('{}-{}-a{}', $$.Execution.Input.invocationId, $.item.parcelId, $$.Execution.Input.batchAttempt)",
          "county.$": "$.context.county"
        },
        "End": true
      }
    }
  },
  "FixWithAgent": {
    "Agent": "silvally",
    "MaxLoops": 10,
    "AgentTimeoutSeconds": 28800,
    "Instructions": "Read failure-summary.json via aws --profile system-repair, fix and activate the mapping, then end with {\"fixed\": true, \"summary\": \"...\"}.",
    "Context": { "county.$": "$.input.county" },
    "OnExhausted": "FAIL"
  },
  "End": true
}
```

## Rules and gotchas

- **Template timeout:** `AgentTimeoutSeconds` defaults to `28800` (8 hours) and cannot exceed the template's `TimeoutSeconds` (default `300`, max `604800` / 7 days). Always set template `TimeoutSeconds` high enough for the initial pass plus repair loops, or lower `AgentTimeoutSeconds`.
- **Failure tolerance:** `FixWithAgent` always collects every failure (`ToleratedFailurePercentage: 100`). Omit `ToleratedFailurePercentage` or set it to `100`; any other value fails template validation.
- **No `States.*` in `FixWithAgent.Context`:** `Context` compiles through JSONata (`$.input...`, `$.steps...` paths only). Compute any `States.*` expression in a `Set` step before the batch.
- **Per-attempt idempotency:** Item steps inside `Batch` may read `$$.Execution.Input.batchAttempt` (`0` on the initial pass, `1..MaxLoops` on retry passes) to avoid replaying cached failures on retry.
- **Limits are optional:** Omit `Limits` to inherit the Enact agent manifest's limits; providing `Limits` (`max_turns`, `max_cost_usd`) can only narrow them.
- **Large batches:** Set `"ResultsFormat": "OUTPUTS_JSONL"` so failed records stream line by line in the inspector Lambda and succeeded outputs across all passes merge into one `succeededResultsUri`.
- **Fail-closed agent verdict:** System retries failed items **only** when Enact ends `SUCCEEDED`, `needs_input` is not true, `result_truncated` is not true, and the agent's **final** fenced JSON block (or full JSON reply) explicitly sets `"fixed": true`.
- **Step output and terminal errors:**
  - On success (or `OnExhausted: "PARTIAL"`), `$.steps.<Batch>.output` includes `mapRunArn`, `resultsBucket`, `resultsManifestKey`, `resultsPrefixUri`, `manifestKeys`, `loopsUsed`, `remainingFailedCount`, `remainingFailedItemsUri`, `agentRuns`, and (with `OUTPUTS_JSONL`) `succeededResultsUri`.
  - When `failedCount > 0` after `MaxLoops` with `OnExhausted: "FAIL"`, the batch stops with `REPAIR_MAX_LOOPS_EXCEEDED`; when the agent fails or does not report `fixed: true`, it stops with `AGENT_REPAIR_FAILED`. Both causes include `failureSummaryUri` and `failedItemsUri` (and honor `Batch.Catch`, including catching into a `Fail` state with `Cause` or `CausePath`).

## Environment prerequisites

Verify all four before running a `FixWithAgent` flow in an environment:

1. **System `EnactNotifySigningSecretArn`:** Set to Enact's `NotifySigningSecretArn` stack output in Deploy (`POST /enact-callbacks/{callbackId}` returns `503` and `FixWithAgent` fails closed with `Product.NotConfigured` until set).
2. **Enact notify-hosts allowlist:** `GET /enact/notify-hosts` must include the environment's shared domain (add with `PUT /enact/notify-hosts`), or Enact rejects `notify_url` with `400 INVALID_RUN`.
3. **System batch bucket read access for Enact:** Set System's `EnactS3ReadRoleArn` stack parameter to Enact's `S3ReadRoleArn` output (grants read-only access strictly to `repair/*` and `results/*`) and register the bucket (e.g. `system-repair`) via `PUT /enact/s3-buckets`.
4. **Agent manifest `s3_buckets`:** The target Enact agent (e.g. `silvally`) must declare that bucket profile name in `s3_buckets` so it can read `repair/<Step>/<mapRunId>/failure-summary.json` and `failed-items.jsonl`.
