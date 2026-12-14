# County flows: county-pipeline, county-strip, county-publish

Template rules from the county republish with source documents
(`prismteam-ai/county-pipeline-configuration`, `system/<flow>/README.md`). Read this before
changing, invoking or redriving one of these flows. Publication, Atlas PR and Persist rules
are in Oracle's [System county publish](../../use-oracle/reference/system-county-publish.md);
do not repeat them in a template or its README.

## county-pipeline: count source pages first

- The first steps are `StartSourcePages` (`POST /report/reports/county-source-files/refreshes`,
  an unbound shared-domain api step), `WaitSourcePages` (15 s) and `PollSourcePages`
  (`GET …/refreshes/{refreshId}`, at most 60 polls), then `ConcurrencyGiven` as before
  (county-pipeline-configuration#39). The output carries
  `sourcePages: {status: COUNTED | FAILED | UNKNOWN | NOT_STARTED, refreshId}`.
- Keep the count a report, not a gate: every outcome (report missing, refresh failed,
  polling failed, 60 polls) continues the run. Retry the start on `409 REFRESH_IN_PROGRESS`
  (5 attempts, 30 s doubling, at most 2 minutes apart); one refresh counts every county.
- Report replies have **no `data` envelope**: read `$.steps.StartSourcePages.output.refreshId`
  and `$.steps.PollSourcePages.output.status`. `.output.data.…` failed every run at its
  first step (#41). Before referencing a product's reply in JSONPath, read a real reply or
  the product's contract; never assume another product's envelope.
- System has no state that lists S3 or runs Athena: counting belongs to Report, not a
  System step.

## Batch item lists must be in System's region

A `Batch` (distributed Map) reads its `.jsonl` item list with an S3 ItemReader, which cannot
read a bucket in another region. A list in the prepare bucket (`elephant-oracle-prepare`,
us-east-1) fails the Map with `States.ItemReaderFailed` (Cobb's first `county-strip` run).
Pass a list in System's region, us-east-2: the county's split list,
`s3://<Transform data bucket>/runs/elephant-splits/<split id>/outputs/parcels.jsonl`, the
list `county-pipeline` ran (county-pipeline-configuration#47). The bucket must also be in the
install's `ReadableBuckets` ([secrets and buckets](secrets-and-buckets.md)).

## county-strip before the republish

`county-strip` strips the boilerplate (header, menu, footer) from every raw page of one
county before the county is republished (county-pipeline-configuration#40,
`system/county-strip/README.md` and `definition.json`; Transform API in
prismteam-ai/transform#122). Keep the flow name: the HTML Stripping report looks for it.

```text
StartLearn / PollLearn  POST /transform/selector-sets, GET …/{job_id}     elephant-cli learn-selectors on Fargate over sampled parcels' pages
Activate                POST /transform/selector-sets/{job_id}/activate  the version becomes the county's active set for that content type, no deploy
Strip (Batch)           POST /transform/strips, one item per parcel line  elephant-cli units with the run's version: per page extracted + retained paths
```

- Input: `{county, parcelsUri, contentType, sampleSize, threshold, concurrency?}`. Start it
  once per county and content type, with the content type the county's published captures
  hold (Oracle's reference, section 8). `parcelsUri` is the county's split list in us-east-2
  (previous section).
- Content type and threshold, as proven on 14 Dec: HTML (Cobb) `contentType: "text/html"`,
  `threshold: 0.9`; JSON (7 counties) `contentType: "application/json"`, `threshold: 1`.
  JSON accepts only 1: a JSON part is boilerplate only when every sample has the same value
  there. A JSON county can learn an empty set (Wake): every field is kept, which is correct,
  not a failure.
- The learning job samples `sampleSize` parcels spread across the list; neighbouring parcels
  share real values such as the city, which a sample of neighbours strips wrongly.
- Selector sets are immutable versions (`ss-<sha256 prefix>`, same set same version). The
  active set is per county **and** content type, so an HTML run and a JSON run never replace
  each other's set, and each strip sends its own run's `version`. Roll back by activating an
  earlier stored version (`POST …/{job_id}/activate` with `{version}`).
- Failures stop at a step a redrive runs again: `LEARN_START_FAILED`, `LEARN_POLL_FAILED`,
  `SELECTORS_NOT_LEARNED` (the job's reason, e.g. fewer than 3 pages),
  `SELECTORS_NOT_ACTIVATED`. A failed strip item fails the Batch and a redrive reruns only the
  failed items; a strip past 25 s answers a retryable `503 StripTimeout`. The learning job id
  is new per redrive, and a page result
  (`runs/strips/<county>/<version>/pages/<sha256 of the page bytes>.json`) is rewritten in
  place.
- It **publishes nothing** and opens no Atlas PR. Never add a Connect, Filebase or Atlas step
  to it. The pages' `work` records (`extracted` and `retained`, linked to their
  `source_document`) are published only by the county's republish (`county-pipeline`, then
  `county-publish`, then the Atlas PR) with Transform's `stripWork` county option on
  (Kecleon's [county options](../../build-transform-product/reference/county-options.md)).

## county-publish: idempotency keys

- Key every Connect transaction id on **each content root the step sends** plus
  `$$.Execution.RedriveCount`: archive `county-publish.<county>.archive.<root>.<redrive>`,
  tables `….tables.<tablesRoot>.<redrive>`, Atlas PR `….atlas-pr.<root>.<tablesRoot>.<redrive>`
  (#46). Keyed on `root` alone, a re-package that changed only `tables.car` was matched to
  the old upload and the old PR.
- Transform package run ids hash invocation, county and redrive count; a Transform run id
  cannot be reused, so a redrive packages again.
- A repeated Connect job request for a finished job now answers the new callback from the
  stored result (prismteam-ai/connect#65). Before it, a run that repeated an unchanged
  upload waited forever on its task token.
- Running executions keep their old definition: after a template fix installs, start new
  runs rather than redriving old ones.
- Optional input `mapping` (`{from, to}`, the county's own conversion mapping) lets
  Transform package up to 10 parcels with no output on its Fargate task (#43); the package
  request sends `timeout_minutes: 720` (#38).
- The Atlas step opens a **draft** PR. Never add a step that marks it ready or merges it.

## Verify

Run `check.mts` against System main, `aws stepfunctions validate-state-machine-definition` on
the compiled ASL and `npm test` in the configuration repository, then a mock-first run.
Record `sourcePages`, transaction ids and redrive counts in the evidence.
