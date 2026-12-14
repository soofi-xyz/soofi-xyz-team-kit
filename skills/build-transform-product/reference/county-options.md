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

`recordMappedWork` (transform#121) publishes every field the county's script reads with
`map` as a `work` record (`stage: mapped`) linked to its entity and `source_document`.

## Selector sets and the per-page strip

Transform serves the strip that System's `county-strip` flow drives
(prismteam-ai/transform#122; flow rules in Celebi's
[county flows](../../configure-system-product/reference/county-flows.md)). Each route is on
both the IAM API and the shared-key API.

| Route | Body | Answer |
| --- | --- | --- |
| `POST /transform/selector-sets` | `{jobId?, county, parcelsUri, contentType: text/html \| application/json, sampleSize? (3–2000, default 200), threshold? (HTML default 0.9; JSON only 1), timeoutMinutes?}` | `202 {jobId, status, replayed}`; same `jobId` with other inputs `409` |
| `GET /transform/selector-sets/{job_id}` | | `{jobId, county, status: RUNNING\|SUCCEEDED\|FAILED, version, result, error}` |
| `POST /transform/selector-sets/{job_id}/activate` | `{version?}` (default: the job's) | `{county, contentType, version, previous}`; rollback = activate an earlier stored version |
| `POST /transform/strips` | `{county, parcel: {county, zip}, version?}` (or `contentType` for the active version) | `{county, version, zip, pages: [{name, fingerprint, units, kept, stripped, outputUri}], skipped}` |

- **Learning job**: the `<stack>-selector-set` state machine on the elephant-package Fargate
  task (`RUN_KIND=selector-set`) samples `sampleSize` parcels spread across `parcelsUri`,
  reads each zip's pages from its `captures.json`, runs elephant-cli `learn-selectors` on the
  pages of `contentType` and stores `selector-sets/<county>/ss-<sha256 prefix>.json` once.
- **Active version**: one SSM parameter per county and content type,
  `/<stack>/elephant/selector-sets/<county>/<html|json>`, read with the same 60 s cache as
  the county options. Only the selector-sets API may `ssm:PutParameter` there.
- **Strip**: RunTransactionFunction runs elephant-cli `units --selectors` on each page of the
  set's content type and writes `runs/strips/<county>/<version>/pages/<sha256 of the page
  bytes>.json` (`extracted`, `retained`, the version): paths only, never the page. It answers
  within 25 s (else a retryable `503 StripTimeout`); a broken or oversized zip is
  `422 BadParcel`; another county's line is skipped.
- **`stripWork`**: before `package --embed-captures`, Transform looks up each embedded page
  by the county's active version for its content type and the page's sha256, wraps the
  county handler and writes the `extracted` and `retained` `work` records, each linked by
  `work_has_source_document`. It also links the page from the parcel's request so
  `source_http_request_has_source_document` stays. A page with no result is skipped and
  logged, never stripped inline. A strip itself publishes nothing; the work reaches Atlas
  only through the county's republish.

### elephant-cli `units` and `learn-selectors`

elephant-xyz/elephant-cli#279 (branch `v2`) names every piece of a page, a source unit, by
one path ([`docs/source-units.md`](https://github.com/elephant-xyz/elephant-cli/blob/v2/docs/source-units.md)):

- HTML: an absolute XPath with every step indexed, e.g.
  `/html[1]/body[1]/table[1]/tbody[1]/tr[2]/td[2]/text()[1]`.
- JSON: a JSONPath from the root, e.g. `$.owners[0].name`.
- `units <page> [--selectors set.json]` lists every unit of one page and whether it is kept
  or stripped; `learn-selectors <samples>... --output-json set.json` learns a county's
  boilerplate: a part (path and value) seen identically on at least the threshold share of
  samples (HTML 0.9, JSON every sample).
- Strip and mapping must write the same path for the same unit, so use the shared
  `assets/units.js` (`require('units')` in county scripts); never build paths another way.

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
