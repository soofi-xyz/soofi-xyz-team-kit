---
name: configure-transform-product
description: "Configure provider connections and structured extraction (including Vercel AI Gateway), and author and verify language-pair mappings for an existing Transform engine, including formats, SQL, single-transaction mappings, record-level quality checks, typed outputs and graph identities. Use Silvally; use Kecleon for engine changes."
---

Use [the Transform capability map](../guide-product-work/reference/iterations/transform.md). Derive the feature pieces from scope and dependencies, then apply the work below within each piece; require a user-run configuration, AWS inspection and feedback before starting the next implementation piece.

# Configure Transform

Use `silvally`. Follow [guide-product-work](../guide-product-work/SKILL.md).
Read the relevant references in [build-transform-product](../build-transform-product/SKILL.md):
`languages-and-mappings.md`, `formats-and-execution.md`, `graph-mappings.md`
when applicable, and `operations-and-verification.md`. Use
[configuration-api.md](reference/configuration-api.md) and
[`scripts/transform_api.py`](scripts/transform_api.py) for every registration
and run supported by their discovered contract.

For non-deterministic extraction, read
[the extraction phase](../build-transform-product/reference/non-deterministic-extraction.md).
Read [connection and Vercel examples](reference/extraction-connections.md).
Verify the deployed configuration/run contract first; configure the versioned connection reference, model,
instructions and output JSON Schema as one immutable revision. Supply string
input and verify the returned JSON and source-grounded facts. Keep the SQL steps
below scoped to SQL mappings. Route missing extraction API/helper/runtime support
to Kecleon, and preserve Silvally's existing readiness gates.

To keep incomplete or unusable source records out of a mapping's output while
writing every valid record, add declarative `checks` to the mapping. Read
[authoring record quality checks](reference/record-quality-checks.md) and the
[engine contract](../build-transform-product/reference/record-quality-checks.md).
Verify the deployment accepts `checks` first; do not filter such records in SQL
or by making Lexicon properties `required`.

When a caller cannot match an entity with certainty and a person must decide,
register a **certification** and the mappings that turn its `message` into a
review task and the task back into an answer. Read
[certification configuration](reference/certifications.md) and the
[engine contract](../build-transform-product/reference/certification.md).

For one small transaction per run, with graph output for Persist or `json`
output for a caller delivering to another system, author a `javascript` mapping
instead of SQL. Read
[JavaScript mapping authoring](reference/javascript-mappings.md) and the
[engine contract](../build-transform-product/reference/transactional-javascript.md).
Verify the deployment accepts `engine: "javascript"` and serves the transaction
route first. Write a pure `transform(inputs)` that returns `{vertices, edges}`
with stable mapping-produced ids (for a vertex another writer owns, Persist's
ingest id: see `silvally`), build it to one `mapping.js`, pin its sha256,
test the built script against independent expectations (and against the pair's
`spark-sql` fixtures when one exists), then validate, register, read back and run
one transaction. Do not translate SQL, re-implement Lexicon validation or apply
Neptune CSV escaping. Keep the SQL steps below scoped to SQL mappings.

For one synchronous property/county packaging transaction into a packed Elephant
Merkle-DAG CAR archive (`property.car`, `hashed.zip`, `hash-results.csv` in S3),
author an `elephant` mapping (`engine: "elephant"`, `module.path: "handler.js"`,
`output: { shape: "merkle-dag", format: "elephant-car", options: { dataGroup } }`).
Read [Elephant mapping authoring](reference/elephant-mappings.md). Verify the
deployment accepts `engine: "elephant"` and serves `POST /transform/transactions`
first; route missing support or offline Lexicon schema-cache refreshes to
Kecleon. Support either a single required `zip` S3 input or structured `parcel`
+ `address` + capture inputs. Write `handler.js` for the strict offline QuickJS
sandbox (`cheerio`, `node:crypto`, `node:path` only; no network or `node:fs`;
do not overwrite reserved Seed outputs `address`, `parcel`, or
`address_has_parcel`), pin `module.sha256`, validate, register (with
`"activate": true` when multiple transactional versions exist for the pair),
read back digests, and verify the returned `propertyCid`, `rootCid`, S3
artifacts, and idempotent replay.

To render a message template to HTML or plain text per transaction, send a
template transaction: `contractVersion: 4` with `template` (engine, output,
source) and `parameters` as separate containers, and no mapping per template.
Read [template transactions](reference/template-transactions.md). Templates
stay with their owner, never in a Transform configuration.

To maintain an existing registered template, author a `nunjucks`
mapping (`engine: "nunjucks"`, one `json` input, `module.path: "template.njk"`,
`output: { shape: "html", format: "html" }`, or `{ shape: "text", format:
"text" }` for plain text such as a subject line). Read
[template mapping authoring](reference/template-mappings.md). Verify the
deployment accepts `engine: "nunjucks"` first and hand missing support to
Kecleon. Register one mapping per template: each language, and any subject
built from data (a `text` mapping), is its own mapping. Formats are Transform's
filters with the currency, locale and pattern written in the template
(`{{ balance | currency("USD", "en-US") }}`); the rule has no `filters`.
Commit the approved template byte-for-byte, test it with your own data against independent expectations and,
for a Jigglypuff template, byte-for-byte parity with Jigglypuff's renderer,
then validate, register (with `"activate": true` when the pair has several
transactional versions), read back digests, run one transaction and replay it.

When a run's output goes to another product's bucket, the install must list
that location in `OutputS3WriteArns`. Otherwise, on an install that sets the
parameter, the run is rejected before it starts. Ask the installer to set the
parameter. Never add IAM or SSM changes by hand. When a Spark mapping needs a
credential, read it from the `source_secret_parameters` view. Have callers send
the reference in the v2 run's `secretParameters`, under the install's
`RunCredentialPathPrefix`. Never put the value in a staged input file or in the
mapping. See
[installation options](../build-transform-product/reference/installation-options.md).

1. Discover the existing engine, source/target definitions, mapping and publication
   mechanism. Call Transform at `https://<shared domain>/transform` with the
   shared `x-api-key` the person exports as `PRISM_API_KEY` (never SigV4, SSM
   or stack outputs) and list registered versions through the API. Distinguish
   a requested mapping change from an engine defect.
2. Explain a small source/target example. Establish expected values independently
   of generated SQL. Include missing/null values, wrong types and graph references
   when applicable.
3. Author a versioned directional SQL mapping using the existing contract. Keep
   formats, delimiters, sheets and output shape in the mapping. Requests name
   `from`, `to`, S3 locations and optional cost ceiling; do not invent a separate
   Translate registry or inline JSON preview API.
4. Validate definition-derived types, declared graph roles, stable IDs and edge
   endpoints. Publish through the configuration bundle repository: validate on
   the pull request; its merge publishes the bundle and Deploy's subscription
   registers it. Then get the version and confirm its file digests. A direct
   register through the API is for testing on your own dev/test stack only. Never write mappings to S3 or
   SSM directly. Registered versions are immutable; publish every change as a
   new version and do not mutate a moving alias underneath an admitted execution.
5. For each implementation iteration, guide the person through its fixture/dev
   run (start the run, poll its status, approve the cost only when it is
   `AWAITING_APPROVAL` and the person approves), output-manifest inspection and
   correlated AWS logs. For a test-only
   request, use existing authorized configurations without editing or publishing.
   Compare fields, counts, types and failure cases. Report configuration validity,
   publication and actual execution separately.
6. For test-only requests, return defects without editing mappings. For an
   authorized mapping fix, preserve the independent test expectation. Route
   unsupported engine behavior to `kecleon` with reproducible evidence.

Return pair/mapping versions, diff, field-level results, output pointers,
measured cost where available, human observations and outstanding defects.

## Production failures

- Treat runs failing with `Glue.ConcurrentRunsExceededException` as the Glue
  concurrency limit (`maxConcurrentRuns` 25 on `Transform-transform-pipeline`),
  not a mapping defect. Every `GlueStartJobRun` task retries it (30 s, backoff 2,
  max delay 180 s, 8 attempts, `FULL` jitter; prismteam-ai/transform#89). If
  runs still fail with it, hand the run ids to `kecleon`.
- A failed Deploy install of a broken bundle rolls back cleanly. Wait for the
  fix to publish, then re-run the install.

## Configuration bundles

Read [the shared configuration-bundle contract](../build-product-deployer/reference/configuration-bundles.md) when this work involves configuration bundles.
Author pinned mapping payloads under existing validation gates; installer success does not establish mapping readiness.

## Configuration provenance

Follow [Configurer delivery](../guide-product-work/SKILL.md#configurer-delivery) and
[configuration provenance: repo-linked Deploy installs](../guide-product-work/reference/configuration-provenance.md).
Do not write configuration directly to the Transform API in an environment; ship it
through its configuration repository, Build, Marketplace and Deploy. Expect
400 `PROVENANCE_REQUIRED` where the install sets `ConfigurationProvenance` to
`Enabled`. To test in dev, install through Deploy or set the dev stack to `Warn`.
