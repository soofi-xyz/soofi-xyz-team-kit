# Persist real-time metrics and the metrics catalog

Use feature `metrics` for real-time metric cells and the metrics catalog that
defines them. Verify the target revision, account and region before claiming
any behavior below: `PUT /persist/metrics/catalog` arrives with
`prismteam-ai/persist` PR #347, and a deployment without it reads the
catalog only from the Model/Lexicon-published SSM boundary. Follow
[current scope](current-scope.md) and the Persist capability map.

## How cells are built

Every metric is a count or sum held in `metric_cell` vertices in Neptune. The
stack is `PersistRealtimeMetricsStack` (`lib/persist-realtime-metrics-stack.ts`,
code in `lambda/metrics/` and `lambda/metric-*/`).

Persist projects a scope through one of two paths, decided by
`additivePlans(catalog.families)` (`lambda/metrics/additive.ts`), never by
`Option.isSome(family.rollup)`:

### Additive stream path (`realtime-v2`, GLOBAL-only and scope-additive)

A scope uses the ledger-free additive stream when every family in that scope
has an additive plan of the same target kind:

- **`Global` target (GLOBAL-only scopes, e.g. `DEBT` and E2E `e2e_payment`):**
  every family rolls up to `GLOBAL` under `ANY_EDGE` with a one-hop
  `path_from_scope` and no parallel edge or anchor. It writes **GLOBAL
  `metric_cell`s only**: zero scope cells, zero partials, zero scope/GLOBAL SQS
  notices, and zero per-debt or per-item records in Neptune or DynamoDB. Never
  add a per-item ledger or a secondary deduplication layer (such as
  `event_dedup`).
- **`Scope` target (scope-additive scopes, e.g. `COUNTY_PUBLICATION`):**
  no GLOBAL rollup, scope listed in `METRIC_SCOPE_ADDITIVE_SCOPES` (defaults to
  `COUNTY_PUBLICATION`; set to `""` or `"NONE"` to disable), one-hop
  `BUSINESS_KEY` items with no parallel edge, `EDGE_EXISTS`, links, timelines,
  anchor, status events, orphan lookup, scope link, elections, fan-outs or
  distinct counts. It writes scope-owned `metric_cell`s directly from the
  stream (with their deterministic owner edge) and sends no scope notices.
  Adding any non-qualifying sibling family opts the whole scope back to scope
  recounts.

How the additive stream works:

1. **`MetricStreamPoller` is the sole writer** (`MetricAdditiveProjector.projectSlice`,
   under the poller's DynamoDB lease at reserved concurrency 1, inside
   `executeCheckpointedActions` before the checkpoint advances). A fact's one
   trigger is its own ADD record: the scope edge (`debt_has_payment`, etc.),
   never the item vertex, and the status-event edge.
2. **Per-cell stream-commit idempotency:** every stream-written cell carries
   `metric_stream_commit_num` and `metric_stream_op_num` (the batch's last
   stream position), written in the same 50-operation `MetricCellWriter`
   transaction as its value, ordered `byPeriod` so YEAR, QUARTER, MONTH and DAY
   move together. `planAdditiveWrites` adds only parts strictly after the
   cell's stored position (a historical cell created only by backfill fold
   carries `metric_backfill_base_window_id` instead). Never write additive
   stream cells without a stream position or from a second writer.
3. **Single write-ahead plan per generation:** because a batch spans multiple
   50-op transactions, `MetricAdditiveWriteAhead` saves the decided per-cell
   parts, settled keys and backfill window to S3
   (`additive-write-ahead/<generation>.json` in the backfill bucket, keyed by
   the batch's starting stream position) before the first transaction. On crash
   mid-write, `resumingSlices` / `inFlight` cuts the exact same batch and
   replays the saved plan without re-reading a changed graph, then deletes the
   plan after checkpoint advance. Never decide a batch whose plan exists or cut
   it differently.
4. **Bounded context reads and owner-ordered writes:** a batch reads context
   only for its own items (`CONTEXT_CHUNK` ids per request on the writer,
   bounded by the batch deadline), never a whole scope. All read requests share
   one semaphore (`readPermits` sized to `GREMLIN_WRITER_POOL_SIZE`, released
   before recursive halving in `lookupKeyHolders`). Over-cap link paths degrade
   per item (`overCap`) to `unresolved` instead of failing the batch. Cell
   writes run `METRIC_ADDITIVE_OWNER_WRITE_CONCURRENCY` owners at once; within
   an owner, `Create`/`Drop` writes run first at concurrency 1 (to avoid
   owner-edge conflicts), then `Update` writes at
   `METRIC_ADDITIVE_UPDATE_WRITE_CONCURRENCY`, with `Effect.partition` waiting
   for every owner write to finish before failing and releasing the lease.
5. **Elected-status and distinct-count definitions (`*.current_status.*`,
   `COUNT_DISTINCT`):** these are `AdditivePlan.nonAdditive` and get no GLOBAL
   cells in `realtime-v2` (a later fact changes an earlier count, which would
   require per-item state). The first `SYNC` of a generation after `realtime-v1`
   starts them `BACKFILLING` (`syncedDefinitionSet`), `PLAN_BACKFILL` refuses
   them by name, and `ACTIVATE` fails closed if any is `ACTIVE`. Net payment
   metrics are expressed as gross minus additive reversal definitions.
6. **Single-scope on-demand `lookup_metric`:** for GLOBAL-only families in any
   generation after `SCOPE_CELL_GENERATION_ID` (`realtime-v1`),
   `lambda/mcp/metric-scope-cells.ts` computes one scope on demand from Neptune
   (bounded by the sync deadline and `ON_DEMAND_SCOPE_MAX_ITEMS` = 200,000,
   passing the exact stored scope id form). `realtime-v1` and scope-additive
   scopes serve stored scope cells directly.
7. **Known limits of deciding from the live graph:** edits/deletes, late
   `company_represents_debt`, status events arriving before their scope edge
   (`unresolved`), same-key duplicates committed within poller lag across pages,
   keys exceeding `MAX_VERTICES_PER_KEY`, and drop+re-add scope-edge repairs
   are not followed live. Conflicting/superset/cross-scope duplicates arriving
   while a backfill window is open invalidate that window (`INVALIDATED`) so
   the fold fails closed; after activation they are repaired by a fresh
   backfill (or a new generation for drop+re-add repairs).

### Scope-recount and rollup path (non-additive scopes)

Every non-additive scope (`MEETING`, `PERSON`, or any family with multi-hop
paths, parallel edges, anchors, `EDGE_EXISTS`, `COUNT_DISTINCT`, or a
non-additive sibling) keeps scope cells and the FIFO projector lanes:

1. The stream poller reads Neptune Streams and routes each changed item, status
   event or edge in the family's read plan to its scopes; see
   [How changes reach a metric](#how-changes-reach-a-metric). It sends a notice
   to the scope FIFO queue (`METRIC_SCOPE_QUEUE_URL`), one message group per
   scope lane (`MEETING#…`, `PERSON#…`, etc.). A change fanning out past
   `max_fan_out` becomes a backfill request instead.
2. The scope projector (`metric-debt-projector` Lambda, which serves every
   non-additive scope despite its name) recounts the whole scope from current
   graph state and writes only the DAY cells that changed (absolute recompute,
   diff upsert). One lane per scope gives every cell one writer. (For
   GLOBAL-only families, legacy lanes acknowledge any stray notice without work
   and stay idle at 0 until teardown.)
3. The GLOBAL projector (`MetricGlobalProjector`) rolls scope partials into
   company-wide cells through the catalog's rollup eligibility path (for
   example `action.assigned.count`); a DynamoDB lane lease keeps one writer per
   family and business year.
4. Notice-mode `PersistMetricBackfillWorkflow` never writes cells: it sends
   `BACKFILL` notices for selected scopes into the same scope queue, so the
   projectors recount them. It only plans unless the input carries
   `"confirm": true`.

### Visibility and activation (both paths)

Consumers read only the generation named by
`metric_projection_state.active_generation_id`, and only definitions in that
generation's `metric_generation_state.active_definition_ids`. The
`MetricActivationControl` Lambda owns both: a 15-minute `SYNC`, gated
compare-and-set `ACTIVATE` and `ROLLBACK` (plan-only without `confirm`),
`ACTIVATE_DEFINITIONS` / `DEACTIVATE_DEFINITIONS` for promoting or hiding
individual definitions on an already-active generation, and an hourly
scheduled `CHECK_INVARIANTS` check.

Resource names are published under SSM `/persist/realtime-metrics/`
(`activation-control-function-name`, `backfill-state-machine-arn`,
`generation-id`, `queue-health`, ...). Discover them there; do not hardcode them.
The operator runbook is `docs/metrics-realtime-cutover.md` in the Persist repo.

## Neptune-only GLOBAL backfill (`mode: "GLOBAL"`)

`PersistMetricBackfillWorkflow` (`lambda/metric-backfill/globalBackfill.ts`)
backfills GLOBAL-only (and scope-additive) scopes directly from Neptune, with
no Athena export and no SQS notice flood:

- **Allowed selectors:** a GLOBAL-only scope takes only `ALL` or `DEFINITION`
  (one full-history Neptune-only run). Date selectors (`DAY`, `RANGE`, `MONTH`,
  `YEAR`) and `maxChunks` are refused; `REQUESTS` skips additive scopes;
  `RECORD_COVERAGE` refuses a legacy `NOTICES` run for any additive scope; and
  `metric-reproject` `ENQUEUE` returns `skippedAdditive: true` without sending
  dead notices.
- **Four workflow phases:**
  1. **`PLAN`:** acquires the stream poller's lease (`openWindow`), opens an
     immutable `windowId` (cursor + open timestamp) bound to the catalog
     `releaseId` and sorted `families` (no additive batch is mid-write), waits
     `REPLICA_SETTLE_MS` (30 s) for the reader replica to catch up, snapshots
     scope identifiers in positional pages (`scopeIdentifierPage`, keeping all
     whitespace-padded forms of a scope in one chunk via `groupScopeForms`),
     and writes chunks of `METRIC_GLOBAL_BACKFILL_CHUNK_SIZE` (2,000 scopes;
     1 scope per chunk for scope-additive scopes via
     `METRIC_SCOPE_ADDITIVE_BACKFILL_CHUNK_SIZE` and `ScopeReadCheckpoint`) to
     S3 (`runs/<run>/global/chunks.json`).
  2. **`AGGREGATING`:** runs a Step Functions Distributed Map (`MaxConcurrency:
     8`) over `chunks.json` (avoiding the 25,000-event history and state-size
     caps). Each chunk reads its scopes on the async reader pool, subtracts
     keys already counted by the stream using the DynamoDB settled log
     (`settledFactKey`: family, scope, item or event key — never vertex/edge
     ids and never skipped duplicates; packed to <= 250 KiB with 30-day TTL and
     cached per container via `settledSince`), waits until the poller has
     processed through the read (`processedThroughMs + SETTLE_MARGIN_MS`),
     re-reads any scope whose key settled meanwhile, and writes one aggregate
     of additive DAY cells to S3.
  3. **`FOLDING`:** runs in bounded waves (`FOLD_WAVE_MS`). First it merges
     chunk aggregates onto one running base one S3 object at a time
     (`addAggregate` — never loading all aggregates into memory at once). Once
     all chunks are merged, it takes the poller's lease (`LEASE_WAIT_MS` 360 s),
     verifies the run's `windowId` is still `OPEN` for the same `releaseId` and
     `families`, saves `windows/<generation>/<window>/fold-base.json`, folds
     base + kept-apart stream deltas (`metric_backfill_delta_state` /
     `metric_backfill_delta_window_id`) into GLOBAL cells in `FOLD_BATCH`
     batches with `fold-cursor.json`, sweeps remaining generation cells via
     cached `fold-rest-ids.json`, releases the lease between waves so the
     poller lag alarm never pages, and conditionally closes the window to
     `FOLDED`. Never fold a partial run and never write additive cells outside
     the lease.
  4. **`RECORD_COVERAGE`:** requires the run to have `FOLDED` the window,
     verifies catalog `releaseId` parity, waits until `streamLagMs <=
     STREAM_CAUGHT_UP_MS` (120 s; re-encoding `CoverageRun` on `WAITING`
     retries), and marks additive definitions `FULL_HISTORY`.
- **Window reuse and invalidation:** everything the stream keeps for a backfill
  (settled log partition, `metric_backfill_delta_window_id`,
  `metric_backfill_base_window_id`) is keyed by `windowId`, never `runId`. A
  failed run leaves its `OPEN` window reusable for 20 days (`WINDOW_REUSE_MS`,
  valid up to `WINDOW_MAX_AGE_MS` = 25 days) for the same `releaseId` and
  `families`; a release/family change or a conflicting/superset/cross-scope
  collision invalidates the window (`INVALIDATED`) and forces a fresh `PLAN`.
- **Rollout pattern for a new generation (`realtime-v2`):** deploy (stream
  starts adding to the empty generation while `realtime-v1` stays active and
  frozen), run one confirmed `ALL` GLOBAL backfill to fold history and record
  `FULL_HISTORY`, verify `STATUS.gates`, then `ACTIVATE` (and promote any
  remaining `BACKFILLING` additive definitions with `ACTIVATE_DEFINITIONS`).
- **Health and alarms:** `SYNC` publishes `/persist/realtime-metrics/queue-health`
  (`schemaVersion: 1`) with an `additive` section (`stream` checkpoint/lag,
  running `counters`, and `backfill` window state/progress) beside legacy lane
  depths for monitors (such as Hoothoot). Additive stream health is monitored
  by `MetricStreamPollFailuresAlarm`, `MetricStreamPollerLagAlarm`,
  `MetricAdditiveCellWriteConflictRateAlarm`, and hourly `CHECK_INVARIANTS`
  (`MetricGlobalInvariantViolationsAlarm`, `MetricGlobalInvariantNotRunningAlarm`
  — which checks grain sums, `merge_state` and split totals, skipping
  DEBT-to-GLOBAL comparisons for GLOBAL-only families).

## What the catalog is

The catalog is two documents, compiled together per environment by
`compileMetricsCatalog` (`lambda/metrics/compiler.ts`):

- The **v3 metrics catalog** (`lexicon-metrics-catalog-config/v3`,
  `lambda/metrics/catalogSchema.ts`): `families` (scope, source labels, notice
  routing, identity and exclusion rules, business timezone, grains, GLOBAL
  rollups) and `definitions` (`metric_id@v<version>`, merge operator, base
  reference, and per-environment `activation: { DEV, PROD }` of `BACKFILLING`,
  `ACTIVE` or `RETIRED`). `package.status` `DRAFT` keeps every definition
  `BACKFILLING`, and `ACTIVATE` refuses those.
- The **v2 base package** (`financial-metrics-catalog/v2`): the
  `materialization_plan` of each referenced definition (predicates,
  business-time selector, calculation input, dimensions). v3 pins the base's
  definition-set digest; loading verifies the bytes, size and digest.

Persist code decides executability: an operator, routing kind or family shape
the compiler does not support fails to load. Model (Dialga/Jirachi) owns metric
definitions, their vocabulary and governed releases.

## Where Persist reads it

`MetricsCatalogV3S3Source` resolves the catalog in this order, failing closed on
anything other than a definitively absent source:

1. The API pointer `metrics-catalog/active.json` in Persist's configuration
   bucket (`PERSIST_CONFIGURATION_BUCKET`), naming a content-addressed
   generation `metrics-catalog/generations/<sha256>/` with `catalog.json`,
   `base-catalog.json` and `manifest.json`. Every file is re-hashed on load.
2. Only when no pointer exists: the v3 URI from SSM
   `/lexicon/metrics-catalog-v3-uri`, with the v2 base from
   `PAYMENT_METRIC_APPROVED_RELEASE_URI`, which CDK resolves from
   `/lexicon/financial-metrics-catalog-uri` at deploy time.

`MetricCatalogCache` keeps the compiled catalog for 300 seconds, so an applied
change reaches every projector within about five minutes. `SYNC` then records
the deployed catalog's ACTIVE, BACKFILLING and RETIRED ids.

## Build or change the engine

- Keep catalog acceptance on the shared configuration-source pattern
  (`lambda/services/ConfigurationSource.ts`): pointer first, legacy SSM only for
  a definitively missing pointer, content-addressed objects with
  `If-None-Match: *`, pointer swing with `If-Match` on the ETag read, and a
  `409 ConfigurationLegacySourceActiveError` while the legacy source still
  resolves and no pointer exists. Check that guard before validating.
- Validate a candidate with the real `loadMetricsCatalogV3` for both DEV and
  PROD before writing; a catalog the projectors cannot compile must never
  become active. Derive the approved-release envelope from the stored base
  bytes (`approvedReleaseFor`) so API and Lexicon releases pass the same
  integrity checks.
- A new operator, family shape or routing kind is an engine change in
  `catalogSchema.ts`, `compiler.ts` and the projectors, with TinkerGraph tests.
  A new definition inside a supported family is configuration, not engine work.
- Keep every metric-managed label and property in
  `PaymentMetricProjectionPolicy`, so public GraphSON and CSV ingest cannot
  write cells. Keep rate pacing out of `lambda/metrics/`, whose lint bans
  fractional arithmetic for metric values.
- Decide additive vs scope-recount projection with
  `additivePlans(catalog.families)` (or `globalAdditivePlans` when checking
  GLOBAL-only families without stored scope cells), never
  `Option.isSome(family.rollup)`. Keep `MetricStreamPoller` as the sole writer
  for additive cells under its lease (with per-cell stream positions and the
  single `MetricAdditiveWriteAhead` S3 plan), and never add per-item ledgers or
  secondary deduplication layers (`event_dedup`). Keep all additive context
  reads behind the single `readPermits` semaphore (`GREMLIN_WRITER_POOL_SIZE`,
  released before recursive halving), and wait for every owner write
  (`Effect.partition`) before failing a batch and releasing the lease.
- Never make cells visible by rewriting them: visibility changes only through
  the activation pointer and generation state.
- For non-additive rollup families that read `metric_cell`s in
  `MetricGlobalProjector`, read them in bounded requests. The GLOBAL projector
  reads on the
  Neptune writer, under a 16 s limit (`serverEvaluationTimeoutMs`: the 20 s
  request timeout minus 4 s), not a reader's 30 s. One rollup key (one shard of
  one business date) holds about 10k DEBT cells on heavy payment days
  (month-ends, the 15th, Fridays). On 2026-11-09 the single
  `has(rollup_key).valueMap(...)` read of all of them ran past 16 s during an
  SMS ingest burst, and the same keys failed on every retry until their
  notices dead-lettered, blocking each per-year GLOBAL lane for about an hour
  per message (Persist #429 and #434). `readRollupCells` therefore reads the matching
  ids from the index alone, then the cells by id in chunks
  (`ROLLUP_READ_CHUNK`, 250), re-checking `rollup_key` and `generation_id` in
  each chunk and fetching only `ROLLUP_CELL_PROPERTY_KEYS`, the keys the DEBT
  side merges from. Follow the same pattern for any new read of a set of cells
  whose size grows with the data, and add a key to `ROLLUP_CELL_PROPERTY_KEYS`
  when the merge starts reading it.
- Size a chunk by ids × keys, not by id count: the other by-id reads fetch all
  17 keys and keep `BY_ID_READ_CHUNK` (100), because a 250-id, 17-key read
  still timed out under writer contention. A larger chunk reads no more in
  total, but every in-flight request is larger, so raise one only after
  measuring these reads in the Neptune slow-query log and the writer's
  `MainRequestQueuePendingRequests` under contention. Do not win throughput by
  raising the projector's `GREMLIN_WRITER_POOL_SIZE`: each connection is one
  more concurrent query on the one writer every Persist write shares, and about
  64 concurrent queries slowed every write on 2026-11-09.
- A GLOBAL read that times out is not retried in place; its notice returns
  after the 720 s visibility timeout and dead-letters after five receives.
  Redrive the GLOBAL DLQ (`aws sqs start-message-move-task --source-arn <DLQ
  ARN>`, FIFO supported, back to the source queue by default) only after the
  read that dead-lettered the notices is bounded and installed, or they fail
  again.

## Scopes and family shapes

A family projects items into one scope. Families of one scope must agree on its
vertex, identifier, `lane_key_template` and `scope_edge`. The table lists the
families in Model's `v3.3.0` export; Persist's own test fixture
(`test/fixtures/metrics-catalog-v3/conversation-memory.put-body.json`) has only
five of them (no `meeting_action` and no `*_invited` families).

| Scope | Families today | Items | Shape |
| --- | --- | --- | --- |
| `DEBT` | `payment`, `payment_remit`, `claim_stage`, `claim_placement`, `claim_forward`, `claim_judgment`, `claim_event` | payments, remits and claims on one debt | `EXCLUDE_ALL`, 1-hop `path_from_scope`, status events, `ANY_EDGE` GLOBAL rollup; **GLOBAL-only additive stream** in `realtime-v2` (elected `current_status` definitions stay `BACKFILLING`) |
| `DEBT` | `text_message` (Lexicon #912), `voice_mail` (Lexicon voice_mail metrics) | messages / voice mails on one debt | `EXCLUDE_ALL`, `debt_has_*` 1-hop scope path, `STATUS_EVENT_KEY` + `EACH_EVENT`, `ANY_EDGE` GLOBAL rollup; **GLOBAL-only additive stream** in `realtime-v2`. See [Communication DEBT families](#communication-debt-families-text_message-and-voice_mail). |
| `COUNTY_PUBLICATION` | `county_publication_*` (1-hop `BUSINESS_KEY` families) | items in one county publication | No GLOBAL rollup; **scope-additive stream** when enabled via `METRIC_SCOPE_ADDITIVE_SCOPES` (default `COUNTY_PUBLICATION`), writing scope cells directly |
| `MEETING` | `meeting` (self scope, `path_from_scope: []`), `meeting_media`, `meeting_utterance` (meeting → media → utterance), `meeting_action` | the meeting, its media, utterances and actions | `EXCLUDE_ALL`, scope-recount FIFO lane, no scope link or status events, business time `meeting.started_at` |
| `MEETING` | `meeting_person`, `meeting_person_invited` | people who attended or were invited | `ALLOW_SHARED` (one person sits in many meetings), `NON_MERGEABLE`, scope-recount FIFO lane, no rollup |
| `PERSON` | `person_meeting`, `person_meeting_invited` | meetings a person attended or was invited to | `ALLOW_SHARED`, `NON_MERGEABLE`, scope-recount FIFO lane, no rollup |

### Communication DEBT families (`text_message` and `voice_mail`)

Both count status-event edges under a debt, with company-wide `GLOBAL` rollup
matching payment/`text_message` (`company_represents_debt`, `ANY_EDGE`, 16
shards). Lexicon short definitions own the catalog; a new definition inside
these families is Uxie/Jirachi configuration, not Persist engine work.

| | `text_message` | `voice_mail` |
| --- | --- | --- |
| Scope path | `debt` → `debt_has_text_message` → `text_message` | `debt` → `debt_has_voice_mail` → `voice_mail` |
| Status edge | `text_message_status_changed` | `voice_mail_status_changed` |
| Provider codes | On linked `error.provider_result_code` via family `item_links.provider_error` (Quiq) | On the status edge itself: `voice_mail_status_changed.provider_result_code` (VoApps) |
| Athena export | Filtered / not used for unfiltered debt-linked backfill | **None — do not add.** Backfill plans from Neptune only (`DEFINITION` runs; `athenaBindingFor` must keep refusing) |
| Phone attempt edges | N/A for this family | Phone `voice_mail` self-loops stay for Filter rules; metrics count only the debt-linked path |

**Short-definition `where` operators** (Lexicon generator): only `eq`, `not_in`,
and `present`. There is no `in` and no OR across condition groups. For VoApps
“undeliverable” (RESTRICTED ∪ FAILED codes 401–404), ship
`voice_mail.status.restricted.event_count` plus four
`voice_mail.status.failed.code_{401,402,403,404}.event_count` definitions;
Deliverable = Submitted − restricted − Σ(401..404). Do not invent a single
undeliverable definition with `not_in` over the remaining FAILED codes, and do
not add Persist `in`/OR predicates without an explicit engine request.

**Producers:** debt-linked `voice_mail` / `debt_has_voice_mail` /
`voice_mail_status_changed` are written by `voapps-transform` (hourly mark +
postback) alongside the unchanged phone self-loops. A metric family that only
sees phone edges counts zero.

What compiles today, in `compiler.ts`:

- Selectors read only the item (`ItemProperty`), the scope vertex
  (`ScopeProperty`), the status-event edge (`EventProperty`,
  `ElectedEventProperty`) or a constant. Business time is `ItemProperty` or
  `ScopeProperty` for `BUSINESS_KEY` identity, and `EventProperty` for
  `STATUS_EVENT_KEY`.
- Predicates are `PRESENT` and `EQ` on those selectors (Lexicon short form also
  emits `not_in`). There is no predicate
  on a vertex in the middle of the path, and no edge-absence predicate.
- An item is linked to its scope by one `path_from_scope` chain. There is no
  second, parallel edge requirement and no alternative (OR) edge.
- Stream routing follows only the read plan (below);
  `prismteam-ai/persist#377` adds the vertices between scope and item.
- Dimensions need a pinning `EQ` predicate; an unpinned group-by fails.

Model's exporter (`prismteam-ai/model` `src/domain/persist-metrics-export.ts`)
applies its own, stricter rules before Persist sees a definition: at most two
path hops, conditions only on the item or scope, and business time only on the
item or scope. It excludes what fails and lists the reasons in the release's
`*.report.json`; documented waivers (`DROP_PREDICATE`, `DROP_DIMENSION`) are
in `configurations/<catalog>/persist-export.json`. Read both before deciding
whether a gap is Model's or Persist's. A definition is exported only when its
id is on the catalog's `dev_activation_allowlist` (`selection:
dev_activation_allowlist` in `persist-export.json`); every new metric must be
added there too.

## How changes reach a metric

A metric updates without a backfill only when a stream change is routed to its
scope. In `prismteam-ai/persist` `main`, routing is narrower than the catalog
fields suggest:

- **Links:** `routingPlan` (`lambda/metrics/streamRouting.ts`) routes only the
  edges in the family's read plan: the `path_from_scope` hops, the rollup
  eligibility path and the status-event edge.
- **Records:** `relevantVertex` accepts only the scope vertex and the counted
  item vertex.
- `source.edge_labels` is only a compile-time check (`compiler.ts`): a path or
  trigger edge must be listed there. Listing an edge does not route it.
- `notice_routing` supplies only fan-out limits at runtime (`max_fan_out` and
  `overflow`, read by `MetricStreamScopeResolver`). Its `EDGE_ENDPOINT`
  triggers, `start` and route kinds are checked when compiling but not read
  when changes arrive, and nor are the compiler's `triggerEdgeLabels` and
  `triggerVertexLabels`.

So if a metric depends on a record or link outside its read plan (a longer
path, a second link between the same records, a choice between two record
types, or a value such as business time taken from a record off the path), the
builder must:

1. add it to the read plan so `routingPlan` routes it;
2. extend `MetricStreamScopeResolver` to map that change back to the affected
   scope ids;
3. still list it in `source.edge_labels` and `notice_routing`, so the
   definition compiles;
4. test the update path, not just the backfill: backfill a cell, apply one
   change on the new record or link, and check that the cell updates without
   another backfill. Add a negative test where the change must not alter the
   count, such as a duplicate or a record that fails a condition.

Examples from the meeting report:

| Shape | Example | Routing must also watch |
| --- | --- | --- |
| Longer path | speakers per meeting | the media and utterance vertices and both in-between edges, resolved back to the meeting |
| Two links | show rate (invited and attended) | the second (parallel) edge, resolved to the scope at the right endpoint |
| Either of two types | actions assigned to a person or an email | both assignment edges, resolved from the action to its meeting |
| Value off the path | lines per person per day, dated by the meeting | the anchor-path edges and the anchor vertex, resolved anchor → item → scope |

## Meeting-report engine capabilities

Model's `conversation-memory-metrics` catalog has 15 definitions; the 14 in
the meeting report leave out `person.meeting.talk.count`. Six of them (Model
`v3.3.0`) need four engine
capabilities. Build each as a generic, opt-in compiler and projector feature
that leaves debt and payment plans byte-for-byte identical. The definition
shapes below use the names agreed with the Model owners on 2026-10-31
(`time.business_time_anchor`, `scope.parallel_edges`, `ANCHOR_PATH`,
`EDGE_EXISTS` with `any_of` and the new exclusion reasons). Model's exporter
does not emit them yet and must be updated to, and each new metric must be on
Model's `dev_activation_allowlist`. Today `action.assigned.count`,
`person.action.assigned.count`, `person.meeting.invited_attended.count` and
`meeting.invited_attendee.person.count` are not, so they are not exported.

Every capability touches the same modules, in this order:

1. `lambda/metrics/catalogSchema.ts`: the new optional family or base field.
2. `lambda/metrics/compiler.ts`: compile it into the `ReadPlan` and selectors,
   and refuse everything else with a named issue.
3. `MetricScopeSnapshotReader.ts`: read the extra vertices or edges in the same
   per-scope traversal. `MetricScopeProjector.ts`: count from that snapshot.
4. `streamRouting.ts` (`routingPlan`, `relevantVertex`) and
   `MetricStreamScopeResolver.ts`: add every new edge and vertex to the read
   plan and map its changes back to scope ids, within the family's fan-out
   limit. Catalog fields alone route nothing.
5. `MetricBackfillPlanner.ts`, `backfill.ts` and
   `lambda/metric-backfill/athenaPlan.ts`: plan date windows and drain
   overflow requests for the new labels. `identity.ts` when items are elected
   or excluded differently. `businessTime.ts` only for new time parsing.
6. `lambda/metric-stream-poller/` and `lib/persist-realtime-metrics-stack.ts`
   only if a new label needs stream filters, permissions or sizing.
7. `docs/metrics-realtime-cutover.md`: the new shapes and their backfill.

### 1. Business time from a vertex off the scope path

- **Metrics:** `person.utterance.spoken.count` (PERSON scope, item `utterance`
  through `person_spoke_utterance`) and `person.action.assigned.count` (PERSON
  scope, item `action` through `person_assigned_action`). Both take business
  time from `meeting.started_at`, which is neither the item nor the scope.
- **Shape:** a family-level time anchor, a path from the item to exactly one
  vertex holding the business time,
  `time.business_time_anchor: { path: [media_has_utterance, meeting_has_media], vertex: meeting }`,
  and a base business-time selector on that vertex. Compile it to a new
  selector tag (for example `AnchorProperty`). An item with zero or several
  anchors is excluded (`MISSING_ANCHOR`, `AMBIGUOUS_ANCHOR`), never dated
  arbitrarily.
- **Families:** two new PERSON families, for example `person_utterance` over
  `[person_spoke_utterance]` and `person_action` over `[person_assigned_action]`,
  plus the `MISSING_ANCHOR` and `AMBIGUOUS_ANCHOR` exclusion reasons.
- **Routing:** a change to an anchor-path edge or the anchor vertex must walk
  anchor → item → scope. Add the anchor path to the read plan so `routingPlan`
  routes its edges and `relevantVertex` accepts the anchor vertex, and resolve
  it to scopes in `MetricStreamScopeResolver`. Declare it in the catalog as
  route kind `ANCHOR_PATH` so it compiles (the compiler accepts a
  `REVERSE_PATH` only when it equals `path_from_scope`); Model's exporter must
  be updated to emit it. A meeting's
  `started_at` never changes in place (identity is a content hash), so edge
  adds and removals carry most changes.
- **Backfill:** the planner dates windows from the anchor's time, not the
  item's, including the Athena planner (`lambda/metric-backfill/athenaPlan.ts`),
  which today prunes stream-export partitions by an item or scope property.
- **Cost:** a PERSON lane recounts every meeting that person was in. Set
  `max_items` from the largest real person and check the recount time.

### 2. Three-hop paths

- **Metric:** `meeting.speaker.person.count` (MEETING scope, item `person`
  through meeting → media → utterance ← person, `ALLOW_SHARED`, one count per
  meeting and person however many utterances).
- **Shape:** an ordinary `path_from_scope` of three hops; business time is the
  scope's `meeting.started_at`. No new schema field.
- **Routing:** `prismteam-ai/persist#377` routes changes on the in-between
  media and utterance vertices and edges in the read plan and resolver, and
  adds `conversationMemorySpeakers.test.ts`; check that it includes an
  update-path test. `prismteam-ai/model#47` lifts the
  exporter's two-hop limit. Build on both rather than repeating them.

### 3. Two edges to the same vertex

- **Metrics:** `person.meeting.invited_attended.count` (PERSON scope, item
  `meeting`) and `meeting.invited_attendee.person.count` (MEETING scope, item
  `person`). Count a pair only when both `person_invited_to_meeting` and
  `person_attended_meeting` join the same person and meeting.
- **Shape:** keep one edge as `path_from_scope` and require the other in
  parallel,
  `scope.parallel_edges: [{ edge_type: person_invited_to_meeting, from: person, to: meeting }]`.
  The reader keeps an item only when every parallel edge joins it to the same
  scope vertex.
- **Families:** two new `ALLOW_SHARED` families, one per scope. List the
  parallel edge in `source.edge_labels` and `notice_routing` so the definition
  compiles; that alone does not route it.
- **Routing:** add the parallel edge to the read plan so `routingPlan` routes
  it, and resolve its changes in `MetricStreamScopeResolver` to the scope at
  its `from` (PERSON) or `to` (MEETING) endpoint, so adding or removing either
  edge recounts the scope.

### 4. Person-or-Email unions

- **Metric:** `action.assigned.count`, a GLOBAL count of actions with at least
  one `person_assigned_action` or `email_assigned_action`, once per action.
- **Shape:** Persist reaches GLOBAL only through a rollup, so project it as a
  MEETING-scoped family over `meeting_has_action` with an any-of edge-exists
  predicate,
  `{ selector: { kind: "EDGE_EXISTS", any_of: ["person_assigned_action", "email_assigned_action"] }, operator: "PRESENT" }`,
  and roll it up to GLOBAL. An action with both edges, or several assignees,
  still counts once. An action with more than one owning meeting fails closed.
- **Routing:** add both assignment edges to the read plan so `routingPlan`
  routes them, and resolve their changes in `MetricStreamScopeResolver` from
  the action over `meeting_has_action` to its meeting. Also list them in
  `source.edge_labels` and `notice_routing` so the definition compiles.
  Keep the family `EXCLUDE_ALL`: `ALLOW_SHARED` families cannot roll up.
- `person.action.assigned.count` counts Person edges only: Email-only
  assignment never implies a Person.

### Decisions (2026-10-31)

Quinlen decided these for the six metrics; reopen them only with the Model
owners:

- **Waive** `media.media_type eq TRANSCRIPT` and
  `media_supersedes_media not_exists` on `person.utterance.spoken.count` and
  `meeting.speaker.person.count` (`DROP_PREDICATE`), as
  `utterance.recorded.count` already does. Google Meet writes only TRANSCRIPT
  media and no supersedes edges, so counts are unchanged. A second media source
  or re-transcription reopens this for all three metrics.
- **Drop** the `action.action_type` grouping on `person.action.assigned.count`
  (`DROP_DIMENSION`), as `action.recorded.count` does. The report reads totals.
- **Names:** `time.business_time_anchor`, route kind `ANCHOR_PATH`,
  `scope.parallel_edges`, base selector `EDGE_EXISTS` with `any_of`, and
  exclusion reasons `MISSING_ANCHOR` and `AMBIGUOUS_ANCHOR`. Agreed with the
  Model owners, but Model's exporter does not emit them yet and must be
  updated to. Each new metric must also be on Model's
  `dev_activation_allowlist`; `action.assigned.count`,
  `person.action.assigned.count`, `person.meeting.invited_attended.count` and
  `meeting.invited_attendee.person.count` are not today, so they are not
  exported.

Still open:

- Open metrics PRs: rebase on `prismteam-ai/persist#377` (three-hop routing)
  and #358 (it also changes the schema, compiler and reader). #353 conflicts
  and was largely superseded by merged #356; #357 is voice-mail and debt work
  that conflicts. Their owners decide whether to close or rebase them.
- `person.meeting.talk.count` needs a compound `PERSON_MEETING` scope (one lane
  per person and meeting). It is optional and outside these six metrics.

Put waivers in Model's `persist-export.json`, never in Persist.

Build one capability at a time, in this order: three-hop paths, two edges,
unions, then the off-path anchor (the largest). Hold a review checkpoint after
each. Whether they merge separately or together, every merge is one commit that
ships both ways.

## Test the capabilities

Use TinkerGraph, extending `test/metrics/conversationMemory*.test.ts` (and
`conversationMemorySpeakers.test.ts` from #377) with the seeders in
`test/metrics/graphSeed.ts` (`seedConversationVertex`, `seedConversationEdge`)
and the put-body helpers in `test/metrics/support.ts`. Model's `v3.3.0` export
leaves these definitions out, so hand-build the families and base definitions
in the conversation-memory fixture, and switch to Model's real export once it
emits them. For each capability, test one positive and one negative case
through the real reader and projector, plus the update path: backfill a cell,
apply one stream change on the new edge or vertex, and check that the cell
updates without another backfill, and that a change which must not alter the
count (a duplicate, or a record that fails a condition) leaves it unchanged:

| Capability | Positive | Negative | Update path |
| --- | --- | --- | --- |
| Off-path business time | an utterance counts on its meeting's New York date | an utterance with no owning meeting, or two, is excluded | adding the `meeting_has_media` edge dates an already-backfilled utterance; a second owning meeting removes it |
| Three-hop paths | 5 + 1 utterances by two people count 2 speakers | an utterance never linked to media counts 0 (TRANSCRIPT is waived, so there is no media-type case) | a new utterance by a third person raises the count; another utterance by an existing speaker does not |
| Two edges, same vertex | invited and attended counts 1 | an invitee who did not attend, and a walk-in who was not invited, count 0 | adding the attended edge to an invitee raises both scopes; removing the invite lowers them |
| Person-or-Email union | Person-only, Email-only and both-edge actions each count once | an action assigned by email only adds nothing to `person.action.assigned.count` | adding an email assignment to an unassigned action counts it; adding a second assignee does not |

Keep the existing debt and payment tests (`hoothootGolden`, `debtProjectorBatch`,
`globalRollup`, `streamRouting`) passing unchanged, and add a regression test
that the payment catalog compiles to the same plan. Compile every new
definition with the real loader (`loadMetricsCatalogV3`) for DEV and PROD.

## Ship one change two ways

Merge once to `prismteam-ai/persist` `main`; never change `persist-fork`.

- **Prism Marketplace:** `marketplace/app.ts` (tolerant `lexiconSearchPolicy`, portable
  sizing). Build, Marketplace review and a VALID `persist` bundle; each
  environment's Puller installs it (soofi-safavi runs AUTO). Confirm the new
  bundle id replaced the previous one.
- **SOC:** `bin/app.ts` (strict `lexiconSearchPolicy`, SOC sizing). SOC's shared deploy
  workflows (`Spring-Oaks-Capital-LLC/github-workflows`) deploy SOC DEV; check
  that debt and payment cells are unchanged, then promote to SOC PROD through
  those workflows only with SOC's approval.

The lexicon mode is `lexiconSearchPolicy` (`strict` or `tolerant`,
`lambda/config/lexicon-search-policy.ts`; `lib/marketplace-app.ts` sets the
tolerant default). It governs the FTS definition and GraphQL resolution, not
ingest, and the metrics loader does not read it. Before SOC DEV, confirm SOC's strict lexicon declares every label and edge the new
families read (for example `email_assigned_action`), or leave those
definitions `BACKFILLING` there.

## Configure with Uxie

1. Resolve the request ("add NSF amount by month", "retire this metric",
   "install Model release X's metrics") into a target, the approved Model
   catalog release and the definitions it changes. Route authoring of
   definitions to Jirachi, and unsupported shapes to Dialga (Model) or
   Conkeldurr (Persist compiler). Never author definitions inside Persist.
2. Read the current state first. Call Persist on the environment's shared
   domain with the shared key, as in [Call the Persist
   API](../../configure-persist-product/SKILL.md#call-the-persist-api); the
   person sets `PRISM_API_KEY` in their own environment:

   ```bash
   curl -sS -H "x-api-key: $PRISM_API_KEY" \
     "https://$PRISM_DOMAIN/persist/metrics/catalog"
   ```

   `source: legacy-ssm` means the catalog is still Model/Lexicon-published:
   the API refuses writes with 409 until that SSM parameter is retired. Do not
   delete the parameter yourself; the cutover belongs to the Model owners, and
   removing it before the first API write leaves the projectors without a
   catalog. `?include=document` returns the stored documents for an API
   generation only.
3. Apply an approved release as one body, pinned to the version you read:

   ```bash
   jq -n --slurpfile c catalog.v3.json --slurpfile b base.v2.json \
     '{catalog: $c[0], base: $b[0]}' > body.json
   curl -sS -X PUT -H "x-api-key: $PRISM_API_KEY" \
     -H 'content-type: application/json' -H "If-Match: \"$VERSION\"" \
     -d @body.json "https://$PRISM_DOMAIN/persist/metrics/catalog"
   ```

   A 400 `MetricsCatalogApplyValidationError` lists the compile issues per
   environment and writes nothing. A 409 `ConfigurationConflictError` means
   another writer moved the pointer: re-read and retry. An identical body
   returns `changed: false`.
4. Wait five minutes for the catalog cache, then confirm with the activation
   control `STATUS` that the generation is synced to the new definition set
   (`generation.synced`, `inSync`) and which definitions are `BACKFILLING`.
5. For new or changed definitions, backfill before activating (plan without
   `confirm` and review before any confirmed run; one confirmed run at a time):
   - **GLOBAL-only additive scopes (`DEBT` on `realtime-v2`) and
     scope-additive scopes (`COUNTY_PUBLICATION`):** run one confirmed
     Neptune-only `ALL` or `DEFINITION` backfill (`mode: "GLOBAL"`). Never
     request date selectors (`DAY`/`RANGE`/`MONTH`/`YEAR`), Athena exports or
     `maxChunks` for these scopes. Elected-status (`*.current_status.*`) and
     `COUNT_DISTINCT` definitions stay `BACKFILLING` (no GLOBAL cells) and are
     refused by `PLAN_BACKFILL`. Check pre-run readiness (deployed code,
     published catalog, healthy stream poller, no open conflicting backfill
     window).
   - **Scope-recount scopes (non-additive scopes such as `MEETING`, `PERSON`,
     or legacy `realtime-v1`):** backfill in quarter-sized `RANGE` windows,
     newest first (or one scope at a time for `MEETING` / `PERSON`), following
     the runbook's pre-run checks (deployed code, empty queues and DLQs,
     published catalog, fresh stream export for date selectors).
6. Promote only after `STATUS.gates` pass (coverage recorded and complete for
   the target definitions, `INVARIANTS_CLEAN`, `QUEUES_HEALTHY` including
   stream poller lag/failure alarms), first as a plan, then with `"confirm":
   true`:
   - Use `ACTIVATE` (with `expectedActiveGenerationId` from `STATUS`) to cut
     over to a new generation (such as `realtime-v1` → `realtime-v2`), and
     record the previous generation as the rollback target.
   - Use `ACTIVATE_DEFINITIONS` (or `DEACTIVATE_DEFINITIONS`) to promote (or
     hide) individual backfilled definitions on an already-active generation.
7. Retiring a definition is a catalog change that sets it `RETIRED`; its cells
   drop lazily on the next projection (or next backfill fold for additive
   families). Change semantics with a new `definition_version`, not by editing
   an `ACTIVE` definition in place.

### Backfill and verify meeting and person scopes

New MEETING or PERSON definitions follow the same steps, one scope at a time:

1. After the catalog is in sync, plan the MEETING backfill without `confirm`.
   Review the scope count, windows and expected notices, then run it with
   `"confirm": true`. Wait for the scope queue and its DLQ to drain, then do
   the same for PERSON.
2. Read `STATUS`: every gate must pass and coverage must be complete for the
   new definitions.
3. Plan `ACTIVATE`, then run it with `"confirm": true` and the
   `expectedActiveGenerationId` read from `STATUS`. Record the previous
   generation as the rollback target.
4. Compare the active generation's DAY cells with direct graph counts for
   every metric, using a read-only check script. For the meeting report that is
   Quinlen's `verify_metrics.py`, which is not in a repository: ask for it. Also check for duplicate or detached cells,
   that re-running the backfill adds none, and that metrics already ACTIVE
   kept their totals. Then read the report itself.

Work in DEV first and ask before every PUT, confirmed backfill, `ACTIVATE` or
`ROLLBACK`, and any PROD write.

## Verify

- Builder: a valid catalog applies and the projectors log the API source
  (`catalogUriSource: Api`); an invalid one is refused with nothing written;
  a tampered generation file fails closed; the legacy guard returns 409; a
  replay is a no-op; TinkerGraph projector and additive-stream tests pass
  (including per-cell stream-position idempotency, write-ahead crash replay,
  `mode: "GLOBAL"` `PLAN` → `AGGREGATING` → `FOLDING` → `RECORD_COVERAGE`,
  window invalidation and `lookup_metric` on-demand single-scope reads); for
  non-additive rollup families, a rollup key larger than one chunk is read in
  1 + ⌈n/`ROLLUP_READ_CHUNK`⌉ requests.
- Configurer: `GET` version and release id after the PUT, `STATUS` in sync,
  backfill counters and coverage (`FOLDED` window + `FULL_HISTORY` for
  GLOBAL-only scopes, or drained windows for scope-recount scopes), `ACTIVATE`
  / `ACTIVATE_DEFINITIONS` gates and the resulting pointer,
  `/persist/realtime-metrics/queue-health` (`additive` snapshot), and cell
  read-back (GLOBAL cell plus on-demand `lookup_metric` for a known debt in
  DEV). Keep request IDs and responses; never paste debt identifiers or
  amounts from PROD.
