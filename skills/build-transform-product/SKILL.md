---
name: build-transform-product
description: "Implement Transform: registered language-pair SQL conversions, single-transaction mappings, record-level quality checks with quarantine and alerts, human-in-the-loop certification of unmatched entities, and non-deterministic extraction from strings using configurable provider connections and models, JSON Schema structured output and the AI SDK; include Python/PySpark formats, typed tables, graph mappings and TypeScript orchestration."
---

Use [the Transform capability map](../guide-product-work/reference/iterations/transform.md). Derive the feature pieces from scope and dependencies, then apply the work below within each piece; require a user-run configuration, AWS inspection and feedback before starting the next implementation piece.

Follow [guide-product-work](../guide-product-work/SKILL.md). Kecleon builds the engine; Silvally authors, publishes and tests particular mappings.

# Build Transform Product

Use `kecleon` to implement a reusable Transform service. For SQL conversion, require explicit source
and target language names; a language is a Lexicon language definition and that
definition is its schema. The registered mapping owns input formats and the
output shape/format; a request supplies only S3 locations. Discover the target repository/deployment; assume no company,
source system, fixed language pair or local checkout path.

For non-deterministic transformation, use a separate TypeScript extraction phase:
string input → configured model through an explicit AI SDK adapter → schema-validated JSON.
Read [non-deterministic extraction](reference/non-deterministic-extraction.md)
for its configuration, prompt, runtime, API integration and acceptance contract.
Keep the SQL rules below scoped to SQL; do not force raw strings into a Spark table.

For one small transaction per run, use the separate transactional JavaScript
phase: registered `javascript` mapping → fresh in-process sandbox → GraphSON for
Persist, or a plain JSON document (`json` output) for a caller that delivers to
another system. Read [transactional JavaScript mappings](reference/transactional-javascript.md).
Keep the Spark batch path unchanged.

To render a message template per transaction, build template transactions:
the caller sends `template` and `parameters` as separate containers in each
`contractVersion: 4` request and Transform stores nothing. Read
[template transactions](reference/template-transactions.md). Registered
`nunjucks` mappings ([transactional template mappings](reference/transactional-templates.md))
stay only for existing callers.

To keep incomplete or unusable records out of the output without failing the run,
implement declarative per-record checks registered with the mapping. Read
[record quality checks](reference/record-quality-checks.md).

When a caller cannot match an incoming entity with certainty, hold it and return
the question a person must answer, then apply the answer. Read
[human certification](reference/certification.md).

## Required reading

For a new product, start with [the from-scratch build path](reference/from-scratch.md).
Create the product code and tests in the target repository using the module
contracts and build sequence. This skill contains instructions, declarative
contracts and examples only. Keep the shared skills below and use the specified
defaults for routine choices.

1. Read [the implementation PRD](reference/PRD.md) before planning/coding.
2. Read [language and mapping registration](reference/languages-and-mappings.md)
   for definition-derived schemas, manifests, exact pair resolution and Lexicon
   publication.
3. Read [formats and Spark execution](reference/formats-and-execution.md) for
   Parquet/JSONL/CSV/Excel readers/writers and typed DataFrames.
4. For graph sources/targets, read [graph mappings](reference/graph-mappings.md)
   for exact manifest bindings, SQL aliases, IDs, endpoints and property headers.
5. Follow [engineering guidelines](../apply-engineering-guidelines/SKILL.md):
   Python/PySpark for data, TypeScript for Lambdas/contracts/CDK.
6. Use [operations and verification](reference/operations-and-verification.md)
   for discovery, execution, migration and acceptance tests.
7. Use [contracts and defaults](reference/contracts-and-defaults.md)
   for the canonical schemas and [AWS workflow](reference/aws-workflow.md) for
   exact transitions, permissions, costs, callbacks and recovery. Use the
   [worked example](reference/worked-example.md) for concrete artifacts and
   expected values when implementing acceptance tests.

## SQL implementation rules

- Require `from` and `to` language names only. Resolve each to its single
  enabled current registration and the one enabled directional SQL mapping;
  reject missing or ambiguous pairs. Requests carry no versions or mapping IDs.
- Every language on both sides is registered in Lexicon. Use its governed
  catalog for language definitions and SQL manifests; publish no duplicate
  schema artifact. Discover the configured S3/SSM location and pin digests.
- Take each input's format/options and the output shape/format/profile/options
  from the mapping. A different delimiter or format is a new mapping.
- Read each named source with the mapping's format and the definition's types,
  execute `spark.sql()` and validate each target dataset. Preserve logical types
  and table boundaries.
- Support Parquet, JSONL, CSV and Excel on both sides; one Excel sheet is one
  dataset. A tabular output is a complete supported result without graph IDs,
  labels or a graph-store dependency.
- Ignore an Excel column whose header is blank and whose cells are all empty;
  reject a blank-header column with data by position and row, never by value;
  keep the duplicate-header error; stringify integral floats without `.0`.
  Follow [the Excel header rules](reference/formats-and-execution.md#excel-header-and-cell-rules).
- Support the schema-free CSV/Excel input option `columns`: read and validate
  only the listed headers (each exactly once), never load or check any other
  column, and keep worksheet and header-row handling unchanged. Follow
  [selected input columns](reference/formats-and-execution.md#selected-input-columns).
- Treat `s3://<bucket>/<key>` as a literal key. Never parse it with `new URL()`
  or `urlparse`; decode only where an encoded key enters (S3 events,
  `EncodingType=url`) and encode only for `CopySource`. Follow
  [the S3 object key rules](reference/formats-and-execution.md#s3-object-keys).
- Define graph roles explicitly: a vertex's `idColumn` maps to `~id`; an edge's
  `idColumn`, `from.column` and `to.column` map to `~id`, `~from` and `~to`.
  Bind the returned SQL column names: SQL returning `~id` requires `idColumn: "~id"`,
  not the source field renamed by that query. Require stable IDs and endpoint values
  identical to the referenced vertex IDs, never bare unmatched source keys.
- Use graph property bindings and registered types for serialization. Activate
  Neptune headers/layout only through the explicit graph profile; do not infer
  graph semantics from CSV format or filenames.
- Keep cost admission, output manifests and metrics format-neutral. Discover
  actual compatibility needs before adding a version adapter; serve a legacy
  request shape only through an explicit `contractVersion`-keyed adapter. Do not
  import source-specific behaviors into the general contract.

## Non-deterministic extraction phase

Implement the capability map's `non-deterministic-extraction` increment using
[the phase contract](reference/non-deterministic-extraction.md). Pin the selected
configuration's connection revision, model, JSON Schema, extraction instructions and inference limits.
Accept only strings and use `ai` with explicit Bedrock, Vercel Gateway or
OpenAI-compatible adapters and separate endpoint/authentication configuration; validate the result against the configured schema before success.
Keep the phase's configuration and submission/status/result APIs in Transform.
Version new contracts explicitly; do not add extraction fields to the v2 SQL
request or claim existing deployment support from this specification.

## Transactional JavaScript phase

Implement the capability map's `transactional-javascript` increment using
[its contract](reference/transactional-javascript.md). Select it through the
registered mapping's `engine` and the synchronous transaction route, never a
deploy-time flag. Resolve one enabled mapping per pair and engine. Verify the
script digest, run it in a fresh QuickJS (WASM) sandbox with memory and time
limits and no host functions, and serialize the mapping's own ids as GraphSON
`g:UUID` values; Persist validates against Lexicon and assigns hashed ids. For a
mapping that declares `output: { shape: "json", format: "json" }`, return its
object or array unchanged as `result` instead. Do not translate SQL, change
`spark-sql` validation or add Lexicon validation to this path.

## Transactional template phase

Implement template transactions using [their contract](reference/template-transactions.md):
`template` and `parameters` containers, checks in every request, no stored
templates, the renderer shared with `engine: "nunjucks"`.

Keep `engine: "nunjucks"` per [its contract](reference/transactional-templates.md).
Accept exactly one `json` input and `output: { shape: "html", format: "html" }`
or `{ shape: "text", format: "text" }` (unescaped, for a subject line).
Reject unsafe expressions and template loading at registration and before each
render. Render the way Jigglypuff does (HTML autoescape, `throwOnUndefined`,
Transform's generic `currency`, `number`, `percent` and `date` filters, whose
currency, locale and pattern the template passes; the rule has no `filters`),
so an approved template renders the same bytes. Render in a worker thread with time, memory and output limits, and
name missing data in `MappingFailed`. It shares transactional activation with
`javascript` and `elephant` for a pair.

## Installation options

A product flow must run on a fresh install without hand-made IAM or SSM
changes. Read [installation options](reference/installation-options.md) when
a run writes into another product's bucket, or when transactions must be
enabled and one javascript version chosen. Use install parameter
`OutputS3WriteArns`: it grants the Glue role and the reporter access to the
listed locations, and when set, the run API rejects other output locations
before the run starts. Use `TransactionsEnabled` to enable transactions, with
the SSM runtime value still overriding it. Choose the active version by
registering with `"activate": true`. Keep every default identical to the
previous behaviour, and make new checks opt-in or warnings. Never make the
newest version win implicitly, and prove the unchanged default with a test.

## Per-county Elephant options

Read [per-county options](reference/county-options.md) before adding a county
option, changing the elephant-cli pin or switching a county on. Options live in
the SSM parameter `/<stack>/elephant/county-options`, keyed by the mapping's
exact `from`, off when missing. `sourceDocuments` adds `--embed-captures` and
`--decode-source-documents` and means one full county republish. Pin
elephant-cli `build-e54ada1` or newer so table parts stay under 1 GiB.

## Glue concurrency and Step Functions tasks

Production hits the Glue concurrency limit: over 30 days, 178 runs failed
with `Glue.ConcurrentRunsExceededException` against `maxConcurrentRuns` 25 on
`Transform-transform-pipeline` (prismteam-ai/transform#89). Keep these rules:

- Give every `GlueStartJobRun` task a `Retry` on
  `Glue.ConcurrentRunsExceededException` only: `IntervalSeconds` 30,
  `BackoffRate` 2, `MaxDelaySeconds` 180, `MaxAttempts` 8, `JitterStrategy`
  `FULL`. Assert this retry in tests.
- Never put the ECS RunTask `StartedBy` field in Step Functions task
  `Parameters`; it is not supported there. Tag tasks with `Group` instead
  (prismteam-ai/transform#90, #92).
- A failed Deploy install of a broken bundle rolls back cleanly. Wait for the
  fix to publish, then re-run the install.

## Record quality checks

Implement the capability map's `record-quality-checks` increment using
[its contract](reference/record-quality-checks.md). Checks are generic,
declarative and pinned with the mapping version: a stage, a declared dataset,
a subject id, optional `when` scoping, `warn`/`reject` severity and rules from a
fixed list. Quarantine rejected records and dependent edges, keep warned records,
report per-check counts in `_metadata.json`, alert above thresholds and never
record failing values. Keep definition-derived validation failing the run, and do
not add source-specific checks or free-form predicates to the engine.

## Human certification

Implement the capability map's `human-certification` increment using
[its contract](reference/certification.md). Keep these rules:

- Never call a review tool from Transform: return `message` on the `HELD`
  result that created the hold (and on GET hold); the calling System flow passes
  it to Connect and posts Connect's answer back to `answer_path`. Publish no
  events.
- Key holds and links by certification id; match exactly after normalization;
  hold anything unmatched without creating a record; never ask one occurrence
  twice, and stop identifier-wide links once distinct occurrences share it.
- Take explicit answers (`suggestion` or `record_id`), apply them idempotently
  (save, link, mark resolved), finish interrupted answers from a sparse index,
  never overwrite an existing link, and reopen rejections only through the
  admin route.
- Keep every source-specific rule in the domain's configuration repository.

Silvally owns concrete certifications, their question/answer mappings and tests.

## Companion products and output

Load [Lexicon](../build-lexicon-product/SKILL.md) for language definition and
mapping publication and [Persist](../build-persist-service/SKILL.md) only for requested
graph loading. Keep their deployment details outside this general product spec.

Return the resolved pair/mapping (with engine) or extraction configuration/model/schema,
definitions/formats and graph role bindings when
applicable, implementation/migration changes, publication/deployment status and
verification evidence. Mark unsupported deployment capabilities explicitly.
For from-scratch work, include the actual toolchain, acceptance evidence and
synthesis result. Continue through the agreed build stage and checks; a prose specification
alone is not completion. Require live evidence before claiming AWS readiness.

## Configuration bundles

Read [the shared configuration-bundle contract](../build-product-deployer/reference/configuration-bundles.md) when this work involves configuration bundles.
Own mapping registration, replay/conflict and read-back semantics; keep shared installer execution in Deploy.

## Configuration provenance

Follow [configuration provenance: repo-linked Deploy installs](../guide-product-work/reference/configuration-provenance.md).
Put every new Transform configuration write route behind the gate in `src/shared/provenance-gate.ts` and `src/shared/provenance.ts`, called from each `src/lambdas/register-*` handler:
read the three headers, store and return `provenance`, and honor
`ConfigurationProvenance` (`Disabled` default, `Warn`, `Enabled` answering
400 `PROVENANCE_REQUIRED` with nothing written). Test all three modes, keep
the default unchanged and list the route in the PR's Compatibility section.
