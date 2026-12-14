# Per-county Elephant options

How Transform switches county features on per county without a deploy
(prismteam-ai/transform#120, #121, #122; `src/shared/county-options.ts`). Read it before
adding a county option, changing the elephant-cli pin, or switching a county on. The
republish and publish rules the switch triggers are in Oracle's
[System county publish](../../use-oracle/reference/system-county-publish.md).

## The parameter

- One optional SSM String parameter, `/<stack>/elephant/county-options`
  (`/Transform/elephant/county-options` in us-east-2), separate from the transaction runtime
  configuration, which the `TransactionsRuntimeConfig` install parameter freezes:

  ```json
  { "counties": { "county-archive-denton-tx": { "sourceDocuments": true, "stripWork": true } } }
  ```

- Keyed by the county's archive language, the exact `from` of its transactional mapping.
  A county converted through `county-archive-<county>-bulk` needs that key; the plain
  `county-archive-<county>` entry does not cover it. Other languages (mortgage, meet, …)
  get the defaults without an SSM read.
- Missing parameter or county: every option off, elephant-cli arguments exactly as before.
- Unknown fields, or `recordMappedWork` without `sourceDocuments`, fail the county's
  transactions with a 500; never ignore a bad document silently.
- Cached 60 s per container; on SSM throttling it keeps the last value.
- Grant `ssm:GetParameter` on that one parameter only. Add a later option as one more
  optional boolean in the county entry, defaulting to off.

## The options

| Option | Needs | Transform passes |
| --- | --- | --- |
| `sourceDocuments` | every parcel has a `source_http_request` (elephant-cli rejects one without) | `package --embed-captures` (Lambda route and Fargate package task) and `export-tables --decode-source-documents` |
| `stripWork` | `sourceDocuments`; a `county-strip` run activated for the content type | wraps the county handler to write each stripped page's `extracted` and `retained` `work`, linked by `work_has_source_document`; a page with no strip result is skipped and logged |
| `recordMappedWork` | `sourceDocuments` (enforced) | `package --record-work` |

Turning `sourceDocuments` on changes every property archive, so it means one full county
republish; set `stripWork` (and `recordMappedWork`) before that run so one republish
carries everything. Switching a county on is configuration: ask before writing the
parameter and leave it to the operator or Silvally.

## elephant-cli pin

- Pin `build-e54ada1a6e5f15edf4f85618f3469d3892f248b9` or newer (transform#123). Older builds can
  write `export-tables` parts above `part_size_bytes` (1 GiB) and Persist refuses them
  (elephant-cli#283).
- Keep one build in Transform (`config/elephant-cli.json` and the vendored tarball) and
  the `county-package` image (county-pipeline-configuration `elephant-cli.json`); move them
  together. Atlas `validate` pins its own build in `validate.yml`, which must stay at
  `build-b0647e9` or newer once a split root is on main; propose moving it to the same build
  through an Atlas PR. Check each tarball's SHA-256 against the release `SHA256SUMS`.
- Hash, validate and export one county with one build.

## Tests

Cover off/missing (arguments unchanged), each option on, the refused combinations, the
60 s cache and throttle fallback, both package paths, and a real-CLI run where an embedded
page becomes a `source_document` linked to its request and a parcel without a request is
rejected.
