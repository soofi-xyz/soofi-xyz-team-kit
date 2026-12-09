---
name: build-persist-service
description: "Build or maintain Persist graph ingestion, queries, a current-only lexicon catalog, real-time metrics and their API-managed catalog, indexes, triggers, lexicon-governed vector search through GraphQL, the read-only Persist MCP server and per-user access for signed-in people. Use Conkeldurr; use Uxie for particular configurations."
disable-model-invocation: true
---

Use [the Persist capability map](../guide-product-work/reference/iterations/persist.md). Derive the feature pieces from scope and dependencies, then apply the work below within each piece; require a user-run configuration, AWS inspection and feedback before starting the next implementation piece.

# Build Persist

Use `conkeldurr` for the reusable product implementation and `uxie` for
configuration on an existing deployment. Follow
[guide-product-work](../guide-product-work/SKILL.md) and
[engineering guidelines](../apply-engineering-guidelines/SKILL.md).

Read [current scope](reference/current-scope.md) before the detailed PRD. Resolve reported differences against the target revision.

For embeddings or semantic/hybrid search, load [the separate vector-search
piece](reference/vector-search.md). Keep its eligibility consumption, model
evaluation, embedding/index maintenance and GraphQL search composition together
under `vector-search`, with its own user-run configuration and AWS checkpoint.
Use a separate GraphQL search data source and resolver composition; preserve
the existing Gremlin/Neptune FTS surface. Route lexicon declaration changes to
Model's assigned agents; keep physical source routing in Persist's resolution map.

Read relevant [implementation details](reference/PRD.md) under that reconciliation. Discover the
target repository, revision and environment. Reuse an existing service when
appropriate; agent availability does not prove deployment or feature support.

Separate historical requirements, current implementation and live evidence.
Where references conflict, inspect the target contract and tests and record the
resolution. Do not silently restore obsolete features or remove working behavior.

Use supporting skills directly for workflow capacity, metrics and model reasoning.
Resolve other products through the catalog. Do not use a general platform owner.
Use Registeel for Marketplace publication; keep deployment prerequisites explicit.

## Current-only lexicon catalog

For base lexicons, extensions and vertex/edge definition updates, load
[the catalog contract](reference/lexicon-catalog.md). Build feature `lexicon-catalog`
as native property-graph metadata containing only the current accepted definitions.
Reconcile complete snapshots by stable identity and content hash, including
deletions, and commit the diff plus revision atomically with an expected-revision
check. Keep versions out of IDs and retain history in Model artifacts, not graph
vertices. Preserve business facts, extension scope and Deploy installation
ownership. Deliver the HTTP preview/reconciliation/status surface and Gremlin
read-back needed by Uxie; verify actual support before claiming availability.

## Real-time metrics and the metrics catalog

For metric cells, backfill, activation or catalog acceptance, load [the metrics
reference](reference/metrics-catalog.md) and build feature `metrics`. Accept the
catalog (v3 catalog plus v2 base) through `PUT /persist/metrics/catalog` on the
shared configuration-source pattern: API pointer first, Model/Lexicon SSM only
for a definitively missing pointer, 409 while that boundary resolves, and the
real loader compiled for DEV and PROD before any write. The legacy scope-recount
and rollup stack (`MetricDebtProjector`, `MetricLargeScopeProjector`,
`MetricGlobalProjector`, `MetricReproject`, `MetricRollupOutbox`,
`MetricDeferredRollups`, lane leases, DEBT/GLOBAL FIFO queues + DLQs, and
Athena date-window backfill) is retired and removed (`persist#582`); never
reintroduce it. Decide additive stream projection with
`additivePlans(catalog.families)` and stored scope cells with
`scopeAdditivePlans(catalog.families)`, never `Option.isSome(family.rollup)`.
For GLOBAL-only additive scopes (`DEBT` in `realtime-v2`) and scope-additive
scopes (`COUNTY_PUBLICATION`), keep `MetricStreamPoller` as the sole writer
under its lease with per-cell stream-commit positions and the single S3
`MetricAdditiveWriteAhead` plan — zero scope cells/notices for GLOBAL-only
scopes, and never per-item ledgers or secondary dedup (`event_dedup`). Backfill
additive scopes with the Neptune-only `mode: "GLOBAL"` workflow
(`ALL`/`DEFINITION` only: `PLAN` → `AGGREGATING` → `FOLDING` →
`RECORD_COVERAGE`), keep `*.current_status.*` / `COUNT_DISTINCT` definitions
`BACKFILLING` in `realtime-v2`, run GLOBAL-only invariants
(`MetricGlobalInvariants`), and serve single-scope reads of non-scope-additive
families (GLOBAL-only `DEBT` as well as `MEETING`/`PERSON`) on demand in
`lookup_metric` (`metric-scope-cells.ts`). Preserve visibility through the
activation pointer only, keep `MetricProjectionPolicy` refusing legacy internal
labels on public ingest, keep `PersistMetricLegacyCleanupWorkflow` for dropping
old `realtime-v1` cells, and route definition and catalog-schema changes to
Model's agents.

Meeting and person scopes share the compiler and snapshot reader
(`MetricScopeSnapshotReader`) for on-demand `lookup_metric` reads (the legacy
FIFO scope-recount lanes, `routingPlan`, and `MetricStreamScopeResolver` were
retired in `persist#582`). For the four meeting-report capabilities (business
time off the scope path, three-hop paths, two edges to the same vertex,
Person-or-Email unions), follow the reference's capability sections: generic
opt-in shapes, TinkerGraph positive and negative fixtures, unchanged debt and
payment plans, and one merge that ships to Marketplace and SOC.

## MCP server

For MCP tools at `/persist/mcp`, load [the MCP server contract](reference/mcp-server.md)
and build pieces `mcp-endpoint`, `mcp-graph-query`, `mcp-search`,
`mcp-configuration` and `mcp-metrics`, each with its own checkpoint. Serve it as a
stateless Streamable HTTP Lambda on the keyed shared REST API, calling services in
process. Enforce read-only in layers (no write imports or permissions, Neptune
reader, Gremlin step allowlist, GraphQL mutation refusal) and keep the key out of
arguments, results and logs. Derive tool schemas from the route schemas with a
contract test. Report owns its own server; do not build one across products.

## Registered IPFS indexes

For index documents published on IPFS that Persist follows (Elephant's Atlas),
load [the registered IPFS indexes reference](reference/registered-ipfs-indexes.md)
and build feature `registered-ipfs-indexes`. Always write "registered IPFS
index", never bare "index". Keep it off unless the install parameter
`PersistRegisteredIpfsIndexBucketName` names a bucket, ask
`registeredIpfsIndexesInstall` and build every resource under
`underCondition(..., install.registeredIpfsIndexes, ...)`. Treat gateways as
untrusted and keep `lambda/registered-ipfs-indexes/` and
`lambda/registered-ipfs-index-metrics/` pure. Write a version's `active.json`
last and nothing when the index is unchanged; reconcile the base and per-grant
Glue databases before writing `_meta/catalog-applied.json`. Serve queries
through Amazon Athena v3 (`POST /persist/registered-ipfs-indexes/query` and
single MCP tool `query_index`, zero DuckDB) with read-only enforcement in AWS
IAM + an enforced Athena v3 WorkGroup (Managed Query Results, 10 GiB scan cap,
explicit S3 write Deny, `ScopedRole` + inline STS session policy for
`index_reader_roles`, and pre-query/pre-return admission checks). After any
`lambda/` change, re-pin the Fargate images with
`just marketplace-pin-images <run id>`.

## Neptune CSV bulk loads

For the Neptune CSV workflow (`POST /persist/csv-loads`), its bundled rehash Glue
job, `load_key` loads, metric holds for loads or the cluster write lease, load
[the Neptune CSV bulk-load reference](reference/neptune-csv-bulk-load.md) and
build feature `bulk-loading`. Keep the bundled job and the API hashing
one fact to one id: change a hash rule only with the shared parity fixture and
both suites. Read CSV per RFC 4180 with `multiLine`, never trim whitespace and
write `;` unescaped. Fail closed on blank, multi-hash or dangling ids, and keep
the load report's fields generic. Share metric holds between loads through the
owners map, release only after the poller reaches the load's stream target, and
put every Neptune bulk-load submitter on the write lease.

## Access users

For people signed in through Access, load [the user-scoped access
contract](reference/user-scoped-access.md) and build feature `user-scoped-access`.
Recognise an Access user as a caller beside the environment key and IAM roles,
using the shared verifier. Give a non-administrator user GraphQL only, with every
read built as a traversal from the caller's own user record along the lexicon's
access-carrying edges. Apply the same rule to lookups by identifier and counts,
and filter search inside the index by the caller's access anchors. Keep every
other route for the environment key, IAM roles and administrators. Accept user
records, group records and grant edges only from Access's own service identity;
keep structural edges beneath an anchor as ordinary ingest. Route the record,
edge and anchor types to Model's agents.

## Marketplace image access

For Fargate images or the Marketplace bundle, load [the Marketplace image access
contract](../guide-product-work/reference/marketplace-image-access.md). The bundle
runs digest-pinned images from `marketplace/persist`, and `Custom::MarketplaceImageAccess`
in `NeptuneStack` grants the installing account pull access while the stack exists.
Make every image-running stack depend on `NeptuneStack`. Update images by copying
them into `marketplace/persist`, then changing `marketplace/container-images.json`.
Never edit the registry policy or add pull grants by hand.

## Verification and handoff

Derive the scoped feature plan from the shared workflow and product capability
map. Require a user-run configuration and AWS inspection after every piece. Return the
implementation changes, verification results, human observations, current stage
and any remaining runtime or integration gaps.

## Configuration provenance

Follow [configuration provenance: repo-linked Deploy installs](../guide-product-work/reference/configuration-provenance.md).
Put every new Persist configuration write route behind the gate in `lambda/http/provenance-gate.ts`, `lambda/config/provenance.ts` and `lib/configuration-provenance.ts` (the stack parameter); add each new kind to `ConfigurationKind`:
read the three headers, store and return `provenance`, and honor
`ConfigurationProvenance` (`Disabled` default, `Warn`, `Enabled` answering
400 `PROVENANCE_REQUIRED` with nothing written). Test all three modes, keep
the default unchanged and list the route in the PR's Compatibility section.
