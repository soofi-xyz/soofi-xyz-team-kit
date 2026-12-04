# Neptune CSV bulk loads

Load this reference for feature `bulk-loading`: the Neptune CSV workflow behind `POST /persist/csv-loads`,
its bundled rehash Glue job, `load_key` loads, metric holds for loads and the cluster write lease. Persist's own notes
are the source of truth for details (`docs/agents/ingest.md`, "Async GraphSON and bulk loading" and "Neptune CSV
workflow", and the README's "Neptune CSV workflow"); verify the target revision before building from this summary.
Shipped in prismteam-ai/persist#555 and #566.

## Which rehash job runs

A shared-prefix input (`s3_uri`, or its alias `input_prefix_s3_uri`) needs a rehash job; legacy `vertices_s3_uri` plus
`edges_s3_uri` input loads without one. An install picks the job in `PersistInstallParameters.rehashJobName`:

1. `PersistSparkRehashJobName` names a job outside the stack (SOC's persist-spark); it wins and reads any bucket.
2. Otherwise `PersistRehashInputBucketName` (the install's Transform data bucket) builds the bundled
   `NeptuneCsvRehashJob` (`glue/jobs/rehash_neptune_csv.py`, Glue 5.0) under `PersistBundledRehashEnabled`. Its role
   reads only that bucket (plus `PersistRehashInputKmsKeyArn` for a customer-managed key), so `/csv-loads` answers 400
   for a prefix elsewhere before any execution starts.
3. Neither: a shared-prefix start is refused and the Glue branch is the `PersistSparkRehashUnavailable` Fail state.

Keep the direct deploy's job SOC-only wiring (an optional prop only `bin/app.ts` passes). Never resolve another
repository's SSM parameter at deploy time without that optional-prop treatment: a Marketplace deploy fails on it.

## One id for one fact

The bundled job and the API must hash the same fact to the same id, or an API upsert misses a CSV-loaded element and
duplicates it.

- Hash a `date-time` property as `{"type":"csv:DateTime","value":<toISOString()>}` (milliseconds always, more digits
  cut) and a `date` as a plain string, except the entries in `CSV_TEMPORAL_HASH_TYPE_EXCEPTIONS`. A Lexicon change to
  a temporal type needs a matching exception.
- Serialize the edge envelope in the fixed key order `label, outV, inV, properties`, not sorted.
- Write numbers as JavaScript writes them (`0.00001`, `1e-7`), never Java's `1.0E-7`.
- Change a hash rule only together with `glue/tests/fixtures/rehash-hash-parity.json` and both suites that read it
  (`glue/tests/test_rehash_hash_parity.py`, `test/services/RehashHashParity.test.ts`). Leave SOC's
  `test/services/GraphSONDateHashParity.test.ts` as it is.

## CSV fidelity

- Read RFC 4180 CSV: `"` quotes and escapes (`""`), `multiLine` on, so a quoted line break stays in its cell.
- Never trim: `ignoreLeadingWhiteSpace` and `ignoreTrailingWhiteSpace` stay `false` on read and write.
- Write `;` as it is, after hashing too. Persist's load keeps `a;b` as one value, and an escaped `a\;b` would be
  stored with its backslash. `glue/tests/test_rehash_value_fidelity.py` pins this; the story's earlier plan to escape
  semicolons after hashing was dropped for that reason.
- A producer that cannot rule these values out flags them before writing CSV (the Atlas mapping 1.4.0 does it with
  warn-only Transform checks); Persist does not refuse them.

## Integrity checks and the load report

The bundled job fails closed before `ProcessVertices`, writing its report first so a failed run still says why:

- a blank `~id`, `~from` or `~to`;
- an original `~id` whose rows hash to more than one id (check this first: then a join cannot fan out);
- any edge whose endpoint is not a vertex of the load (`dropped_unresolved_endpoints = input - resolved`).

`GET /persist/csv-loads/{loadId}` returns the report as `report`, a failed run included: `integrity` (`passed`, the
failing counts and sample ids), `edge_counts`, `vertexCountsByLabel`, `edgeCountsByLabel` and `singletonLabelVertexIds`
(the hashed id of each label with exactly one vertex, such as a county's publication). Keep these fields generic: never
name a consumer's label in the job. A consumer verifies against the report (Atlas reads its publication vertex id from
`singletonLabelVertexIds` and checks that vertex by id) instead of counting edges in the graph.

Output files aim at `rehashTargetFileBytes` (run) or `PersistRehashTargetFileBytes` (install), 6 MiB by default,
at most 50 MiB, 0 to switch sizing off. A staged file above 16 MiB takes its own direct Neptune load instead of an
aggregated one; keep small loads near 6 MiB and give a large county (Bexar) 16–50 MiB.

## `load_key` loads

- `load_key` (printable ASCII, at most 512 characters; for Atlas the event's dedupe key
  `<registration>/<STATE/county/data_group>/<archive cid>`) names a load. Its load id is `cl-` and the SHA-256 of
  `attempt` and key; `attempt` is 1 to 1000, default 1, and re-runs a finished key on purpose.
- The same key and attempt with the same input return the same load; different input answers 409. A Step Functions
  caller retries its start safely.
- `load_key` combines with neither `load_id` nor `callback`. `load_id` (`[A-Za-z0-9_-]{1,80}`) still names an
  execution; the derived forms (`pl-` or `cl-` and 64 hex digits) are reserved and answer 400.
- `GET /persist/csv-load-capabilities` lists what the install's `POST /csv-loads` understands: `load_key`,
  `max_attempt`, `metric_scopes_versions` and `max_metric_scopes`. A caller checks it before sending `metric_scopes`,
  because a revision from before scopes ignores the field and its 202 would not say so.

## Metric holds for a load

`metric_scopes` (`[{ scope, scope_identifiers }]`, at most 10, with `metric_scopes_version: 1`) holds those catalog
scopes so the metric stream poller sends no notice for them while the load runs, then recounts each once.

- Holds are shared with publication loads (`MetricPublicationLoadHoldService`): each load owns its own entry in the
  scope item's owners map, and the scope stays held until the last owner lifts its own. Write with `version` and
  `generation` compare-and-set, keep reading legacy single-owner rows, and renew an entry only while its owner is
  present.
- The run holds once its cost is approved (`HoldMetricScopes`). After `EmitCsvWorkflowMetricsEvent` it releases in this
  order, and never without the captured `loadedStreamTarget` (else it fails at `LoadedStreamTargetUnavailable`):
  `FenceLoaderJobs`, `AwaitMetricPoller` (until the poller's checkpoint reaches that target),
  `ReleaseMetricScopes`, `WaitForMetricHoldCache` (35 s), `ReprojectMetricScopes`. A hold task retries its own
  errors, then fails the run at that state for a redrive; never catch around the release.
- `PersistCsvLoadMetricHolds` (actions `HOLD`, `FENCE`, `AWAIT_POLLER`, `RELEASE`, `REPROJECT`) is also the reconciler:
  `CsvLoadEndedUncleanlyRule` lifts a failed, timed-out or aborted run's holds, frees its slots, waits 35 s and
  recounts; `CsvLoadHoldSweepRule` (every 10 minutes) renews running runs' holds and reconciles ended runs that still
  hold anything, one item at a time so one failure does not stop the rest. A recount is safe to repeat.

## Cluster write lease

Every Neptune bulk load, from every submitter (CSV workflow direct and aggregated loads, async ingest), holds a slot of
`NeptuneLoaderLeaseTable` from before `POST /loader` until its job is terminal. `PersistNeptuneLoaderSlots` is 1 or 2,
default 2.

- A claim lapses 10 minutes after its last renewal, so a dead holder frees its slot on its own.
- Attach the loader's `loadId` to the claim. A retried start finds its claim and reuses the recorded `loadId`; a start
  whose outcome is unknown keeps the slot. Read whether a job is running from the raw loader status.
- In-Lambda loads use `withSlot` (wait up to 10 s, renew every minute, free the slot whatever happens). When every slot
  stays held, SQS workers send records back to their own queue with a 60–120 s delay; never return them as batch
  failures. A CSV direct load claims at its start step and Step Functions retries `NeptuneLoaderSlotBusyError` for
  about eight hours.
- The reconciler frees an ended run's slots; a slot that already recorded a loader job is left to lapse rather than
  freed under a running job.
- Add any new submitter to the lease (`neptuneLoaderLeaseEnvironment`, `grantNeptuneLoaderLease`).

## Verify

- Unit and parity suites: `glue/tests` (`uv run pytest glue/tests`, Spark 3.5, `-m spark` for the Spark ones),
  `test/services/RehashHashParity.test.ts`, the hold and lease service tests, `pnpm run e2e:csv-api-parity`.
- `pnpm run e2e:csv-metrics` runs a real bulk load; keep it out of the default e2e aggregate.
- To prove a producer's CSV gives the ids its JSONL already gave a live graph, hash both locally: run the JSONL
  batches through `GraphSONPersistTransformService.normalizeAtEpoch` with the install's active lexicon, run the
  bundled job on the CSV (`python -m glue.jobs.rehash_neptune_csv --input_prefix … --output_prefix …
  --emit_cloudwatch_metrics false`), require equal `(label, id)` sets, then tie them to the graph with read-only
  membership counts and a sampled id read-back. This is how Atlas passed Gate 1b for Fulton and Bexar (about 30M ids).
- A live no-op reload of data the graph already holds must report 0 vertices and 0 edges inserted (the
  `Published CSV workflow ingest metrics` log line of `PersistCsvWorkflowMetrics`, matched by execution id), and
  the report's per-label counts must equal the producer's totals.

Return the hash-rule and fixture changes, the integrity and report fields proven (a refused run's report included),
`load_key` replay and 409 evidence, the hold release order and reconciler outcome, the most slots seen held at once,
and remaining deployment gaps.
