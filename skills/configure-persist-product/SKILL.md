---
name: configure-persist-product
description: "Configure and test the current lexicon catalog, ingestion, queries, the metrics catalog with metric backfill and activation, governed indexes, triggers, GraphQL vector search or the Persist MCP server on an existing Persist deployment. Use Uxie to sync/query current definitions, install metric definitions, make a field searchable or configure MCP tools; hand engine changes to Conkeldurr."
---

Use [the Persist capability map](../guide-product-work/reference/iterations/persist.md). Derive the feature pieces from scope and dependencies, then apply the work below within each piece; require a user-run configuration, AWS inspection and feedback before starting the next implementation piece.

# Configure Persist

Use `uxie`. Follow [guide-product-work](../guide-product-work/SKILL.md).
Read [current scope](../build-persist-service/reference/current-scope.md), then
the relevant ingest/query/index/trigger sections of the existing implementation
PRD. Verify the target revision before treating a reference as deployed behavior.
Make every request as in [Call the Persist API](#call-the-persist-api): the
shared domain plus the shared `x-api-key`, never SigV4.

For vector search, read [the separate vector-search
piece](../build-persist-service/reference/vector-search.md). Verify that the
deployment supports its GraphQL search source and root discovery contract before
configuring it. Consume approved Model-owned field eligibility and an evaluated,
pinned embedding profile; keep vector work under its own `vector-search`
checkpoint. Route missing implementation to Conkeldurr and changes to the
Lexicon `embeddings` contract itself to Dialga. Do not add vector syntax to
Gremlin. To make a field searchable, follow [Make a field
searchable](#make-a-field-searchable).

1. Establish the authorized dataset, existing model, IDs, relationships and
   expected queries. Confirm the shared domain with the person and check that
   the target revision serves the routes you need.
2. Explain one record's path through validation, ingest, persistence and read-back.
   Prepare a small fixture and independently specified expected results.
3. Author supported configuration and governed artifacts. Use the discovered
   publication procedure for indexes and triggers; do not assume runtime CRUD
   endpoints. Reuse approved model definitions and stable IDs.
4. Have the person invoke/inspect the example and describe the outcome. Retain
   request IDs, query results and observations without secrets or sensitive data.
5. Test invalid graph edges, duplicate ingestion/replay, expected query output
   and affected index/trigger behavior. Verify asynchronous completion separately
   from request acceptance. Record any side effects and sample cleanup.
6. Hand missing capabilities or defects to `conkeldurr`. Do not broaden the data
   scope, edit the engine or provision another Persist instance to make tests pass.

When an install fails at `Custom::MarketplaceImageAccess`, or async Gremlin fails
with `GremlinAsyncWorkerImagePullFailed`, follow [the Marketplace image access
contract](../guide-product-work/reference/marketplace-image-access.md). Access is
granted by the install itself. For a `403`, the account must be listed in
Marketplace's configuration (hand it to Regigigas). Never edit the registry policy.

Return configuration/version changes, observed results, learning stage,
cleanup, limitations and any builder handoff. Do not claim live verification
when only local fixtures were exercised.

## Call the Persist API

Call every Persist route at `https://<shared domain>/persist/...` with the
environment's shared key in `x-api-key`. This is the only way to reach Persist
when configuring it. Do not use SigV4, `awscurl`, an `execute-api` URL, the
`persist-api-url` parameter or `ApiUrl` output, or the cross-account invoke role.

- Get the shared domain from the person or their environment as
  `PRISM_DOMAIN` (for example `soofi-safavi.account.prismteam.ai`). Do not read
  it from SSM, stack outputs or any other AWS source.
- The person exports the key in their own terminal as `PRISM_API_KEY`. Never
  read it from AWS, print it or ask for it in chat; refer to it only as
  `$PRISM_API_KEY`, as in [the MCP client setup](reference/mcp-client-setup.md#key).
- This API serves the REST routes (`/persist/ingest`, `/persist/gremlin`,
  `/persist/lexicon...`, `/persist/metrics/catalog`, `/persist/process-triggers...`
  and the rest), `POST /persist/graphql`, `GET /persist/graphql/schema`,
  `/persist/mcp` and `/persist/mcp/configuration`. It alone serves
  `POST /persist/csv-loads` and `GET /persist/csv-loads/{loadId}`.
- Configuration writes are accepted with the key; ask before each one.
- GraphQL treats a key caller as the `shared-api-key` principal and withholds
  every PII-restricted field (`ssn_last_four`, `full_ssn`). A `null` there is
  the policy, not missing data.
- `403 {"ok":false,"error":{"type":"Forbidden","message":"A valid x-api-key header is required."}}`
  means the key is missing or wrong: have the person check their own
  environment. `404` means the route is unknown or the revision lacks it.
- Marketplace installs always have this API. A SOC CDK deploy has it only when
  deployed with `--context sharedApiDomainName=<fqdn>`. If the target has no
  `persist` mapping on the shared domain, hand that to Conkeldurr; do not fall
  back to SigV4.

```bash
# The person sets the key in their own profile: export PRISM_API_KEY='<shared x-api-key>'
# and the shared domain they gave you: export PRISM_DOMAIN='soofi-safavi.account.prismteam.ai'

curl -sS -H "x-api-key: $PRISM_API_KEY" "https://$PRISM_DOMAIN/persist/metrics/catalog"

curl -sS -X POST -H "x-api-key: $PRISM_API_KEY" -H 'content-type: application/json' \
  -d '{"gremlin":"g.V().limit(1).count()"}' "https://$PRISM_DOMAIN/persist/gremlin"
```

### Load Neptune CSV

`POST /persist/csv-loads` starts the Neptune CSV workflow and returns 202 with
its `load_id`. It takes either prepared files (`vertices_s3_uri` and
`edges_s3_uri`) or a shared prefix (`s3_uri`) holding `vertices/` and `edges/`,
which the install's rehash job turns into Persist's ids. An install has a job
when its Deploy subscription sets `PersistRehashInputBucketName` to the bucket
the prefix is in (its Transform data bucket; add `PersistRehashInputKmsKeyArn`
for a customer-managed key), or `PersistSparkRehashJobName` on SOC; without one,
or for a prefix in another bucket, it answers 400. Set these through Skarmory,
resending the subscription's whole `configuration`.

Name a load with `load_key` (for Atlas, the event's dedupe key): the same key,
`attempt` (default 1) and input return the same load, different input returns
409, and `attempt` 2 and up re-runs a finished key on purpose. Or use `load_id`
(`[A-Za-z0-9_-]{1,80}`) the same way; neither combines with `callback.task_token`.
Before sending `metric_scopes` (`[{scope, scope_identifiers}]`, at most 10, with
`metric_scopes_version: 1`), check that `GET /persist/csv-load-capabilities`
lists that version: an install without it ignores the field.

`GET /persist/csv-loads/{loadId}` returns `RUNNING`, `SUCCEEDED`, `FAILED`,
`TIMED_OUT` and so on, and for a shared prefix the rehash `report`: `integrity`
(`passed`, or what failed), per-label `vertexCountsByLabel`/`edgeCountsByLabel`
and `singletonLabelVertexIds`. A `SUCCEEDED` load completed every part; check
`integrity.passed` and the counts against what you sent. Inserted counts are in
`PersistCsvWorkflowMetrics`'s `Published CSV workflow ingest metrics` log line
(`verticesInserted`, `edgesInserted`); a reload of data Persist already holds
inserts 0. At most `PersistNeptuneLoaderSlots` (default 2) Neptune loads run at
once across all loaders, so a load may wait for a slot.

```bash
curl -sS -H "x-api-key: $PRISM_API_KEY" "https://$PRISM_DOMAIN/persist/csv-load-capabilities"
curl -sS -X POST -H "x-api-key: $PRISM_API_KEY" -H 'content-type: application/json' \
  -d '{"load_key":"fixture/run-001","s3_uri":"s3://<transform data bucket>/<run prefix>/","metric_scopes":[{"scope":"<SCOPE>","scope_identifiers":["<id>"]}],"metric_scopes_version":1}' \
  "https://$PRISM_DOMAIN/persist/csv-loads"
curl -sS -H "x-api-key: $PRISM_API_KEY" "https://$PRISM_DOMAIN/persist/csv-loads/<load_id from the 202>"
```

## Sync or query the current lexicon catalog

For “sync this lexicon”, “refresh this extension” or current vertex/edge schema
lookup, follow [Configure with Uxie](../build-persist-service/reference/lexicon-catalog.md#configure-with-uxie).
Discover supported APIs and resolve the approved source, target and scope from
context. Present a digest-bound diff preview, coordinate managed release
installation with Skarmory, and reconcile an already accepted source only through
a supported Persist operation. Apply within the user's existing authorization.
Give a copyable read-only Gremlin query and compare its result with the applied
source digest. Verify a no-op repeat and scoped removal without changing facts.
Report absent preview/reconciliation support as a Conkeldurr gap; never simulate
it with direct graph writes or invent endpoint names. Keep only current metadata
in the graph; do not introduce historical versions, `latest` links or RDF/OWL.

## Install metric definitions, backfill and activate

For “install these metrics”, “backfill this metric” or “activate the new
metrics”, follow [Configure with Uxie](../build-persist-service/reference/metrics-catalog.md#configure-with-uxie).
Confirm `PUT /persist/metrics/catalog` exists in the target revision; without it,
report the catalog as Model/Lexicon-published and hand the gap to Conkeldurr.

1. Install only an approved Model catalog release; send definition authoring to
   Jirachi. Read `GET /persist/metrics/catalog` and stop at `source: legacy-ssm`
   until the Model owners retire that boundary.
2. Deliver `{ catalog, base }` as a `metrics-catalog` document in the
   environment's configuration bundle repository; Deploy installs it (see
   [Configurer delivery](../guide-product-work/SKILL.md#configurer-delivery)).
   `PUT` it directly, with `If-Match` on the version read, only on your own
   dev/test stack. Treat a 400 as the compile report and fix the catalog through
   Model, never by editing it here.
3. After the five-minute catalog cache, confirm activation `STATUS` is in sync.
4. Backfill additive scopes before activating, planning each run before its
   confirmed run, one confirmed run at a time:
   - For GLOBAL-only additive scopes (`DEBT` on `realtime-v2`) and
     scope-additive scopes (`COUNTY_PUBLICATION`), run one confirmed
     Neptune-only `ALL` or `DEFINITION` backfill (`mode: "GLOBAL"`, never date
     selectors, Athena exports or `maxChunks`; `*.current_status.*` and
     `COUNT_DISTINCT` definitions stay `BACKFILLING`).
   - Legacy scope-recount FIFO queues and quarter-sized `RANGE` notice
     backfills were retired in `persist#582`.
5. Promote with `ACTIVATE` (or `ACTIVATE_DEFINITIONS` on an already-active
   generation) only when `STATUS.gates` pass, plan first, and record the
   rollback generation. Ask before every write; work DEV first.
6. Non-scope-additive `MEETING` and `PERSON` definitions have no stored-cell
   projector or queue backfill (retired in `persist#582`); single-scope reads
   are served on demand by `lookup_metric` for generations after `realtime-v1`
   and verified against direct graph counts with a read-only check script.

## Check per-user access

Persist can scope a signed-in person to the records connected to them. It is
[requested build scope](../build-persist-service/reference/user-scoped-access.md);
confirm the target supports it before testing, and send a gap to `conkeldurr`.

- The shared key is the environment. It reads everything and cannot show what a
  person sees. Check per-user access with two test users signed in through
  Access, each calling `POST /persist/graphql` with their own session.
- Have `doublade` connect one test user to an anchor record through the Access
  API. Never ingest user records or access edges yourself.
- Compare both users on a list, a lookup by identifier, a count and a search.
  Expect the connected user's records for the first and nothing, with a lookup
  answering not found, for the second.
- Confirm a signed-in non-administrator is refused on `/persist/gremlin`,
  `/persist/ingest` and `/persist/mcp`, and that your shared-key calls still work.
- Have `doublade` revoke the connection and repeat the read.

## Configure the MCP server

For “connect Cursor to Persist”, “turn off this tool”, “lower the row limit” or
“add a saved query”, read [the MCP server contract](../build-persist-service/reference/mcp-server.md).
Confirm `/persist/mcp` and `GET /persist/mcp/configuration` exist in the target
revision; otherwise hand the gap to Conkeldurr.

1. Connect clients with [the client setup](reference/mcp-client-setup.md). The key
   stays in the person's environment and the client header; never in chat,
   arguments or results.
2. Read the configuration and its version. Change enabled tools, limits (rows,
   timeout, search results, reader target) and saved queries in the repository
   that owns the MCP configuration (`prismteam-ai/prism-memory-configuration` for
   soofi-safavi; bundle kind `mcp-configuration`, which Deploy installs whole).
   `PUT` with `If-Match` directly only on your own dev/test stack.
   Saved queries are read-only parameterised Gremlin; a `400` names the refused step.
3. After the cache window, confirm `tools/list` reflects the change and a saved
   query appears as `query_<name>`, without a redeploy.
4. Verify against direct queries: meeting count, mixed epoch-ms/ISO `started_at`
   range, a cited `search` result and a refused write. Ask before every `PUT`;
   work DEV first.

## Turn on and register registered IPFS indexes

For “follow the Elephant Atlas index”, “turn on registered IPFS indexes” or
“why is the copy not updating”, follow [the registered IPFS indexes
runbook](reference/registered-ipfs-indexes.md). Say "registered IPFS index",
never bare "index".

1. Prepare an index bucket (dedicated, SSE-S3, versioned, public access
   blocked) holding the install's copy of `index.json`, uploaded byte for byte
   after checking its CID; a customer-managed KMS key must allow the sync and
   query roles.
2. Turn the feature on through the Deploy run or Puller subscription
   `configuration`: `{ "PersistRegisteredIpfsIndexBucketName": "<bucket>" }`.
   A Puller `PATCH` replaces the whole map, so resend every existing key.
   Resuming a `PAUSED` subscription installs every release since the pause;
   ask who paused it first.
3. Register by adding `indexes` (and optionally up to 5 `index_reader_roles`
   for partner-scoped MCP access) to the MCP configuration in its owning
   repository, keeping the rest of the document (a direct
   `PUT /persist/mcp/configuration` only on your own dev/test stack), then `GET`
   it again to confirm. Expect `400` for more than 10 registrations, more than 5
   `index_reader_roles`, a repeated name, or a file outside the bucket (while
   the feature is off, well-formed registrations store dormant without running).
4. Verify `persist-registered-ipfs-indexes/<name>/active.json`,
   `_meta/catalog-applied.json` (`state: "applied"`, `applied_grant_hashes`),
   and the sync log `outcome` (`Activated`, `Unchanged`, `PartiallyActivated`,
   `Incomplete`, `Failed`, `Skipped`) and `catalogState` (`applied`,
   `unchanged`, `deferred`, `failed`). The first copy may take several
   15-minute runs; gateway 429s on a few parts are normal.
5. Query the copy with `POST /persist/registered-ipfs-indexes/query` or the
   single MCP tool `query_index` using Athena v3 (Trino) SQL (`SHOW TABLES`,
   `DESCRIBE <table>`, `SHOW PARTITIONS <table>`,
   `SELECT * FROM index_scopes`, and merged-table partition columns
   `atlas_index`, `atlas_state`, `atlas_county`, `atlas_data_group`, plus
   `"$path"` for per-file part CIDs); cite `index_cid`, `archive_cid`, and
   `table_list_cid` from `index_scopes`. Expect `409` not synced/applied yet,
   `400` malformed/refused/over byte or scan cap, `422` Athena SQL error,
   `501` off, `503` reconciling/failed/drift/all 4 query slots busy, `504`
   timed out (25 s). For Atlas, permits are `property_improvement` in
   `atlas_data_group = 'property_improvement'`, and dates are text.
6. Keep the copy current: an OIDC role that only `elephant-xyz/atlas` `main`
   can assume, allowed `s3:PutObject` on the one object, and the
   `ATLAS_INDEX_S3_URI`, `ATLAS_INDEX_S3_ROLE_ARN` and `ATLAS_INDEX_S3_REGION`
   variables on the Atlas repository.
7. To turn it off, empty the parameter and remove `indexes` from the MCP
   configuration's repository.

Ask before every configuration pull request and deploy change; work DEV first.

## Make a field searchable

When asked to make a vertex or edge property searchable through GraphQL
`search`, follow [the searchable-fields runbook](reference/searchable-fields.md)
and its rules in order. Confirm first that the capability is merged and
deployed in the target account.

1. [Decide the field and its PII status](rules/search-field-decision.md).
2. [Declare the embedding in a Lexicon PR](rules/search-lexicon-declaration.md),
   reviewed by the Model owners.
3. [Allowlist the S3 location](rules/search-blob-allowlist.md) for `blob_text`.
4. [Build a generation](rules/search-backfill.md).
5. [Promote, roll back and retire](rules/search-generation-control.md).
6. [Verify search and recall](rules/search-verify.md).
7. [Operate safely](rules/search-operations.md): shared DEV, deletion
   behavior, alarms, data handling and PROD approval.

Route new chunking strategies, content types, embedding models or profiles to
Conkeldurr.

## Configuration provenance

Follow [configuration provenance: repo-linked Deploy installs](../guide-product-work/reference/configuration-provenance.md).
Do not write configuration directly to the Persist API in an environment; ship it
through its configuration repository, Build, Marketplace and Deploy. Expect
400 `PROVENANCE_REQUIRED` where the install sets `ConfigurationProvenance` to
`Enabled`. To test in dev, install through Deploy or set the dev stack to `Warn`.
