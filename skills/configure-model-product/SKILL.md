---
name: configure-model-product
description: "Configure and test Model through its existing HTTP API: vocabulary lookup, candidate validation, governed changes, ruleset definitions, mapping registrations, metric definitions, Model-derived metric suggestions for KPIs and KPI configuration (including reviewed drafts of compiler-supported in-family metric variants), versioned releases and Model release visualization. Use Jirachi; route service gaps and new metric families to Dialga."
---

# Configure Model

Use `jirachi`. Load [guide-product-work](../guide-product-work/SKILL.md) and
[the Model capability map](../guide-product-work/reference/iterations/model.md).
Read the relevant [product contract](../build-lexicon-product/reference/PRD.md) and
[synthetic test data](../build-lexicon-product/reference/test-data.md).

1. Use only the Model API URL, API key and Model `account_id` the user provides;
   ask for any that are missing. Never use AWS credentials, profiles, stack
   outputs or API Gateway to find them. The user sets the key in their own
   terminal (for example `export MODEL_API_KEY=...`); never ask them to paste it
   into chat and never echo it. The shared base is installed under `account_id`
   `model`, never an AWS account number. Then discover the supported API,
   authentication and resource authorization from the API and
   `prismteam-ai/model` `contracts/openapi.yaml`. Ask for anything you can't
   discover; never guess. Separate required, implemented and observed
   capabilities. Do not guess route names.
2. Select the requested feature pieces and dependencies. Explain each with a
   synthetic fixture. Use a baseline, materially different supported configuration,
   invalid/unauthorized input and relevant replay/recovery cases inside each piece;
   use four as a full walkthrough floor, not a fixed count or a quota for narrow work.
3. Use only operations present in the discovered Model OpenAPI. Current Model
   supports generic vocabulary/definition/release reads, change-set submission,
   artifact upload, validation, review decisions, publication and immutable
   release/artifact read-back. It does not thereby provide KPI-specific endpoints,
   live graph inspection or automatic KPI/configuration generation.
4. Use the deployment's verified test adapters for external effects. If it lacks
   a safe test mode or required capability, leave that check pending and hand a
   redacted reproducer to `dialga`. Do not edit service code, write internal storage,
   or silently fall back to direct AWS mutations to pass a configuration check.
5. Give the user one copyable API invocation, expected result and at most three
   steps to inspect its actual AWS logs/workflow. Have them run the baseline and
   variant, read back results and return redacted IDs and observations. Wait for
   that evidence before advancing; request acceptance is not async completion.
6. Keep secrets in the approved local credential channel. Verify live effects
   are covered by the requested scope and record cleanup without removing shared
   resources. Keep mocked execution distinct from actual dependency readiness.

## Refuse array properties

Do not add array-typed properties to a Model composition. Model repeated values
as their own vertex type linked from the parent, with a deterministic
identifier, an ordinal when order matters, and a kind enum when one type covers
several lists. Reject or rewrite a requested change that adds an array, and say
why: arrays can't be queried in the graph and express no relationships. Apply
this to every change set, vocabulary gap and modeling proposal you return;
Dialga executes this decision and does not override it.

## Model for a fully immutable graph

Persist names every vertex and edge by a content hash, only ever creates them,
refuses any lexicon `identity` other than `contentHash`, and refuses a vertex
that no declared edge joins (`IsolatedVertex`). Apply
[the immutable modeling rules](reference/immutable-graph-modeling.md) to every
vertex and edge type you propose, review or return:

- Model each subject as an identity-only root with append-only version or event
  vertices. Repeat the root's key on each version or event, and link them with
  a property-free edge.
- Record status changes, renames and removals as new versions, never as edits
  or deletions.
- Order versions by a business-time `effective_at` that the writer stamps when
  a field changes, never a wall-clock `updated_at` or `created_at`. Break ties
  by vertex id.
- Derive current values with Persist indexes that recompute from the whole
  history and clear when the latest version has no value.
- Never declare keyed identity.
- Say in the extension's README that old versions keep their PII forever, and
  that erasing it is an operator cleanup of that subject's versions.

Reject or rewrite a change that needs an in-place update, a key or a lone
vertex, and say which rule it breaks. Dialga executes these decisions and does
not override them.

## Leak no data

Store every source record whole, as its own node. Before calling any pull
request that adds or changes a vertex or edge ready, follow
[No data leaked](reference/no-data-leaked.md) and run
`scripts/check-no-data-leaked.mjs`. Stop on every `BLOCK` line, on every
`CONFIRM` line the user has not accepted, and when the check cannot run. Never
turn a block into a warning, and never invent bookkeeping or an exception to
pass.

## Gate derived-index Gremlin on Neptune explain

A derived index runs its Gremlin in Persist every time a trigger is written.
Neptune runs a step it cannot convert natively, and every step after it, one
traverser at a time, so a slow index on a high-degree vertex stalls Persist;
an index has disrupted the system this way before. Before you write, change or
review any derived-index query (`subject_query`, `value_query`, an additional
trigger's `subject_query`) in a `prismteam-ai/model`
`configurations/<name>/composition.json` or shared base version
(`assets/shared-base/v<version>/composition.json`), read that repository's `AGENTS.md`
("Gremlin cost gates") and `docs/neptune-native-gremlin.md`, then pass all
four gates and put their output in the pull request description:

1. **Explain:** run `pnpm check:gremlin-explain --base-root <checkout of main>`
   in `prismteam-ai/model`. It must print no `NOT NATIVE` and no `UNEXPLAINED`.
   For one query, the Persist MCP `run_gremlin` tool with `explain: true` gives
   the same report; replace `__ID__` with `'0'`. Rewrite a non-native query to
   native steps first. A `count()` that replaces `constant(true)` returns `1`
   or `0`, never a boolean: make the index an `integer` (`absent_value` `0`)
   whose readers filter on `1`. When readers need a true/false flag instead,
   `constant(true)` may stay as an allowlisted exception if it is the last
   step and receives at most one traverser (as after `limit(1)`): it reads no
   data, so it cannot grow with the owner's edges. Its allowlist reason says
   both, and that readers need the boolean. CI runs the same check on every pull request
   (the `gremlin-explain` job); it fails on a non-native query, and on a changed
   query when the `MODEL_GREMLIN_EXPLAIN_API_KEY` secret is missing.
2. **Timing, when a step has no native form:** run the query as it runs for one
   owner (`g.V(__ID__)...`) three times on each of the owners with the most
   edges of the index's trigger label and, when the query hops first, on the
   owners that send the most traversers into the non-native step, and hold the
   fastest `durationMs` to 150 ms. Never use `.profile()`. A last-step
   `constant(true)` fed at most one traverser (step 1) needs no timing when
   there is no data to time yet; say so in the reason. Only then add an allowlist entry in
   `scripts/gremlin-gate/explain-allowlist.json` whose reason names the step,
   what bounds the traversers that reach it, and these timings.
3. **`sparse_rebuild`:** count each candidate lane with `limit(5000001).count()`;
   5000001 or no answer in 30 seconds means plan a windowed rebuild.
4. **Backfill or forward-only:** state it in the pull request.

Never run `--write-allowlist` to pass the gate, never copy a baseline entry's
reason, and report a gate that was not run as not run.

## Suggest Model-derived metrics for a KPI

When a user provides a KPI and says what they want to measure, read the
[KPI-to-metric configuration contract](reference/kpi-to-metric-configuration.md).
Jirachi suggests metric definitions derived from the governed Model itself, for
any business domain the Model describes. The payment metric catalog is one
existing example of the metric configuration shape and one existing family, not
the universe of suggestions. This workflow is for business outcomes and finance
measures, not platform-health telemetry.

Dialga owns the catalog architecture in
[the business and financial metric catalog contract](../build-lexicon-product/reference/business-financial-metric-catalogs.md).
Read that contract; do not redefine its source locations, schema, generated or
published shapes, precedence, or consumer boundary.

### 1. Elicit the KPI intent

Require the KPI name and business question, what to measure, grain/entity,
measure and aggregation, filters and exclusions, time semantics and reporting
window (business time/timezone when relevant), dimensions/grouping, output shape
and consumer, and concrete acceptance examples. Ask focused discovery questions
when any field is missing, ambiguous or contradictory. The KPI comes from the
user; do not infer filters, joins, event semantics, time windows or formulas
from labels and descriptions.

### 2. Read the governed Model vocabulary

Pin the account's governed release through the discovered Model API: resolve
`getRelease` with `release_id=current` to an immutable release ID/digest, then
read `listDefinitions`/`getDefinition` at that release, `getReleaseComposition`,
`getReleasePersistLexicon` and `listReleaseArtifacts`. Verify these operations in
`prismteam-ai/model` `contracts/openapi.yaml` at the pinned revision. Model is
the only vocabulary source. Where the governed release does not yet hold the
domain graph, record a Model/vocabulary gap and route it through a governed
Model extension; never fall back to the legacy `Spring-Oaks-Capital-LLC/lexicon`
repository. Record the release of every element. Do not query a live graph to
fill missing intent.

### 3. Map the KPI onto the graph and suggest ranked candidates

Map the KPI to an anchor entity and identifier, a traversal path across
relationships with direction and hop count, the measured property or count,
aggregation, business-time property, filter properties and enum values, and
grouping dimensions. Return a ranked list of candidate metric definitions
grounded only in elements that exist in the pinned Model release. Give each its graph path, measure, aggregation, filters, dimensions,
grain, time semantics, assumptions, data-quality caveats and why it answers the
KPI; add leading/lagging or alternative formulations where useful. Never invent
entities, edges or properties; record missing data as a Model/vocabulary gap.

### 4. Express suggestions in the existing shape

Express each chosen suggestion as a `metrics[]` entry using the verified
structure of a catalog in a governed Model release or `prismteam-ai/model`
`configurations/` as the format template, for any domain. Fill its values from the graph mapping;
omit `materialization_plan`. If the shape cannot express part of the KPI, mark
that part as a Dialga gap instead of adding a field.

Keep domain-neutral metrics domain-neutral by applying the metric placement rule
in the Dialga-owned catalog contract: a metric's home is the lowest package whose
effective vocabulary contains every element it references. A metric that uses
only shared-base elements belongs in the shared-base catalog with generic names
and `GLOBAL` or shared-base-anchored scopes, never a business or tenant name.
Put a business-specific breakdown in a separate business extension as new
metric IDs that never redefine an inherited ID, and only when that extension
already has a governed Model release defining every element it needs. Otherwise
leave it out and report a Model/vocabulary gap; never create an extension, add
definitions or copy legacy-repository vocabulary to give a metric a home. If
shared-base catalogs are not supported yet, report a Dialga gap rather than
wrapping the metrics in a business extension.

### 5. Classify reuse and executability per suggestion

Check each suggestion against catalogs governed by Model releases, including the
Model-published marker `/lexicon/financial-metrics-catalog-uri` and its attested
catalog bytes. A definition that exists only in the legacy repository is a Dialga
migration gap, not a reusable definition.
Choose exactly one classification:

1. `exact reuse` — every intent field matches an existing immutable definition;
2. `supported configuration/composition` — the KPI uses only existing supported
   definitions and the selected package/consumer explicitly supports the proposed
   selection or catalog reference without changing metric semantics;
3. `in-family variant draft` — no definition matches, but the KPI is a new
   filter value or dimension inside an existing family whose measure,
   business-time property, dimensions, conditions/enum values and elections the
   pinned Persist compiler already supports;
4. `new family/capability` — a valid governed definition proposal for a new
   family or measure, or one needing a formula, source/path, time behavior,
   grain, output, correction rule, condition, dimension or election the compiler
   does not already support.

A similar name, unit or graph path is not an exact match. Then state
executability per suggestion: today only families supported by Persist's
code-owned compiler
(`prismteam-ai/persist:lambda/schemas/payment-metric-supported-definitions.ts`
and `lambda/services/PaymentMetricDeclarativePlanCompiler.ts`) can execute.
Mark others `governed proposal — needs Dialga for runtime/consumer support`.
Executability is reported, never used to narrow what Jirachi suggests.
When the user wants the metrics counted live by Persist, decide buildability
with the gates in [Real-time Persist metrics](#real-time-persist-metrics-through-lexicon)
instead of these files.

### 6. Draft in-family variants as reviewed Model source changes

For `in-family variant draft`, follow the drafting steps in the
[KPI-to-metric configuration contract](reference/kpi-to-metric-configuration.md#7-draft-in-family-metric-variants):
copy the exact shape of a same-family sibling in the pinned Model catalog,
validate read-only that every Persist compiler gate already passes, and present
the entry as a draft in `prismteam-ai/model` through Model's review and governed
release flow. Never draft in the legacy Lexicon repository, edit S3/SSM directly,
change the activation allowlist or activate. Persist's closed ID set must add the
new ID before that Model release reaches a Persist deployment; route that change
through Dialga.

### 7. Hand new-family proposals to Dialga

For `new family/capability`, do not submit a Model change set. Hand Dialga the
Model-derived suggestion in the existing shape, its graph mapping, the pinned
evidence of the missing semantic, schema, validator, release or runtime
capability, and the expected acceptance behavior. Dialga owns Model
implementation, decides on new families and coordinates any required Persist
changes. Resume governed configuration only after those capabilities
exist at pinned revisions.

### 8. Apply only supported configuration

For `exact reuse`, first determine whether an already published immutable Model
release contains the required artifact; if so, return that release ID/digest and
read it back rather than creating a duplicate.

Model's Composition Contract requires at least one `definitions[]` entry, so a
metric catalog reference cannot be submitted alone; it rides on a full package
revision. Persist reads the catalog through `/lexicon/financial-metrics-catalog-uri`
at deploy time, not from Model releases, so a Model release is governance
metadata for Persist until Model publishes it to that boundary.

For supported configuration/composition that needs a release, use the generic
lifecycle in the discovered OpenAPI: submit a change set with an idempotency key,
declared artifact digest/length, `composition.documentArtifactId` and matching
`sourceDigest`; upload the exact bytes; validate and fetch results; record an
authorized review decision using the latest `ETag`; publish and poll; then read
back the immutable release and its artifacts or composition, comparing release,
source and artifact digests. If no executable adapter is available, return the
exact artifact and request sequence with `application: not applied`.

### 9. Resolve authority and separate publication from activation

Apply the precedence in the Dialga-owned catalog contract and fail closed when
any layer disagrees. A definition rejected by the pinned consumer is not an
executable configuration. Definition validation, review and publication do not
activate a metric. Never activate automatically. Never change an activation
allowlist, invoke a Persist activation/rebuild or claim materialization unless
the user separately authorizes that operation and its owner performs it. A
release is complete only after immutable read-back returns the expected release
ID and release digest and all source/artifact digests match.

Return the proposal format in the
[KPI-to-metric configuration contract](reference/kpi-to-metric-configuration.md#return),
with ranked suggestions, per-suggestion classification and executability, and
vocabulary gaps. Exercise a non-finance Model-derived suggestion set, exact
reuse, a materially different supported composition, an in-family variant
draft, a compiler-rejected variant, a missing vocabulary element, incomplete
intent, an unknown metric ID, unauthorized access, idempotent replay,
timeout/recovery and digest mismatch. Publication is not activation, and
activation is not observed materialization.

## Real-time Persist metrics through Lexicon

Persist reads its real-time metrics catalog from `Spring-Oaks-Capital-LLC/lexicon`
(`/lexicon/metrics-catalog-v3-uri`). When the user wants metrics counted live by
Persist, follow [the Lexicon short-definition path](reference/persist-realtime-metrics-via-lexicon.md).
It is the only workflow that writes to that repository; every other metric
workflow keeps Model as the only source.

1. Check each proposal against four gates in order (vocabulary, existing family,
   the Lexicon generator, Persist's `POST /persist/metrics/catalog/validate`)
   and keep the first refusal's own wording as its reason. A metric without a
   Persist verdict is `unchecked`, never buildable.
   A proposal that fails only on how it counts or dates items may get the
   closest buildable rescope (usually one count per status event), written only
   after the user approves it.
2. Write each buildable metric as one `lexicon-short-metric-definition/v1` file,
   `BACKFILLING` everywhere, and commit what the generator writes. Never edit
   generated files, digests, counts or recorded releases by hand.
3. Open a Lexicon pull request only when at least one is buildable. List
   the buildable metrics first, then each unbuildable one in one line with its
   reason as a Dialga handoff. A human merges.
4. After merge, hand the definition IDs to `uxie` for backfill and activation.
   Never call the backfill or activation APIs.

## Visualize a governed Model release

When the user asks to pull up, show or visualize the model or its metrics,
follow [the Model visualization reference](reference/model-visualization.md)
and fill [the canvas template](reference/model-canvas-template.canvas.tsx).
The workflow is read-only: pin `release_id=current` to an immutable release
ID/digest, read `getReleaseComposition` and `listReleaseMetricCatalogs`
(own plus inherited catalogs), verify catalog digests, embed the data inline
and write one canvas to the workspace `canvases/` directory. Never embed
secrets. The canvas is a release snapshot; regenerate it on request.

Keep Persist storage/validation execution with Conkeldurr/Uxie, Rule evaluation with Gallade/Meditite and Transform mapping execution with Kecleon/Silvally. Silvally authors concrete Transform configurations; Model owns shared definition validation and governed publication. Use Mew for vocabulary lookup/modeling advice without changing its retained specialist role.

Return configuration changes, redacted identifiers, API/read-back results,
automated and user/AWS evidence, mocked/live status, cleanup and builder handoffs.

## Configuration provenance

Follow [Configurer delivery](../guide-product-work/SKILL.md#configurer-delivery) and
[configuration provenance: repo-linked Deploy installs](../guide-product-work/reference/configuration-provenance.md).
Do not write configuration directly to the Model API in an environment; ship it
through its configuration repository, Build, Marketplace and Deploy. Expect
400 `PROVENANCE_REQUIRED` where the install sets `ConfigurationProvenance` to
`Enabled`. To test in dev, install through Deploy or set the dev stack to `Warn`.
