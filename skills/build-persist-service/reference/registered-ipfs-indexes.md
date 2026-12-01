# Registered IPFS indexes

Persist can follow index documents published on IPFS (today Elephant's Atlas,
format `atlas-index-v1`), copy the Parquet data they name into an install-owned
S3 bucket after checking every byte against its CID, and later answer read-only
queries over that copy through REST and MCP. It ships in three Persist PRs:

| Part | Persist PR | State |
| --- | --- | --- |
| Install setting, registration in the MCP configuration, pure Atlas reader and CID checks | #458 | Merged |
| Scheduled sync into the index bucket + per-scope activation & publication events | #461, #531 | Merged |
| Athena v3 / Glue catalog infra, sync reconciler, Athena query cutover (DuckDB removed), and `index_reader_roles` per-grant isolation | #556, #557, #558, #561, #563 | Merged & live in soofi-safavi |

This is implementation guidance, not evidence of deployed support. Check the
target revision before claiming any part exists. The full rules live in the
Persist repository at `docs/agents/registered-ipfs-indexes.md`; read that file
before changing this area and add new rules there, then summarise them here.

## Terminology

Always write **registered IPFS index**. "Index" alone already means a derived
index (`docs/agents/derived-indexes.md`), and Persist also has vector chunk
indexes. Never shorten it in code, logs, docs or messages.

## Off by default: one install parameter

- `PersistStack` declares one CloudFormation parameter,
  `PersistRegisteredIpfsIndexBucketName` (`lib/persist-install-parameters.ts`):
  an S3 bucket name, or empty (the default). Naming a bucket turns the feature
  on. Keep it one parameter; a flag beside a bucket name could be on without a
  bucket.
- The condition `PersistRegisteredIpfsIndexesEnabled` is true exactly when the
  parameter is not empty.
- `registeredIpfsIndexesInstall` (`lambda/config/registered-ipfs-indexes.ts`)
  is the only answer to "is it on, and which bucket": `Off`, or `On` with
  `indexBucket`. Every handler of the feature asks it.
- Give a handler the bucket the way `registeredIpfsIndexesEnvironment` gives it
  to the REST handler: `REGISTERED_IPFS_INDEX_BUCKET` through
  `Fn::If(PersistRegisteredIpfsIndexesEnabled, <bucket>, AWS::NoValue)`.
- Build every new resource inside `underCondition(scope,
  install.registeredIpfsIndexes, () => ...)`
  (`lib/neptune-install-parameters.ts`). It puts every CloudFormation resource
  and output the callback adds, anywhere in the stack (a Lambda permission, a
  log group), under the condition. An install with the feature off then deploys
  no new resource, environment variable or grant. A CDK test asserts that every
  added resource carries the condition; keep it passing.
- `bin/app.ts` (SOC direct deploys) declares no install parameters, so the
  feature is always off there. Marketplace review installs pass no parameters
  and are off too.

## Registration rules

Registrations live in the MCP configuration's `indexes`
(`lambda/schemas/mcp-configuration.ts`), applied by
`PUT /persist/mcp/configuration`. Each is `name` (a lowercase letter, then up
to 47 lowercase letters, digits or underscores), `format` (`atlas-index-v1`)
and `index_uri`, the `s3://<bucket>/<key>` of the install's copy of the
publisher's `index.json`.

| Request | Answer |
| --- | --- |
| More than 10 registrations, more than 5 `index_reader_roles` on `PUT`, or an `index_uri` that is not `s3://<bucket>/<key>` with a key of at most 1,024 bytes of S3's safe characters in segments that are not empty, `.` or `..` | `400` on any install (schema) |
| A well-formed registration while the feature is off | Stored dormant without syncing or querying (`GET` returns it; queries answer `501 RegisteredIpfsIndexesNotEnabledError`) |
| A repeated `name`, an `index_uri` outside the install's index bucket (while on), or one inside `persist-registered-ipfs-indexes/` | `400` listing every issue (`registrationIssues`) |

- Never give `indexes` or `index_reader_roles` a default. The configuration's
  version is the sha256 of the stored document, so absent fields must stay
  absent while empty.
- Pre-upgrade stored documents with 6–20 `index_reader_roles` remain decodable
  (`McpConfigurationDocument`, `MAX_STORED_INDEX_READER_ROLES = 20`) while
  `PUT /persist/mcp/configuration` enforces `MAX_INDEX_READER_ROLES = 5`
  (`McpConfigurationWriteDocument` + `indexReaderRoleIssues`).
- Turning the feature off does not delete stored registrations. Anything that
  acts on a registration calls `registeredIpfsIndexesInstall` first and checks
  the registration against today's index bucket again, because the bucket can
  change between deploys.

## Untrusted gateways and CID checks

- Treat every IPFS gateway as untrusted. Use a table list only as
  `readAtlasTableList` returns it, and a Parquet part only after
  `verifyUnixFsFile` succeeds against its declared CID and byte count.
  `readAtlasIndex(...).cid` is the CID of the index's exact bytes.
- The readers return a failure for any bytes and never throw; failure messages
  are cut to 500 characters so they cannot carry the rejected document.
  `verifyUnixFsFile` stops reading once a stream passes its declared size.
- The index is the one document parsed before any CID check, so the caller
  that fetches it caps its size.
- Validation follows Elephant's own client (`@elephant-xyz/mcp`). Persist is
  stricter in two places: canonical lowercase base32 CIDv1 text and
  `{"/": <cid>}` links only in table lists, and a `published_at` offset that
  names a real instant. Mirror a change in Elephant's client instead of
  loosening a rule.
- File CIDs reproduce Kubo `add --cid-version=1 --raw-leaves` (262,144-byte
  chunks, 174 links per node, raw leaves, sha2-256). Do not add
  `ipfs-unixfs-importer` or `ipfs-only-hash`; extra packages are a risk under
  the minimum-release-age policy.

## Module boundary

`lambda/registered-ipfs-indexes/` (`atlasIndex.ts`, `contentIdentifiers.ts`,
`cache.ts`, `registration.ts`) is pure: no AWS SDK, HTTP client or MCP import,
and it runs without the network. Fetching, storage, schedules and tools live in
their own handlers (`lambda/registered-ipfs-index-sync/` for the sync) and call
into it. Fixtures under `test/fixtures/registered-ipfs-indexes/` are real Atlas
bytes named by their CIDs and excluded from Prettier.

## Sync (#461)

`lib/registered-ipfs-index-sync.ts` builds, under the condition, a Node 24
ARM64 Lambda outside the VPC (15-minute timeout, 1,024 MB, 4,096 MB ephemeral
storage), an EventBridge rule at `rate(15 minutes)` with no retries, and its log
group.

- Set `reservedConcurrentExecutions: 1`. Two runs at once could activate
  versions out of order.
- IAM: `s3:GetObject` on the whole index bucket (index files may be anywhere in
  it), `s3:ListBucket` only for prefix `persist-registered-ipfs-indexes/*` and
  `s3:PutObject` only under that prefix. No delete. A CDK test asserts this.
- Before reading anything, check the registration against
  `registeredIpfsIndexesInstall` again. A registration outside today's index
  bucket, or whose index file is inside the cache prefix, is `Skipped` with no
  read or write.

### Cache layout (`lambda/registered-ipfs-indexes/cache.ts`)

Under `persist-registered-ipfs-indexes/<name>/` in the index bucket:

| Key | Contents |
| --- | --- |
| `parts/<cid>.parquet` | One verified Parquet part per CID, shared by every version that lists it |
| `versions/<index cid>.json` | The version manifest: each scope's tables and their part keys |
| `active.json` | `{ name, index_cid, version_key, activated_at }`: the version queries read |

Persist writes nothing else in the bucket.

### Write order

1. Read the index file from S3 (capped at 16 MiB) and compute its CID. When it
   equals `active.json`'s `index_cid`, stop: `Unchanged`, nothing written.
2. Fetch every scope's table list as a raw block (capped at 4 MiB), checked
   against its CID inside the gateway attempt so a lying gateway moves on to
   the next.
3. List cached parts. A cached part counts only when its size is the declared
   byte count. Fetch each missing part to local disk, verify it, then upload
   it in one request. Write part keys only from `fetchPart`.
4. Only when every part is in, write `versions/<index cid>.json`, then
   `active.json` last: `Activated`.
5. A part that fails or is cut off by the run's deadline (Lambda time left
   minus 60 s) leaves no object. Verified parts stay; the next run fetches only
   what is missing: `Incomplete`. A large county finishes over several runs.
6. An index or table list that cannot be read or verified gives `Failed`, with
   the active version unchanged.

Each run logs one `Registered IPFS index sync` line per registration with
`outcome` (`Activated`, `Unchanged`, `Incomplete`, `Failed`, `Skipped`) and
its fields. Older versions and parts no version lists are not removed yet.

### Gateways (`lambda/registered-ipfs-index-sync/gateways.ts`)

- Elephant's defaults in order: `ipfs.filebase.io`, `ipfs.io`, `dweb.link`,
  `w3s.link`.
- A 429 retries the same gateway after `Retry-After` or a doubling wait
  (capped at 30 s, 3 retries); any other failure moves to the next gateway.
- A response must arrive within 30 s and a body may not pause for more than
  30 s.
- Read bodies with `Stream.fromReadableStream`, never an async iterator.
  Cancelling the reader releases a read stuck on a stalled body; the
  iterator's `return()` waits for it forever.

### Tests

Sync tests that depend on retries, stalls or the deadline use `it.live` so
they run on the real clock rather than the test clock. Cover: parts copied
once and activated last, nothing written when unchanged, a lying gateway, a
part that cannot be verified, a wrong-size cached part, 429 retry and
fall-through, a stalled download, the deadline, and an oversized index.

## Query (Athena v3 — #556, #557, #561, #563)

DuckDB and native binaries have been completely removed. Queries run through
**Amazon Athena v3 (Trino)** over the install's AWS Glue Data Catalog, backed
by a thin query Lambda (`lambda/registered-ipfs-index-query/`,
`lib/registered-ipfs-index-query.ts`: 512 MiB memory, 512 MiB `/tmp`, 40 s
timeout backstop, `reservedConcurrentExecutions: 4`, standard `bundlingFor`).

### Glue catalog reconciliation (`lambda/registered-ipfs-index-sync/catalogReconcile.ts`)

- After syncing registrations, the sync Lambda reconciles the base Glue
  database (`persiststack_registered_ipfs_indexes` or install-namespaced
  equivalent) plus one isolated Glue database `${baseDb}__g_<16hex>` per
  canonical `index_reader_roles` grant (`desiredRoleGrants`: every non-empty
  subset across at most 5 roles, at most 31 databases).
- For scoped databases, filter source snapshots and `pending_scopes` through
  the grant **before** schema election (`planScopedCatalog`) so ungranted
  partitions never leak columns or quarantine granted scopes.
- Writes content-addressed symlink manifests (`athena/manifests/...`), writes
  `index_scopes` snapshots (`_meta/index_scopes/...` and
  `_meta/grants/<16hex>/index_scopes/...`), deletes obsolete `${baseDb}__g_*`
  databases, and publishes `_meta/catalog-applied.json` (`state: "applied"`,
  `generation`, `bucket`, `registrations`, `applied_grant_hashes`) only after
  all Glue mutations succeed.
- AWS Glue runtime rules:
  - In `SearchTablesCommand`, omit `Comparator` on `Key: "DatabaseName"` (Glue
    rejects `Comparator` on non-time fields) and omit `ResourceShareType` so
    only the local catalog is scanned (1 RPC instead of 9 empty federation
    pages).
  - In `REGISTERED_IPFS_INDEX_SYNC_GLUE_ACTIONS`
    (`lib/registered-ipfs-index-athena.ts`), grant `glue:UpdatePartition`,
    `glue:CreatePartition`, and `glue:DeletePartition` alongside
    `glue:BatchCreatePartition` and `glue:BatchDeletePartition` (Glue's
    `BatchUpdatePartition` API checks `glue:UpdatePartition` at runtime).
  - `glue:DeleteDatabase` on `${baseDb}__g_*` requires
    `userDefinedFunction/<db>__g_*/*` in addition to `catalog`, `database`,
    and `table` ARNs.
  - If a pre-upgrade stored MCP config has 6–20 `index_reader_roles`, keep the
    base all-index catalog reconciling (`state: "applied"`,
    `applied_grant_hashes: []`) and drop scoped DBs so unscoped queries stay
    available while scoped queries return 503.

### Callers

- The REST handler and the MCP function invoke the query Lambda through
  `invoker.ts`. They learn its name only from
  `REGISTERED_IPFS_INDEX_QUERY_FUNCTION_NAME`, which exists only under
  `PersistRegisteredIpfsIndexesEnabled`. Without it the route answers `501`
  and `query_index` is hidden from `tools/list` and refuses calls.
- REST (`lambda/routes/registered-ipfs-indexes.router.ts`): single route
  `POST /persist/registered-ipfs-indexes/query` (`{ sql, max_rows? }`).
- MCP (`lambda/mcp/registered-ipfs-indexes.ts`): single tool `query_index`
  (caps `max_rows` by `configuration.limits.max_rows`). Discovery uses SQL:
  `SHOW TABLES`, `DESCRIBE <table>`, `SHOW PARTITIONS <table>`,
  `SELECT * FROM index_scopes`.
- Merged data tables are partitioned by
  `(atlas_index, atlas_state, atlas_county, atlas_data_group)` and expose
  `"$path"` for per-file part CIDs.

### Read-only and per-grant isolation (AWS IAM + Athena WorkGroup; zero SQL parsing)

1. Enforced Athena v3 WorkGroup (`lib/registered-ipfs-index-athena.ts`) with
   `ManagedQueryResultsConfiguration: { Enabled: true }`,
   `EnforceWorkGroupConfiguration: true`, `BytesScannedCutoffPerQuery` (10 GiB
   default), and `ResultReuseByAgeConfiguration: { Enabled: false }`.
2. Exact 4 Athena IAM actions (`StartQueryExecution`, `GetQueryExecution`,
   `GetQueryResults`, `StopQueryExecution`) scoped to the workgroup ARN.
3. Read-only Glue IAM (`GetDatabase`, `GetTable`, `GetTables`, `GetPartition`,
   `GetPartitions`, `BatchGetPartition`) — never `glue:GetDatabases`, never
   Glue writes, never `lakeformation:GetDataAccess`.
4. S3 read-only: `s3:GetObject` scoped strictly to
   `${indexBucketArn}/persist-registered-ipfs-indexes/*`, unconditioned
   `s3:ListBucket` + `s3:GetBucketLocation` on `${indexBucketArn}`, plus an
   explicit `Deny` on `s3:Put*` and `s3:Delete*` for `Resource: "*"`.
5. Dedicated `ScopedRole` (`lib/registered-ipfs-index-query.ts`, assumed by
   the query Lambda role) with Glue strictly on `${baseDb}__g_*` (never the
   base DB). On every scoped request (`grant` + `grant_role_ids`), `handler.ts`
   assumes `ScopedRole` with a compact inline STS session policy
   (`buildScopedSessionPolicy`, <= 2,048 chars; fails closed with
   `QueryRefusedError` instead of widening S3 access) locked to
   `database/${scopedDb}`, `table/${scopedDb}/*`, and granted S3 prefixes.
6. Pre-query and pre-return admission checks (`athenaQuery.ts`) verify
   `_meta/catalog-applied.json` (`state === "applied"`, bucket,
   `registrations`, `applied_grant_hashes`, generation) and recompute the
   caller's own grant from `grant_role_ids` against live `index_reader_roles`
   so mid-query role changes or scope swaps refuse to return rows (`503`).
7. One end-to-end 25 s deadline covers admission, start, polling, pagination,
   and pre-return recheck, cancelling via `StopQueryExecution` in an Effect
   finalizer (`504 QueryTimedOutError`). `Rows[0]` is skipped only on page 1
   of `StatementType === "DML"`; `BIGINT` values stay decimal strings; rows
   are trimmed whole-row against the caller's exact wire budget (`mcp` 1 MB,
   `rest` 4 MiB, `400 QueryLimitError` if metadata/row 1 alone exceeds it);
   raw `StateChangeReason` is logged privately and S3 URIs, ARNs, bucket
   names, and account IDs are redacted from returned errors.

### Tests

- Do not assert synthesized CloudFormation in tests (`Template.fromStack` /
  `aws-cdk-lib/assertions`); unit-test pure helpers in `lib/` and `lambda/`
  directly (`test/lib/registered-ipfs-index-athena.test.ts`,
  `test/lib/nag-suppressions.test.ts`,
  `test/registered-ipfs-index-sync/catalogReconcile.test.ts`,
  `test/registered-ipfs-index-query/athenaQuery.test.ts`,
  `test/registered-ipfs-index-query/index-reader-grant.test.ts`,
  `test/mcp/index-reader.test.ts`).

## Live evidence (soofi-safavi, 2026-12-01)

Baseline after cutting over to Athena v3 (#556, #557, #561, #563):

- Full Elephant Atlas sync + Glue reconciliation: 49 tables, 1,770 queryable
  table-scopes (948,821,363 total rows) across both base
  (`persiststack_registered_ipfs_indexes`) and scoped
  (`persiststack_registered_ipfs_indexes__g_28fe50baaae75563`) databases;
  incremental `BatchUpdatePartition` reconcile of 14 updated partitions took
  41.5 s / 238 MB.
- Live Athena v3 queries via `RegisteredIpfsIndexQueryFunction`:
  - Unscoped `SHOW TABLES`: 325 ms (0 bytes scanned).
  - Unscoped `SELECT COUNT(*), SUM(rows) FROM index_scopes WHERE queryable = true`:
    575 ms (`1770` scopes, `948,821,363` rows).
  - Scoped `index_reader_roles` (`ScopedRole` + STS inline session policy)
    `index_scopes`: 582 ms; `property` count for `TX/harris/county`:
    `1,628,388` rows in 1,148 ms (0 bytes scanned via Parquet footers).

## Image re-pin after any `lambda/` change

The `Container images` workflow builds Fargate images for pull requests that
touch `lambda/**`, `package.json`, `pnpm-lock.yaml` and a few other inputs,
then checks that `marketplace/container-images.json` pins them. CI has no
deploy key for this repository, so it cannot commit the pins. When the check
fails with "Pins are stale", take the run id from its summary and run:

```bash
just marketplace-pin-images <run id>
git add marketplace/container-images.json
git commit -m "chore(marketplace): re-pin container images for <change>"
```

Push that commit to the same branch. The check then passes because the image
tags do not change. Every later code push to the branch makes the pins stale
again; a push of tests or docs alone does not.

After a stacked pull request below this one is squash-merged, rebase onto
`main` with `git rebase --onto origin/main <old base tip>`, drop the old pin
commit (it conflicts and is regenerated anyway) and pin from the new run.
