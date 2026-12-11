---
name: county-permit-adapter
description: "Build a new county's permit-portal harvester as a vendor module for the permit-harvest service, by adapting the Accela template or writing a new vendor module, including source throughput checks and bulk-harvest vs runtime-retrieval decisions. Use when onboarding a county's permit portal, adding a permit vendor module, or debugging per-parcel permit harvest for a county."
metadata: {"author":"elephant-xyz"}
---
# County Permit Adapter

**Harvest order.** Build the vendor module as soon as the portal is fingerprinted.
Do not start county permit harvest until the identity baseline (official corporate
registry plus an **adequate** official contractor-licensing snapshot) is acquired and
reconciled. In Florida use `sunbiz-corporate-ingest` plus `dbpr-license-ingest`; elsewhere
use the official equivalents named in the county profile. If licensing data is
inadequate, acquire it before harvest; do not start under a recorded gap. Capture contacts
raw; preserve omitted license values; never write an inferred license onto a raw permit
contact; never emit a company or contractor edge from portal name/regex matching.
Identity resolution is `skills/use-oracle/reference/permit-evidence-preflight.md` after
harvest, and it emits official identity edges as lexicon relationship files.

The `PermitHarvest` Restate service (`services/permits.ts`, logic in
`services/lib/permit-steps.ts`) exposes `harvestParcel({county, jobId, parcel_id})` and
routes the parcel through the county permit profile (`src/counties/permit-profiles.mjs`)
to the vendor adapters in `src/permits/adapters/*`. The Accela module is the template:
copy-and-adapt for Accela counties, reimplement navigation for other vendors.
Parameterize by county config (agency code, base URL, parcel-format rules) — **never
hardcode a per-county branch in the dispatch**; that lesson is paid for. The vendor,
base URLs, and jurisdiction list are researched into the county's sources catalog
(`skills/use-oracle/runtime/docs/<county>-sources.yaml`, from `county-discovery`) and
encoded in the county permit profile. Eligibility flow: a `PermitFeed` workflow (key
`<CountyIngest key>-permits` — so a redrive pass feeds `<county>-<jobId>-r2-permits`),
started by `CountyIngest` after appraisal dispatch completes (unless `startPermits:
false`), scans the eligibility artifacts (`eligible: true`, recomputed when the policy
fingerprint changed), rebuilds the eligible index
(`data/artifacts/permits/<county>/<jobId>/eligible/<PermitFeed key>/c<N>.json`) on every
pass, and hands each `chunkSize` slice to a child run of itself
(`<PermitFeed key>-c<N>`) that dispatches `PermitHarvest.harvestParcel` in bounded
windows. A malformed `eligibility.json` is recorded and skipped, never thrown — one bad
manifest must not poison the feeder. Eligibility comes from
`PROPERTY_FIRST_PERMIT_ELIGIBLE_USAGE_TYPES[_<COUNTY>]`; unset means `__NONE__`, so no
parcel is eligible until you set it (`county-appraisal-onboarding` §4).
`Parcel.process` does NOT send permit invocations directly — one send per
parcel would queue the whole eligible county.

**Jurisdiction routing.** A county spans dozens of municipal jurisdictions and
potentially SEVERAL permit vendors — the sources catalog models exactly this.
`PermitHarvest` loads the county permit profile, resolves each parcel's jurisdiction,
and dispatches to the matching adapter — multiple adapters per county are normal.
Routing order: the county routing hook
`src/counties/<county>/permit-routing.mjs` (or `PERMIT_ROUTING_MODULE_<COUNTY>`)
exporting `resolveJurisdiction({seedRow, routing, profile})`, which returns a
permit-profile jurisdiction key from any seed column (tax district, municipality code)
or null; then the default city routing on `eligibility.json` (seed `city`,
`situs_city`, `address_city`, then the situs address). `eligibility.json` keeps the full
seed row for the hook. A county with no profile
records `no_profile`; an ambiguous or unmatched jurisdiction records `unrouted` (falling
back to the county-level portal only when the profile defines one); a parcel that is not
ready or not eligible records `not_eligible`. Per-jurisdiction coverage lives in the
status artifacts. The canonical `{county, jobId, parcel_id}`
payload is unchanged.

### Municipal Portal Adapter Patterns

1. **Accela Citizen Access** (`enrich-permits-accela.mjs`):
   - Deep detail endpoint: `CapDetail.aspx?Module=Building&TabName=Building&altId=<PERMIT_NUMBER>`.
   - Parse contractor tables, licensed professionals, trade materials (e.g. `Type of Material:` with multi-word capture `([A-Za-z0-9\s/]+)`), valuation, and inspection dates.
2. **Click2Gov** (`temple-terrace-click2gov.mjs`):
   - State cookie bootstrap (`SelectPermit.jsp`), parse 2-digit application year and permit sequence number (`YY - NNNN`).
   - Extract permit details, fees, and contractor names.
3. **MaintStar** (`plant-city-maintstar.mjs`):
   - JSON search endpoint: `POST api/Public/Record/Search` with `{ recordNumber }`.
   - Direct structured JSON extraction for status, issue dates, contractor license, and valuation.
4. **Tyler EnerGov Civic Access** (`tyler-civic-access.mjs`):
   - Bootstrap the anonymous public tenant in Chromium, verify the configured tenant ID/name,
     and preserve separate portal/API bases for tenant-slug variants.
   - Search Permit module `2` by exact parcel, fetch
     `api/energov/permits/permitdetail` plus
     `api/energov/entity/contacts/search/search`, and retain only
     contractor-role contacts in `contractors[]`.
   - Fail closed when tenant, CaseId, permit number, source URL, parcel evidence, pagination
     totals, or contact-page limits disagree. Keep a contractor name even when license or
     company matching is unavailable; never force an ambiguous company link.

### Distributed Cloud Scraper Architecture (AWS Lambda)

When deep permit enrichment exceeds local single-IP bandwidth (e.g. 500k+ permits across multiple portals taking 40-60+ hours locally), deploy a distributed AWS Lambda harvester (`lambdas/permit-enricher`):

- **Interactive AWS Credential Verification & Setup**:
  Before dispatching cloud scraping workers, verify authentication non-intrusively:
  ```javascript
  import { STSClient, GetCallerIdentityCommand } from "@aws-sdk/client-sts";

  async function verifyAwsCredentials(region = "us-east-1") {
    try {
      const sts = new STSClient({ region });
      const identity = await sts.send(new GetCallerIdentityCommand({}));
      return { ok: true, account: identity.Account, arn: identity.Arn, userId: identity.UserId };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }
  ```
  If unauthenticated, guide the operator through setting credentials (`aws configure`, `export AWS_PROFILE=...`, or `.env` variables). If the operator chooses not to configure AWS, fall back to the local warm worker pool.

- **High-Throughput Connection Pooling**:
  ```javascript
  import { NodeHttpHandler } from "@smithy/node-http-handler";
  import http from "node:http";
  import https from "node:https";

  const requestHandler = new NodeHttpHandler({
    httpAgent: new http.Agent({ keepAlive: true, maxSockets: 300 }),
    httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 300 }),
    socketAcquisitionWarningTimeout: 10000,
  });
  const lambda = new LambdaClient({ requestHandler });
  ```
- **Starvation-Free FIFO Queue Resolvers**:
  ```javascript
  const queueResolvers = [];
  function acquireSlot() {
    if (activeWorkers < MAX_CONCURRENCY) {
      activeWorkers++;
      return Promise.resolve();
    }
    return new Promise(resolve => queueResolvers.push(resolve));
  }
  function releaseSlot() {
    activeWorkers--;
    const next = queueResolvers.shift();
    if (next) { activeWorkers++; next(); }
  }
  ```
- **Accurate Cost Tracking & Budget Guard**:
  ```javascript
  function calculateLambdaCostUsd(durationMs, memoryMb = 512, architecture = "arm64") {
    const gbSeconds = (durationMs / 1000) * (memoryMb / 1024);
    const gbSecRate = architecture === "arm64" ? 0.0000133334 : 0.0000166667;
    const requestRate = 0.0000002;
    return (gbSeconds * gbSecRate) + requestRate;
  }
  ```
- **Self-Healing Retry Buffer**:
  Maintain in-flight retry queues for 429/500/timeouts; dynamically back off per-portal concurrency and sweep dead-letter records at end-of-stream before declaring completion.

## What a vendor module must provide

1. **Parcel search** — given a parcel id, find that parcel's permit records on the portal.
   Include a `normalizeParcelSearchValue` equivalent: appraisal parcel format usually
   differs from the permit portal's format (punctuation, separators, numeric-only).
2. **Permit list extraction** — record numbers, types, statuses, detail links; write a
   permit-list JSON to the artifact dir.
   Many portals' result lists show only the record number (sometimes type or status)
   and no dates. Keep the detail link for every row and always run step 3 for each one;
   a list-only harvest is incomplete, and a row is undated only after its detail page
   was opened and showed no date.
3. **Detail capture** — per permit: raw HTML + extracted JSON (status, dates, work
   location, description, contractors, inspections, fees, related records). Extract
   everything visible; fields without a lexicon home stay in the payload (see
   `build-county-transform` class-(c) policy).
   - Preserve opened/application, issue, final-inspection, completion, and close dates as
     separate fields with source labels. Never synthesize a missing date.
   - Retain explicit source text used to classify primary-roof replacement/reroof, new
     construction, repair/coating, gazebo/awning, or other accessory-roof work. An open
     permit or a roof keyword alone is not proof of completed replacement.
   - Capture every contact role/name/license omission and the immutable detail/contact
     artifact digest needed by the versioned identity resolver.
4. **Stable keys + resume** — deterministic artifact keys (`safeKeyPart()` for parcel
   ids), `skipExisting`/`skipCompleted` checks, and a per-parcel link status
   (`status/<parcelKey>.json` — monitoring counts these against the eligible total). Work
   must be re-runnable without duplication (see `durable-workflow-builder` pattern 3).
   Adapters write `{raw,extracted,status}/<jurisdiction>/<key>.json`; `PermitHarvest`
   adds `status/<parcelKey>.json` (every permit `linked` or `unlinked` with a reason),
   then records to the `CountyLedger` (key `<county>-<jobId>`) under `stage: "permits"`:
   `done` → `ready` (reason `unlinked: N` when some permits are unlinked); `blocked`
   (the jurisdiction's source is blocked or unavailable: harvestable later) →
   `blocked`, reported per jurisdiction apart from dead parcels; `unrouted`,
   `no_profile`, `not_eligible` → `dead`; `failed` → `failed`. A transient
   failure is never recorded: the handler throws, retries with backoff, then pauses. It writes no
   SQL and publishes nothing. Atlas publication begins only after group validation.
5. **Permit → parcel link** — map extracted permits to lexicon permit output
   (`property_improvement` records) under the job's `extracted/` dir, and link each
   permit to the REQUESTED parcel via explicit target evidence (`propertyFirstTarget`),
   never via whatever parcel the detail page happens to display — Accela detail pages
   sometimes show a different parcel, which corrupted early Lee runs. A permit that
   cannot be linked to the requested parcel stays in the output, unlinked, with an
   explicit reason in the status JSON and the ledger record. Reconciliation counts
   every harvested permit as linked or unlinked-with-reason (reconcile section of
   `county-ingest-run`).
6. **Browser session where required** — some portals block curl entirely (Palm Beach's
   ePZB guest endpoints need a Playwright/Puppeteer session bootstrap first). Session
   setup belongs in the module; keep it reusable across parcels.

**Adapter options and bulk snapshots.** `PermitHarvest` passes the county's options to
every adapter: the profile's `countyKey`/`countyName`, `PERMIT_TIMEOUT_MS_<COUNTY>`,
`PERMIT_MAX_ATTEMPTS_<COUNTY>`, `PERMIT_CHROMIUM_PATH_<COUNTY>` (else
`CHROME_EXECUTABLE_PATH`), `PERMIT_HEADLESS_<COUNTY>`, and
`PERMIT_ADAPTER_OPTIONS_<COUNTY>` (a JSON object of scalars). When a source is better
enumerated once than searched per parcel (a bulk export, a GIS extract behind a
login-gated portal), write it as a linked snapshot and point
`PERMIT_BULK_DIR_<COUNTY>` (DATA_DIR-relative or absolute) at it:

```
<bulkDir>/<jurisdiction key or adapter-route key>/
  linked-permits.jsonl   # one normalized permit record per line, bound to its parcel_identifier
  summary.json           # {jurisdictionKey, routeKey?, adapterKey?, snapshotSha256?, completedAt?}
```

`PermitHarvest` then reads each parcel's records from the snapshot (no portal traffic,
same raw/extracted/status artifacts, a fingerprint over the linked file for resume) and
falls back to the live adapter for a jurisdiction without one; a blocked primary portal
is still covered by its snapshot. Link records to parcels inside the snapshot tool with
the same rules as live harvest (exact parcel first); never guess. Source types that
raise coverage, the order of link rules after the exact parcel and the truth-sample test
each rule needs are in
[`../use-oracle/reference/permit-coverage-playbook.md`](../use-oracle/reference/permit-coverage-playbook.md).

**Bulk-only sources (`bulk-snapshot` adapter, `bin/permit-bulk.mjs`).** When a source has
no per-parcel search worth running live (published report documents, a search that takes
only a case number, a public search API paged end to end, an open GIS layer), route it
through adapter key `bulk-snapshot` with `adapterConfig.bulkCollector` naming the
collector. The live route sends no request and reports `bulk_snapshot_missing` until the
snapshot exists. Mark a source with weaker meaning `optionalSource: true` with a
`sourceCaveat` (the profile rejects one without the other).

- **Collect** (`src/permits/bulk/`, `permit-bulk collect --collector <name>`):
  `document-list` (report documents; a list line `originalUrl<TAB>captureTimestamp`
  fetches the raw Internet Archive capture and marks it `archived_copy`),
  `accela-case-prefix` (Accela general search by case-number prefix, then one detail
  page per selected row; applicant, owner and contractor blocks are not stored),
  `energov-search` (Tyler EnerGov self-service search API; one query returns at most
  10,000 hits, so a larger tenant is refused with exit 4 and collected with `--keywords`
  street names, falling back to `--fallback-addresses` for a street still over the
  window), `mygov-locations` (MyGov `public.mygov.us` tenant: street lookup, per-address
  lookup at the 100-row cap, then each matched location's permit projects; `--addresses`
  is the jurisdiction's situs list), `arcgis-layer` (`--geometry` keeps points or
  polygons). Each sends the runtime's own user agent, one request at a time, honours
  `Retry-After`, resumes from its receipts, and exits 3 on a login redirect, CAPTCHA,
  challenge page or refusal. Access rules:
  [`../use-oracle/reference/source-access.md`](../use-oracle/reference/source-access.md).
  Archive every `--out` folder to `s3://elephant-oracle-prepare` as a `bulk` capture of
  source `permits-<jurisdiction key>`
  ([`../use-oracle/reference/prepare-archive.md`](../use-oracle/reference/prepare-archive.md)).
- **Prepare rows** (county code): map each collector's output to NDJSON rows of
  `preparedPermitRowSchema` (`src/permits/bulk/snapshot.mjs`): `id`, `sourceUrl`, and
  where printed `permitNumber`, `permitType`, `status`, `issued`, `applied`, `finaled`,
  `opened`, `completed`, `closed`, `address`, `zip`, `parcel`, `point` (`[x, y]`),
  `request`, `lexicon`. Contractor, owner and cost fields are rejected. For EnerGov and
  MyGov, `permit-bulk prepare --vendor energov|energov-keywords|mygov --in <dir> --out
  <rows.ndjson> --classifier <county classify.mjs>` does the vendor mapping
  (`src/permits/bulk/vendor-rows.mjs`); the county's classifier owns what a type or
  status means (example: `runtime/counties/tarrant/permits/`).
- **Snapshot** (`permit-bulk snapshot --plan <plan.json> --out <bulk dir>
  [--include <optional sourceKey>]`): the plan names `countyKey`, `parcelIndex` (CSV:
  `parcel_id,address,zip,scope`, `scope` being the jurisdiction key), optional
  `parcelPolygons` (GeoJSON) with `parcelProperty`, `linkRules`, `notImprovementTerms`,
  and `sources` (`sourceKey`, `sourceSystem`, `jurisdictionKey`, `rows`, `optional`,
  `caveat`). It filters records that are not improvements, keeps the first row per
  permit type + number, and links each row by the first enabled rule that lands on
  exactly one parcel: `parcel`, `point_in_parcel` (`src/permits/point-in-parcel.mjs`),
  then the address rules (`src/permits/address-link.mjs`). Only `parcel` is on by
  default. Every record carries `sourcePayload.link.rule`; `snapshot-summary.json`
  reports counts per rule and a truth sample for each rule not yet enabled.
- **Improvement group** (`permit-bulk improvement-group`): snapshot records with a
  `lexicon` mapping to lexicon `property_improvement` files beside the County group's
  identity files. File-level; no Restate stage runs it.

Artifact layout: `data/artifacts/permits/<county>/<jobId>/{raw,extracted,status}/…`.
Accela date-window backfills also write a vendor-specific `permit-lists/` dir beside
them. For Console visibility before Atlas publication, also register every discovered or
blocked source in `prismteam-ai/meet-backfill-progress-report` `data/permit-sources.csv`
and write `<DATA_DIR>/artifacts/permits/<county>/sources/<source_key>/progress.json`
(`source_key`, `status`, `records`, optional `state`, `properties`, `min_date`/`max_date`,
`note`, `updated_at`) at each milestone before running `county-coverage-autopush.sh`
([`../use-oracle/reference/pipeline-reporting.md`](../use-oracle/reference/pipeline-reporting.md)).

**Date-window backfill (Accela).** Accela list searches cap at ~100 results per query, so
harvest permit LISTS by date window with binary splitting; workers truncate after page 1
when a split is pending. A window is **terminal** when its reported total is **below the
cap** — at ANY span, not only 1-day spans. A split is required only when the total ≥ cap
AND the span is > 1 day; a 1-day window at the cap cannot split further and is terminal
by exhaustion (page through it fully). A window whose reported total is UNAVAILABLE is
treated as at-cap: split it if its span is > 1 day, else paginate it to exhaustion.
Coverage = the union of days covered by terminal
windows. `2×totalDays − initialRoots` is a WORST-CASE upper bound on node count, not an
expected value. The reference county's (Lee) permit history reaches back to 1990-01-01,
so backfills start there. This is portable vendor knowledge for backfill/delta harvests.

## Failure handling

Classify per the `durable-workflow-builder` DEAD vs RETRYABLE taxonomy: a permit-less
parcel or permanently-gone record completes cleanly (recorded as done with zero permits
— never retried); timeouts, 5xx, and nav failures throw ordinary errors and retry with
backoff, pausing at max attempts — the paused invocation, visible in the Restate UI, is
the dead-letter view (fix, then `restate invocations resume`). For a single record
inside an otherwise-good parcel: a PERMANENT failure is recorded as a failure entry in
the parcel's status JSON; a TRANSIENT failure retries inside its `ctx.run` and, if
retries are exhausted, fails the invocation (which pauses) — never silently record a
transient failure as done. Long detail-heavy parcels either need the `PermitHarvest`
service's inactivity/abort timeouts raised (`durable-workflow-builder` rule 3) or the
vendor work split into journaled search → list → detail steps so no single `ctx.run`
exceeds the window.

### Portals that judge the browser

When a permit portal passes in a normal browser but challenges Playwright or headless
Chrome (OpenGov Turnstile, invisible reCAPTCHA, a reCAPTCHA checkbox per search), do not
build the vendor module on a launched browser. Harvest it as a bulk snapshot through a
the operator's own headed browser and real profile, as
[`real-browser-session`](../real-browser-session/SKILL.md) describes, and link the snapshot
with `PERMIT_BULK_DIR_<COUNTY>`. Never solve a challenge from code; the operator ticks it.

## Testing before a full run

- Unit-test the module with vitest against captured fixture HTML/JSON from
  `county-discovery` samples; `npm run typecheck` and `npm run test`.
- Local probe: run the module directly (a small script driving Playwright/Puppeteer)
  against a handful of parcels: one known to have permits, a permit-less parcel (must
  complete cleanly, not retry), and one whose detail page shows extra/related records.
- Benchmark before any full harvest: measure permit search, list extraction, detail
  capture, session bootstrap, retry/failure rate, and bytes written for a representative
  sample. Estimate countywide elapsed time from eligible parcel count, expected permits
  per parcel, measured latency, safe concurrency, delays, and retry overhead.
- Smoke test the deployed service from `skills/use-oracle/runtime`: `docker compose up -d`
  (Restate only), `npm run services`, `npm run register` (or
  `npm run register -- --uri http://localhost:9080` on Linux host networking), then
  invoke ONE parcel that is already ready and eligible in the job.
  Use a one-way `send`, not `call` — a harvest takes minutes, so a synchronous call times
  out client-side:

```bash
curl localhost:8080/PermitHarvest/harvestParcel/send \
  --json '{"county":"lee","jobId":"smoke-1","parcel_id":"..."}'
```

  Capture the invocation id from the response, watch that invocation in the Web UI
  (`http://localhost:9070`) until it completes, then verify the parcel's status artifact
  (`data/artifacts/permits/<county>/<jobId>/status/<parcelKey>.json`), the other artifacts
  (`find data/artifacts/permits/<county>/ -type f`), and the ledger's permit record:

```bash
curl localhost:8080/CountyLedger/lee-smoke-1/get --json '{"parcel_id":"..."}'
```

  The response's `permits` entry must show `stage: "permits"` with the mapped status and
  `detail` (`harvestStatus`, `permitCount`, `linked`, `unlinked`). There is no merge step
  to run.

## Throughput rules

- The `PermitHarvest` concurrency cap IS the portal-politeness control. It is NOT tunable
  in the Restate UI (server-side flow control is only a 1.7 preview behind experimental
  flags) — it is an in-process semaphore in the services process, limit from the
  `CONCURRENCY_PERMIT_<ADAPTER>` env var keyed by the profile's adapter key (e.g.
  `CONCURRENCY_PERMIT_ACCELA=2`, `CONCURRENCY_PERMIT_TYLER_CIVIC_ACCESS`; default 2).
  `PERMIT_INACTIVITY_TIMEOUT_MS`/`PERMIT_ABORT_TIMEOUT_MS` (defaults 20/60 min) bound one
  harvest. To change
  it, edit `.env` and restart the services process — safe mid-run, because in-flight
  invocations resume from their journals (`durable-workflow-builder` pattern 2, the gate
  helper). Start at 2; raise one step at a time while watching error rates and portal
  timeouts in the Web UI. Lee Accela degraded above ~4; assume new portals are equally
  fragile.
- Long multi-week harvests need proxy capacity/rotation configured on the vendor module
  (proxy URL(s) in the module's config) BEFORE raising concurrency — a single datacenter
  IP gets rate-limited or blocked over a long harvest.
- Before scaling beyond the pilot, record the portal's safe concurrency and the estimated
  full permit-download time in the county findings doc. If the estimate is more than
  48 hours, stop and ask whether permits should be downloaded anyway, ingested from an
  official bulk export or records extract as artifact files instead of scraping, or
  retrieved at runtime. For runtime retrieval, ask which app/service owns it
  and whether lookup should use direct portal/API calls, server-side scraping, cache,
  queued background fetch, or another pattern.

## Persist your work

Vendor modules and service changes are committed in `skills/use-oracle/runtime` on the county
branch. Anything outside the pipeline project — probe scripts, portal exploration notes,
endpoint/session documentation — gets committed and PR'd to
`github.com/elephant-xyz/Counties-trasform-scripts` under `<county>/` (`gh pr create`)
so it isn't lost when this machine moves on.
