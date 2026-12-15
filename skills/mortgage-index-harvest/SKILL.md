---
name: mortgage-index-harvest
description: "Harvest a county's recorded mortgages (deeds of trust, security deeds) from the Clerk/Recorder official records index as resumable, count-checked date windows, together with the deeds recorded in the same closing, enrich each stored document's index.json, and build the transform that matches each mortgage to its Atlas parcel and converts it to the lexicon. Covers per-county sources, doc-type codes, closing rules and known traps. Use when building or running the Mortgage data group, adding a county's mortgage source, linking mortgages to parcels, auditing mortgage yields, or deciding how to get mortgages from a county behind a CAPTCHA or paywall."
metadata: {"author":"elephant-xyz"}
---
# Mortgage Index Harvest

The Mortgage data group lists every recorded mortgage instrument for a county from its
official records index: instrument number, recording date, book/page, borrowers
(grantors), lender and nominee (grantees), legal description and the portal's own record
id. Loan amounts, note dates and riders usually live only in the document image and come
from a later extraction step.

Harvest **closings, not just mortgages** (section 3e): the deed recorded with a purchase
mortgage names its property, and Atlas has that deed's parcel. Enrich the `index.json` of
every document already in the store instead of downloading it again. A county transform
then matches each mortgage to its parcel and converts it to the lexicon. Never link from a
borrower name alone or from the plain neighbouring deed (section 3c).

Read `skills/use-oracle/reference/source-access.md` before probing any recorder.
Accepting a site disclaimer needs the operator's yes, once per site. Never solve,
bypass or automate past a CAPTCHA (visible or invisible reCAPTCHA v2/v3) and never
scrape a site whose terms forbid robots: record those counties as blocked (section 6).
Never request or buy their records.

## 1. Commands

All three run from `skills/use-oracle/runtime` and write under the given `--output`.

```bash
# Texas publicsearch.us counties (real Chrome, WebSocket search)
node bin/elephant-county.mjs mortgage-index-harvest --county dallas --job-id <id> \
  --from 18000101 --to <YYYYMMDD> --output data/artifacts/mortgage-index \
  --chrome "<path to Chrome>" [--extra-doc-types | --doc-types A,B] [--delay-ms 1500]

# API/form counties: duval, hillsborough, maricopa, harris, mecklenburg
node bin/elephant-county.mjs mortgage-window-harvest --county <key> --job-id <id> \
  --to <YYYYMMDD> --output data/artifacts/mortgage-window [--from <YYYYMMDD>] \
  [--window day|month|year] [--delay-ms 1500] [--with-names] [--chrome <path>]

# Source documents to S3 (no local copies; resumable): duval, hillsborough
AWS_PROFILE=<profile> node bin/elephant-county.mjs mortgage-documents --county duval \
  --index-dir <harvest>/duval/<jobId>/windows --bucket <bucket> --limit N \
  [--year YYYY | --from YYYY-MM-DD --to YYYY-MM-DD] [--concurrency N] [--chrome <path>]

# One Duval instrument with its PDF (optional IPFS pin)
node bin/elephant-county.mjs mortgage-harvest --county duval --job-id <id> \
  --instruments <csv> --limit N --output <dir> [--pin]
```

Profiles live in `src/counties/mortgage-profiles.mjs` (vendor, base URL, doc-type codes,
extra codes, earliest date, default window). Code is in `src/mortgage/`.

## 2. Run contract

- **Windows.** Every source is harvested in date windows. A window is written as
  `<county>/<jobId>/windows/<from>-<to>.jsonl` plus `.ready.json` (rows, portal count,
  sha256). It is ready only when the rows equal the portal's own count, or when the
  portal answered without truncating. Otherwise it is split in half (down to one day)
  or recorded in `.failed.json`.
- **Resume.** Re-running the same command and job id skips ready windows whose file
  still matches its sha256 and retries everything else. After a run, re-run once to pick
  up failed windows. A finished county has `manifest.json` with `complete: true` (and for
  Texas, `records == portalTotal`).
- **Keys.** Key rows by the portal's own record id (`docId`, `globalId`, `uuid`,
  `transactionItemId`), not the instrument number: older records share instrument
  numbers.
- **Pacing.** Keep `--delay-ms` at 1500 or more. Run at most two Texas counties at once
  (one vendor serves all five). Never start a second runner on the same job id; check
  `pgrep -fl mortgage-` first.
- **Browser runners.** Texas and Mecklenburg drive a real Chrome the runner starts.
  Never `pkill` Chrome by profile pattern: that kills other runners' browsers. Stop a
  runner by its own PID.
- **Challenge evidence.** Pass `--challenge-evidence-dir <private-dir>` to either Texas
  command when diagnosing access. If an interactive challenge appears, save a screenshot,
  HTML, URL/title/body sample, and sanitized top-level response metadata there, then stop
  with exit code 3. Never publish the evidence; never capture cookies, request headers,
  `Set-Cookie`, or query strings in recorded metadata URLs. Treat the raw HTML as private
  because it may contain ephemeral provider challenge markup.
- **Data.** Output stays under the runtime's git-ignored `data/`. Never commit it.

## 3. Covered counties

| County | Vendor / command | Doc types | Since | Notes |
|---|---|---|---|---|
| Dallas, Tarrant, Bexar, Collin, Denton TX | publicsearch.us / `mortgage-index-harvest` | `DT`; extras via `--extra-doc-types` | 1800s–1960s | Cloudflare non-interactive check; offset cap 10,000 |
| Duval FL | Acclaim / `mortgage-window-harvest` | MTG, MTGTF, MTGCU, EMTG, MTGG, MTGND, MTGNI | ~1990 | Month windows; disclaimer per session |
| Hillsborough FL | Open JSON API | MTG, MTGNDOC, MTGNT, MTGNIT, MTGREV | 1964 | Month windows; free daily bulk files for updates |
| Maricopa AZ | Public API | `documentCode=DT` | ~1975 | Names need `--with-names` (one call per record); no APN |
| Harris TX | WebForms RP.aspx | `D/T` | 1960s | Day windows only; slow (~60k requests full history) |
| Mecklenburg NC | Aumentum via Chrome | DEED OF TRUST, MORTGAGE, corrected/supplemental, PRE D/T family | Mar 1990 | Disclaimer; pre-1990 is image-only |
| Lake FL, Brevard FL, Santa Rosa FL, Hudson NJ, Eagle CO, Grand CO, Horry SC, Pickens SC, Franklin WA, Pend Oreille WA, Chelan WA, Douglas WA | Acclaim / `mortgage-window-harvest` | Per profile (read from each form's doc-type list, 2026-12-15) | Form default only | Keys carry the state (`lake-fl`). Lake is classic Acclaim (`{data,total}`, `/Date(ms)/`). Day windows; one day proven per county |
| Osceola FL | BrowserView (NewVision) / `mortgage-window-harvest` | MTG, MTG1, MTG2, MTG3 | Not stated | Anonymous JSON `api/search`, one row per party grouped by `doc_id`. Sites with `encryptData` on (Polk FL) are refused |

New county keys carry the state suffix (`lake-fl`, `horry-sc`) so same-name counties in
different states never collide; the older bare keys above are unchanged. Pass an honest
`--user-agent` to `mortgage-window-harvest` for Acclaim counties. Pinal AZ and San Diego CA
run Acclaim behind Cloudflare/Akamai bot checks (HTTP 403 to programs): use
`real-browser-session` with the operator, or record them as blocked.

Texas extra codes (from each portal's own doc-type counts): Dallas `CORR DT`,
`D/T & ASGMT`, `MTG`, `MDT`, `MORTGAGE`; Tarrant `MDT`; Bexar `MORTG`, `M MORTG`;
Denton `MTG`, `MDT`, `ASSUMED MORTGAG`, `COLLATERAL MTG`, `AMENDED MORTGAG`; Collin none.
Tarrant `DTU` is UCC filings, not mortgages. Modifications (`MODT`), releases and
trustee deeds are deliberately excluded.

## 3a. Source documents

The recorded document is the source of truth. Store documents in a private S3 bucket,
never on the operator's laptop: `s3://<bucket>/documents/<ST>/<county>/<year>/<instrument>/`
holds `document.pdf` (or page images) and `index.json` (source URL, sha256, bytes,
fetch time). Free document access (verified 2026-11-26): Duval full PDF (Acclaim
`/Image/DocumentPdfAllPages`), Hillsborough watermarked PDF (`OverlayWatermark` API),
Maricopa unofficial PDF (`/preview/pdf-link` from the recorder site, served by
`legacy.recorder.maricopa.gov/recdocdata/unofficialpdfdocs.aspx`, real browser),
Mecklenburg unofficial page images (LTViewer tiles, real browser), Texas full-resolution
preview PNGs per page (signed per page through the viewer; whole PDFs are paid). Harris
images need a County Clerk login. Full history is tens of millions of documents and
tens of terabytes: agree the scope (covered properties, recent years, first pages) before
a large run.

Documents and index windows an Oracle county miner downloads are archived in
`s3://elephant-oracle-prepare` under `recorder-<vendor>`, per
[`../use-oracle/reference/prepare-archive.md`](../use-oracle/reference/prepare-archive.md).

## 3b. Field extraction (documents → loan records)

Decided and measured on 1,000 documents with document-derived ground truth, hand-verified
(details: `skills/use-oracle/runtime/HANDOVER-POST-DOWNLOAD.md`). Extract with a **multimodal
model reading the page images directly — no OCR, no regex-as-primary, no Comprehend.** Use
**`gpt-6.1-terra`** on Bedrock (low reasoning, pages 1–3): it reads loan amount 95%, note/
maturity dates 96%, lender 98%, program 91% exactly. `gpt-6-luna` is ~6× cheaper but only
74% on the loan amount with digit-level errors — **not adequate for the key field.** terra is
~$2/1k in a Bedrock batch. Comprehend was tested and rejected (it returned the recording fee
as the loan amount).

- **MERS pass (the MIN is the universal loan ID):** an 18-digit number loses a digit when the
  page is downscaled, so validate every MIN with its **Luhn check digit** (`luhnValidMin`,
  verified against real MINs); when it fails or is missing, re-read it from a high-resolution
  page 1 and keep it only if the checksum passes; else flag `needs_review`.
- **Code:** `src/mortgage/extract.mjs` (`normalizeExtraction`, `luhnValidMin`, `MAIN_PROMPT`,
  `MERS_PROMPT`) and `aws/extract-run.mjs` (runner → `extracted/<ST>/<county>/<year>/<inst>.json`).
- **Post-process deterministically:** program→`mortgage_type`, program→prepayment rule,
  note+maturity→`term_months`. Names come from the index (grantors = borrowers, grantees =
  lender + MERS), not the document.
- **At scale:** a **Bedrock batch job** with the same prompts (~50% cheaper, high throughput);
  run the MERS pass as a second batch over only the `needs_review` records.

## 3c. Parcel links from the index (before any document)

Link every index record to a parcel from the index row, then read documents only for what
is left. The full method, rules and measurements are in
[`reference/parcel-linking.md`](reference/parcel-linking.md).

- Use the county's Atlas `county` group as the parcel spine: parcels, subdivision text,
  deed instrument numbers and situs addresses. Resolve printed folios through the
  statewide cadastral `ALT_KEY`.
- Link from a property field first: a printed parcel number, the property address, or
  lot + block + subdivision naming exactly one parcel.
- Otherwise link through the **deed from the same closing**: the clerk's transaction id
  where one exists (Duval `TransactionId`, Hillsborough receipt number), else a deed next
  to the mortgage whose buyer is the borrower.
  It agreed with the property field 96.7–100% in every county measured; the plain
  neighbouring deed agreed 55–86%, because a refinance's neighbour is someone else's
  closing. Per-county rules and measurements:
  [`reference/transaction-harvest.md`](reference/transaction-harvest.md).
- Never load a link from a borrower name alone or from a plain neighbouring deed. Keep them
  as candidates. Link only when all strong evidence names one parcel; record the methods
  and every unlinked reason.
- Match from clerk metadata and Atlas only; never read a document to place it. Condo units,
  section/township/range legals and references to other instruments usually stay unlinked
  unless a closing deed places them.
- A person reviews a random 30 linked records per county, per evidence tier, before any
  bulk load.

## 3d. Live progress to the shared S3 store

Many operators mine different counties on different machines at once. So one Console **Data
Mining** dashboard can aggregate the whole fleet, each harvester writes **one small JSON per
county-year** to a deterministic key in the same bucket that holds the documents:

```text
s3://elephant-mortgage-documents-904370092316/progress/<county>-<year>.json
```

with at least `{ county, year, downloaded, indexTotal, lastUpdatedUtc, owner }` (`owner` =
the operator/machine). Each update **overwrites its own county-year key** (a plain
PutObject), so concurrent harvesters on different counties never conflict — no shared file,
no merge, no race. Write it periodically during a run (piggyback on `worker-run.sh`'s
5-minute log-sync, or every ~10%) and once on completion. The dashboard lists only the tiny
`progress/` prefix and aggregates, instead of a slow full LIST of the `documents/` tree.

This is the **live operational feed only**; the reviewed source catalog and published stage
coverage still go by PR to `prismteam-ai/meet-backfill-progress-report` (section 7). Local-
only `progress.json` can't be read across machines, and git/PRs are for reviewed code and
config, not high-frequency counts. Full convention, schema, rejected alternatives and the
tooling follow-up: [`reference/progress-store.md`](reference/progress-store.md).

## 3e. Closing harvest, enrichment and the transform

Decided 2026-12-03; restart every covered county this way. Full method:
[`reference/transaction-harvest.md`](reference/transaction-harvest.md).

1. **Discover, then choose.** Before harvesting a county, walk every public route of
   its clerk site and write a field inventory (section 2 of that reference), then test
   the candidate matching signals on a two-week sample and adopt only rules at 96%
   agreement or better (section 3). The team's per-county findings (section 5) are the
   starting recommendation and the result to beat, not a substitute for your own check.
2. **Harvest the closing.** Pull the mortgage and every document that can share its
   closing (deeds always), keeping every field on the inventory.
3. **Skip what is stored, enrich it anyway.** If
   `documents/<ST>/<county>/<year>/<instrument>/` exists, do not download the document:
   back up its `index.json` to `index-backups/…`, then add the `clerk` and `transaction`
   sections, keeping every original key. Otherwise download it and write the same full
   `index.json`.
4. **Transform: match and convert, the county way.** Mortgages are their own data group,
   like permits' `property_improvement`. Build the transform with the
   `build-county-transform` loop and output contract: one deterministic script reads the
   enriched `index.json` files and the county's Atlas group (pinned by CID), links each
   mortgage through the evidence ladder, and writes `loan` + `property_has_loan` into each
   property's directory with the property's seed. How:
   [`reference/mortgage-transform.md`](reference/mortgage-transform.md).
5. **Publish like a county.** Run the `car-publication.md` sequence once for the mortgage
   group through stages 1–4 of `pipeline-reporting.md`: Local → IPFS → Atlas PR → IPNS.
   The mortgage pipeline ends at the Atlas publication. Until the lexicon's loan
   publication edges land, stop after the transform PR, validation and the 30-record
   review.

## 4. Known traps

- **Texas offset cap.** publicsearch.us rejects any offset at or beyond 10,000
  (`FETCH_DOCUMENTS_REJECTED`). The runner plans windows from the portal's per-year
  counts and halves any window over the cap. Data comes over the page's WebSocket; plain
  HTTP gets a Cloudflare 403. The page can reload itself mid-run; the runner reopens it,
  or starts a new Chrome if the old one is gone.
- **Texas amounts.** The index shows `$0.00` consideration. Amounts are in the document:
  the preview PNGs are full resolution but signed per page. In the 2021+ uniform
  instrument the principal is on page 3, so read pages 1–3.
- **Duval stale grid.** Too wide a range returns "exceeded the maximum limit" and the
  grid then serves the previous search. The fetcher treats that message, or any row
  outside the window, as truncated. Never trust a grid without checking row dates.
- **Acclaim grid HTTP 500 on a single day (Duval).** Some days the combined multi-doc-type
  query crashes `/Search/GridResults` with HTTP 500 and the whole day is lost (seen
  2026-07-02, 2024-09-09). It is not transient and not a bad record — querying **each
  doc-type id separately** recovers every record (`acclaimDocTypeFetcher({docTypeIds:[id]})`
  per id, then dedup). Weekend days also 500 (they are empty — not a gap). **Audit every
  county's manifest for `*.failed.json` before calling it complete**, and classify each as a
  weekend/holiday (empty) vs. a real business day to recover by doc-type split.
- **Mecklenburg conversion codes.** Early-1990s deeds of trust are indexed as `PRE D/T`
  and `PRE COR D/T` (1991-06-20: 72 records, 0 under DEED OF TRUST). The search form
  depends on Infragistics client state, so it runs in Chrome; the record count is in the
  `…_TotalRows` span.
- **Harris.** Multi-day ranges warn "too many records"; use one-day windows. The early
  1960s are thin in the index itself, not because of a missing code.
- **Maricopa.** About 1% of mortgages are coded `MORTGAGE`/`MORTGAGE+`, which no API
  filter returns. Record it as a known gap; do not pull every document type per day.
- **Releases and payoffs** (Dallas `REL`, `RE`, `PAR`; Duval `SAT` 129, `SATNF` 130,
  `RELEASE` 126, `PTL REL` 125; Hillsborough `SAT`, `REL`, `PR`) decide whether a loan is
  open. They are mapped but not harvested until the product owner decides.

## 5. Auditing a county's mortgage types

Before a full run, and whenever a yield looks low:

1. Read the portal's own doc-type list or counts for the whole date range (publicsearch:
   `meta.statistics.docTypes` of an unfiltered search; Acclaim: the Doc Type checkboxes;
   Aumentum: the doc-type checkbox labels; Hillsborough: keyword query 322).
2. Keep every new-loan instrument: mortgage, deed of trust, security deed, corrected,
   supplemental, master, credit-union, government, no-tax variants and pre-conversion
   codes. Exclude modifications, assignments, releases, UCC and trustee deeds.
3. Spot-check one weekday in each decade against the portal by hand-count before
   trusting a run.

## 6. Counties behind a CAPTCHA, paywall or terms

Do not automate these, and do not request or buy their records: Oracle mines only free,
public data that does not have to be requested. Record each as blocked on the Console
**Mortgages by source** tab and move on.

| County | Block | `blocked_reason` |
|---|---|---|
| Wake NC | reCAPTCHA v2 on rodrecords.wake.gov | `captcha` |
| Clark NV | Invisible reCAPTCHA v3 on every Acclaim search; bulk index is a paid feed | `captcha`, `paid` |
| Cobb GA | Invisible reCAPTCHA v3 on the clerk's LandmarkWeb search | `captcha` |
| Fulton, Gwinnett GA | GSCCCA only; terms forbid robots and compiling data | `terms-forbid` |

If a free public index route appears later (no request, no fee), mine it then; the free
parcel files (Wake `RealEstData`, Clark Assessor files) give the parcel spine for linking.

## 7. Report

Report per county: command and job id, portal total vs records, ready/failed windows,
doc types harvested (mortgages and deeds), the earliest year with data, known gaps,
`index.json` files enriched vs skipped vs downloaded, parcel links by method and evidence
tier, agreement between independent methods, unlinked records by reason (section 3c), the
Atlas tables CID and its last sale date, and for blocked counties the block recorded.
Never report a county complete from a run in progress.

Also register every discovered or blocked county recorder in
`prismteam-ai/meet-backfill-progress-report` `data/mortgage-sources.csv` (regenerating
`report/mortgage-sources.json`) and update
`<DATA_DIR>/artifacts/mortgage-sources/<county>/<source_key>/progress.json`
(`index_records`, `documents_downloaded`, `documents_extracted`, `status`, dates, `note`)
before pushing coverage per
[`../use-oracle/reference/pipeline-reporting.md`](../use-oracle/reference/pipeline-reporting.md)
so document counts appear on the Console **Mortgages by source** tab. That git catalog is
the reviewed registry; for the live per-county-year counts the **Data Mining** dashboard
aggregates across the fleet, write the shared S3 progress store instead (section 3d).
