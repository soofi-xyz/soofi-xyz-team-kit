# Prepare archive: where all county data goes

**All data Oracle produces for a county goes to one S3 bucket:**

```text
s3://elephant-oracle-prepare        (Prism AWS account 008402584743, region us-east-1)
```

That means the raw downloads, everything extracted or derived from them, and the recorder
indexes and documents Oracle mines. The rule is simple: **everything goes here except
secrets.** Do not leave data only on the mining machine. Do not put it in Git or on
Filebase/IPFS. Archive it whether the run passes, fails or is abandoned. The archive lets
anyone re-transform, audit, re-publish or backfill a county without fetching the source
again.

## What goes in

| Data | How it gets here | `<source>` | `<kind>` |
|---|---|---|---|
| Runtime appraisal capture: `capture.zip`, the untrimmed page a plug-in keeps (`page.*`, such as `page.full.html.gz`) and `capture-receipt.json` | Automatic, `archive-capture` step of the parcel flow | `appraisal` | `properties` |
| Everything else in the parcel folder: `transformed.zip`, `transformed.meta.json`, `validate-findings.csv`, `seed.zip`, the `ready`/`eligibility`/`dead`/`failed`/`invalid` markers | Automatic, `archive-derived` step at the end of the parcel flow | `appraisal` | `derived` (per parcel) |
| Per-parcel permit response `raw/<jurisdiction>/<key>.json`, **whatever the status** (done, blocked, failed) **or mode** (live adapter, `bulk-linked`) | Automatic, `archive` step after every finished permit harvest | `permits-<jurisdiction key>` | `properties` |
| That parcel's extracted permits and status files | Same step | `permits-<jurisdiction key>` | `derived` (per parcel) |
| Vendor-recipe captures made outside the runtime (qPublic and similar), one folder per parcel | `upload --kind properties --each` | the recipe source, such as `appraisal` | `properties` |
| Bulk downloads: CAMA or tax-roll CSV, NAL files, GIS layers, registry dumps | `upload --kind bulk` | `cama`, `nal`, `gis-parcels`, … | `bulk` |
| Bulk permit downloads (`permit-bulk collect --out <dir>`) | `upload --kind bulk` on the `--out` folder | `permits-<jurisdiction key>` | `bulk` |
| Linked permit snapshot (`linked-permits.jsonl`, `summary.json`) | `backfill` (reads `PERMIT_BULK_DIR_<COUNTY>`) or `upload --kind derived` | `permits-<jurisdiction key>` | `derived` |
| Recorder index and search responses (JSONL per window or month) | `backfill` or `upload --kind bulk` | `recorder-<vendor>` | `bulk` |
| Recorder documents (PDF or per-page images, with their `index.json`) | `backfill` or `upload --kind documents --each` | `recorder-<vendor>` | `documents` |
| Publish dirs (CARs, tables, Parquet) | `backfill` | `publish` | `derived` |
| Data groups, seeds, run state, logs | `backfill` | `groups`, `seeds`, `runs`, `logs` | `derived` |
| Any other county folder under `DATA_DIR` (`artifacts/<area>/<county>/`, `<top>/<county>/`) and the county's transform cache | `backfill` | the folder's area, such as `bbb`, `transforms` | `derived` |

### What stays out

Only these never leave the machine. The CLI and the runtime skip them and the backfill
summary counts them (`excluded`):

- **Secrets:** cookies, tokens, session and auth files (`session.json`, `auth.json`,
  `storageState.json`, `credentials.json`), `.env` files, key files (`*.pem`, `*.key`),
  browser profiles (`chrome-profile/`, `user-data-dir/`, `Local State`).
- **Incomplete temp files:** capture scratch dirs (`.capture-*`), in-flight `*.tmp` files
  and partial downloads (`*.part`, `*.partial`, `*.crdownload`).
- A `receipt.json` at the top of an uploaded folder. The name is reserved for the capture
  receipt; that file is usually a receipt read back from the archive.
- Symbolic links (the target is archived where it lives).

Mortgage fleet documents keep the fleet's own bucket (`skills/mortgage-index-harvest`).
Recorder indexes and documents an Oracle county miner downloads live here.

## Layout

```text
s3://elephant-oracle-prepare/prepare/<state>/<county>/<source>/
  properties/<parcelKey>/<captureId>/            one property's downloads
  bulk/<captureId>/                              one download covering many properties
  derived/<captureId>/                           one folder produced from downloads
  derived/properties/<parcelKey>/<captureId>/    one property's derived files
  documents/<instrumentKey>/<captureId>/         one recorded document
(every capture folder ends with receipt.json)
```

Examples:

```text
prepare/fl/duval/appraisal/properties/001234-0000/9f2c…e1/capture.zip
prepare/fl/duval/appraisal/derived/properties/001234-0000/41aa…07/transformed.zip
prepare/fl/duval/permits-jacksonville/properties/001234-0000/c3d1…9b/raw/jacksonville/5e0c…1a.json
prepare/fl/duval/publish/derived/77b0…c2/county/tables/property.parquet
prepare/ga/cobb/recorder-landmark/documents/2024-012345/0be4…5f/document.pdf
```

| Segment | Rule |
|---|---|
| `<state>` | Two lowercase letters (`fl`). The runtime reads it from `COUNTY_STATE_<COUNTY>`, else the county permit profile's `stateCode`, else its mortgage profile's `state`. |
| `<county>` | The runtime county slug (`duval`, `palm-beach`). |
| `<source>` | Lowercase slug naming where the bytes came from. Keep one key per source across runs. Permits always use `permits-<jurisdiction key>` from the county permit profile, so live, bulk and derived permit data for one jurisdiction sit together; job-wide permit state uses `permits`. Recorder data uses `recorder-<vendor>` (`recorder-tyler`, `recorder-acclaim`, `recorder-landmark`). Derived data uses the source it came from (`appraisal`, `permits-<j>`, `recorder-<vendor>`) or `publish`, `groups`, `seeds`, `runs`, `logs` for county-wide state. |
| `<parcelKey>` | The runtime's `safeKeyPart(<official parcel id>)`: the id itself when it is path-safe, otherwise a cleaned form with a short hash suffix. It matches the local `artifacts/appraisal/<county>/<jobId>/<parcelKey>/` folder, so one parcel's appraisal and permit data share a key. When a backfill finds no parcel id, it uses the folder name and leaves `parcelId` empty. |
| `<instrumentKey>` | `safeKeyPart(<instrument number>)`. |
| `<captureId>` | SHA-256 of the capture's file list: one `<sha256>  <name>` line per file (`sha256sum` format), sorted by name in byte order. A 64-hex id never collides with the `properties/` folder under `derived/`. |

File names inside a capture are paths relative to the folder that was uploaded (its
`localPath`). Copy a capture back to that path and the files are where the runtime expects
them. For example, a permit response keeps its job-relative name `raw/<jurisdiction>/<key>.json`.

Recompute a `captureId` from inside a capture folder:

```bash
find . -type f ! -name receipt.json | sed 's|^\./||' | LC_ALL=C sort \
  | while read -r f; do shasum -a 256 "$f"; done | shasum -a 256
```

Because the folder is named by its content, archiving the same bytes again changes
nothing, and a changed file gets a new folder next to the old one. Every object is
written with `If-None-Match: *`, so nothing is ever overwritten. When the same content is
archived twice, the first receipt stays, keeping the first capture time. A capture whose
`receipt.json` already exists is skipped without uploading anything.

### Big folders

One capture holds at most **50,000 files**, so a receipt stays near 10 MB. The CLI splits
a bigger folder before archiving it: each subfolder becomes its own capture, recursively,
and the loose files at each level form one more. A flat level that is still too big is cut
into byte-ordered chunks of 50,000. Each part's receipt has
`part: {path, index, count}` (`path` is the subfolder, or `<dir>#<n>` for a chunk) and the
same `localPath` and `run`. A 400,000-file, 19 GB publish dir becomes a few dozen
captures. Files are hashed and uploaded as streams, a few at a time, so memory stays
bounded. A file over 5 GB goes up as a multipart upload (64 MB parts or more) whose
completion carries `If-None-Match: *`, so it is never overwritten either.

## `receipt.json`

Written after all of the capture's files. **A folder without `receipt.json` is incomplete:
archive it again.**

| Field | Meaning |
|---|---|
| `schema` | `oracle.prepare-receipt.v1` |
| `state`, `county`, `source`, `kind` | The key segments above |
| `parcelId`, `parcelKey` | The official parcel id and its key (`properties` and per-parcel `derived`; else `null`) |
| `instrument`, `instrumentKey` | The recorded instrument number and its key (`documents` only) |
| `captureId` | The folder name |
| `capturedAt` | When the source was fetched (UTC); for `derived`, when the files were produced. In a backfill, the file's modification time unless the original time is known. |
| `archivedAt` | When the archive write happened |
| `tool` | What produced the files: `oracle runtime capture (fetch)`, `permit adapter accela`, `qpublic recipe`, `permit-bulk collect arcgis-layer` … A backfill adds `(backfill)`. |
| `request` | The source request (method, URL, query, body), when known. `Cookie`, `Authorization` and API-key headers are always dropped. |
| `notes` | Free text, such as the permit parcel identifier, a layer's `where` clause, an index window or why a parcel id is missing |
| `run` | The local job or run id (`full-20261126`) |
| `localPath` | The uploaded folder relative to `DATA_DIR`; file names are relative to it |
| `derivedFrom` | `derived` only: the source captures (key prefixes) or source slugs the files were produced from |
| `harvestStatus`, `harvestMode` | Permit responses: the harvest status (`done`, `blocked`, `failed`, …) and the response mode (`live` or `bulk-linked`) |
| `docType`, `recordedDate`, `pages` | `documents` only |
| `part` | `{path, index, count}` when the capture is one part of a split folder |
| `files[]` | `name`, `bytes`, `sha256` and `contentType` for each file |

## Permits

Permit data arrives in two ways, and both end up in the same `permits-<jurisdiction key>`
folder with what is derived from it:

```text
live adapter or bulk-linked read (PermitHarvest, one parcel)   bulk collector (permit-bulk collect)
  raw/<j>/<key>.json  (any status)                               <out dir>/ (pages, CSV, JSON, layers)
        │ automatic after every finished harvest                       │ upload --kind bulk
        ▼                                                              ▼
  permits-<j>/properties/<parcelKey>/<id>/raw/<j>/<key>.json     permits-<j>/bulk/<id>/<files>
  permits-<j>/derived/properties/<parcelKey>/<id>/                     │ permit-bulk snapshot
      extracted/<j>/<key>.json, status/<j>/<key>.json,                 ▼
      status/<parcelKey>.json                                    linked-permits.jsonl
                                                                 permits-<j>/derived/<id>/ (backfill)
```

- **Per-parcel responses:** `raw/<j>/<key>.json` is the record of what the harvest saw for
  that parcel: the portal's search references, detail payloads and failures, or the
  records read from the linked snapshot. Every finished harvest is archived, whatever
  its status (done, blocked, failed) or mode (`live`, `bulk-linked`), with both in the
  receipt. A later harvest with different content adds a new capture beside the first.
  Harvests that stop on a transient failure are not finished; `backfill` archives what
  they left.
- **Bulk collectors:** after every `permit-bulk collect`, archive its `--out` folder under
  the jurisdiction the source belongs to. Put the collector and its flags in `--tool` and
  `--notes` (for example `--tool "permit-bulk collect arcgis-layer" --notes "where=ISSUED>=2015"`).
  A county-wide source that serves several jurisdictions uses the key of the issuer that
  publishes it. Keeping the folder under `DATA_DIR/bulk/<county>/<source>/<download>/`
  lets `backfill` archive it too.
- **Snapshot and job state:** `backfill` archives the linked snapshot per jurisdiction,
  parcel statuses with no response (not eligible, no profile), eligibility slices and
  harvest summaries (`permits/derived/`), and responses no parcel status points at
  (`permits-<j>/bulk/`, the parcel is unknown).

## Recorder

Recorder data an Oracle county miner downloads lives here under `recorder-<vendor>`
(`recorder-tyler` for Wake NC, `recorder-acclaim` for Clark NV, `recorder-landmark` for Cobb
GA). The mortgage fleet's own document bucket (`skills/mortgage-index-harvest`) stays the
fleet's store.

- **Index and search responses** (one JSONL per window or month, with its `.ready.json`):
  one `bulk` capture per window, the window in `notes`.
- **Documents** (PDF, or one image per page, with their `index.json` or receipt):
  `prepare/<state>/<county>/recorder-<vendor>/documents/<instrumentKey>/<captureId>/`, with
  `instrument`, `docType`, `recordedDate` and `pages` in the receipt.
- **Run state** (manifest, failed windows): `derived`.

`backfill` reads `artifacts/mortgage-*/<county>/<job>/`: `windows/*` as index windows, each
subfolder holding a PDF, page images or `index.json` as a document, the rest as derived.
The vendor comes from the county's mortgage profile, or `--recorder-vendor <slug>`.

## Derived

`derived` holds everything produced from downloads: transform output, extracted permits
and permit status, the linked snapshot and bulk snapshot records, lexicon output, publish
dirs (CARs, tables, Parquet), data groups, seeds, progress files, run state and logs.

- Per-parcel files go to `derived/properties/<parcelKey>/`; folders go to `derived/` (split
  when big).
- The receipt says where the files came from: `run`, `localPath` and `derivedFrom` (the
  source capture's key prefix when known, else the source slugs).
- A changed marker or a re-transform makes a new capture beside the old one. Nothing is
  replaced, so the archive keeps every version a run produced.

## Write

The runtime archives captures, parcel folders and permit responses on its own.
`PREPARE_ARCHIVE=off` is only for tests and offline experiments, and the data must be
backfilled afterwards. Each archive write is its own step: a failed upload is retried
without fetching the source again. Writers need `s3:PutObject` on
`arn:aws:s3:::elephant-oracle-prepare/prepare/*` in the Prism account (`008402584743`);
`s3:GetObject` lets a re-run skip finished captures with one `HEAD`. A machine running
under another account needs a bucket-policy grant for its role: ask a Prism Team Member and
do not mine with the archive off.

Check access with the profile you selected and verified for the Prism account. The first
command must print `"008402584743"`; stop and pick another profile if it prints anything else:

```bash
AWS_PROFILE=<selected-profile> aws sts get-caller-identity --query Account   # must be "008402584743"
AWS_PROFILE=<selected-profile> aws s3api head-bucket --bucket elephant-oracle-prepare
```

Upload from `skills/use-oracle/runtime`. Every command prints a JSON summary and exits 1
if any capture failed; re-run it.

```bash
# one download covering many properties
npm run archive -- upload --state fl --county duval --source cama --kind bulk \
  --dir <folder> --tool "county CAMA export" --request-url <download URL>

# one property's files, or one subfolder per property named by its official parcel id
npm run archive -- upload --state fl --county duval --source appraisal --kind properties \
  --dir <folder> --parcel <official parcel id> --tool "qpublic recipe"
npm run archive -- upload --state fl --county duval --source appraisal --kind properties \
  --dir <folder> --each --tool "qpublic recipe"

# a derived folder (split automatically past 50,000 files)
npm run archive -- upload --state fl --county duval --source permits-jacksonville --kind derived \
  --dir <snapshot dir>/jacksonville --tool "permit-bulk snapshot" --run <jobId> \
  --derived-from permits-jacksonville

# recorder documents, one subfolder per document
npm run archive -- upload --state ga --county cobb --source recorder-landmark --kind documents \
  --dir <documents dir> --each --tool "landmark document download" [--instrument-field instrumentNumber]
```

Full usage: `npm run archive` with no arguments. `--dry-run` only lists and stats files:
no hashing, no S3 call, nothing written.

## Backfill

Backfill everything mined before the archive existed or with it off, and run it again at
the end of every run (publish dirs, groups, seeds, run state and logs are only archived
this way). Every step is safe to re-run: content that is already archived is skipped.

1. Confirm access (above) and the county's state.
2. **Plan.** Count what will be archived, per kind and source:

   ```bash
   DATA_DIR=<runtime data dir> npm run archive -- backfill --county duval --dry-run
   ```

   By default the backfill covers everything under `DATA_DIR` for the county:

   | Area (`--areas`) | Reads | Archives as |
   |---|---|---|
   | `appraisal` | `artifacts/appraisal/<county>/<job>/<parcelKey>/` | source files → `appraisal/properties`; the rest → `appraisal/derived/properties` |
   | `permits` | `artifacts/permits/<county>/<job>/`, `PERMIT_BULK_DIR_<COUNTY>` | every raw response → `permits-<j>/properties`; extracted and status → `permits-<j>/derived/properties`; snapshot → `permits-<j>/derived`; job state → `permits/derived`; orphan responses → `permits-<j>/bulk` |
   | `recorder` | `artifacts/mortgage-*/<county>/<job>/` | windows → `recorder-<vendor>/bulk`; documents → `recorder-<vendor>/documents`; rest → `recorder-<vendor>/derived` |
   | `bulk` | `bulk/<county>/<source>/<download>/` | `<source>/bulk`, one capture per download |
   | `publish`, `groups` | `publish|groups/<county>/<job>/<group>/` | `publish|groups/derived`, one capture per group (split when big) |
   | `seeds` | `seeds/<county>.*`, `seeds/<county>-*`, `seeds/<county>/` | `seeds/derived` |
   | `runs` | `runs/<county>/<job>/` | `runs/derived` |
   | `logs` | `logs/<county>/`, plus `--logs-dir <dir>` | `logs/derived` |
   | `other` | `artifacts/<area>/<county>/`, `<top>/<county>/`, `cache/transforms/<county>-*` | `<area>/derived` |

   Restrict with `--areas <area>,…` and `--kinds <kind>,…` (they combine:
   `--areas appraisal --kinds derived` is appraisal's derived captures only), and to one job
   with `--job <jobId>`. `--only` takes both in one list; `bulk` is an area and a kind, and in
   `--only` it means the area.
3. **Archive.**

   ```bash
   DATA_DIR=<runtime data dir> npm run archive -- backfill --county duval [--job <jobId>] [--parallel 16]
   ```

   `--parallel` is captures in flight (default 16), `--concurrency` is files in flight
   inside one capture (default 8). The summary lists `captures` per `<kind> <source>`
   (captures, files, bytes, uploaded, existing), `excluded` secrets and temp files with
   examples, `skipped` folders with the reason, and `failed` captures. Re-run until
   `failed` is empty. Archive any `skipped` folder with `upload`.
4. **Recipe captures and folders outside `DATA_DIR`**: `upload --each` (one subfolder per
   parcel or document) or `upload --parcel`. Rename subfolders to the official parcel id
   first. When the download time is known, pass it as `--captured-at <ISO>`; otherwise the
   newest file time is used and `--notes "capture time estimated from file times"` says so.
5. **Bulk files**: one `upload --kind bulk` per download, with the original URL in
   `--request-url`.
6. **Verify** one source and kind at a time. The receipt count must equal the summary's
   `captures` for that `<kind> <source>` (it is lower only when two folders held identical
   files, which share one capture). Compare the appraisal and permit counts with the
   ledger or the seed count too:

   ```bash
   AWS_PROFILE=<selected-profile> aws s3 ls --recursive \
     s3://elephant-oracle-prepare/prepare/fl/duval/appraisal/properties/ | grep -c '/receipt.json$'
   AWS_PROFILE=<selected-profile> aws s3 ls --recursive \
     s3://elephant-oracle-prepare/prepare/fl/duval/permits-jacksonville/properties/ | grep -c '/receipt.json$'
   AWS_PROFILE=<selected-profile> aws s3 ls --recursive \
     s3://elephant-oracle-prepare/prepare/fl/duval/publish/derived/ | grep -c '/receipt.json$'
   ```

   A second `backfill` of the same `DATA_DIR` must report `uploaded: 0` in every row.

## Read back

- **Latest capture of a parcel:** list `prepare/<state>/<county>/<source>/properties/<parcelKey>/`,
  read each `receipt.json` and take the newest `capturedAt`. Then
  `aws s3 cp --recursive s3://elephant-oracle-prepare/<that prefix>/ <dir>`. Its derived
  files are under `…/<source>/derived/properties/<parcelKey>/`; match `derivedFrom`.
- **Bulk downloads, documents or derived folders of a source:** list `…/<source>/bulk/`,
  `…/<source>/documents/<instrumentKey>/` or `…/<source>/derived/` with `--delimiter /`
  and read the receipts. Parts of one split folder share `localPath` and `run`.
- **Restore a folder:** copy every file of every part into `DATA_DIR/<localPath>/`, keeping
  the names. An appraisal `capture.zip` is byte-identical to what transform reads: at
  `artifacts/appraisal/<county>/<jobId>/<parcelKey>/capture.zip` the runtime re-transforms
  it without fetching the source.
- Never list a whole county or state prefix to count progress: that is millions of keys.
  Counts come from the ledger, the progress store and the backfill summary.
