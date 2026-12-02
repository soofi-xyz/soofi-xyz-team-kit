# Prepare archive: where every download goes

**Every file Oracle downloads from a source goes to one S3 bucket:**

```text
s3://elephant-oracle-prepare        (Prism AWS account 008402584743, region us-east-1)
```

This is the only place downloads are kept. Do not leave them only on the mining machine.
Do not put them in Git, on Filebase/IPFS, or in the mortgage documents bucket. If Oracle
fetched it from a source (a page, a JSON response, a CSV, a bulk export, a GIS layer), it
goes here, whether the run passes, fails or is abandoned. The archive lets anyone
re-transform, audit or backfill a county without fetching the source again.

## What goes in

| Download | How it gets here | `<source>` | `<kind>` |
|---|---|---|---|
| Runtime appraisal capture (`capture.zip` from `elephant-cli prepare` or a capture plug-in) | Automatic, `archive-capture` step of the parcel flow | `appraisal` | `properties` |
| Runtime permit portal response (`raw/<jurisdiction>/<key>.json` from a live adapter) | Automatic, after a `done` permit harvest | `permits-<jurisdiction key>` | `properties` |
| Vendor-recipe captures made outside the runtime (qPublic and similar), one folder per parcel | `npm run archive -- upload --each` | the recipe source, such as `appraisal` | `properties` |
| Bulk downloads: CAMA or tax-roll CSV, NAL files, GIS layers, registry dumps | `npm run archive -- upload --kind bulk` | `cama`, `nal`, `gis-parcels`, … | `bulk` |
| Bulk permit downloads (`permit-bulk collect --out <dir>`) | `npm run archive -- upload --kind bulk` on the `--out` folder | `permits-<jurisdiction key>` | `bulk` |

Leave out anything derived or secret: transformed ZIPs, lexicon output, CARs, tables, the
linked permit snapshot (`linked-permits.jsonl`, built from bulk downloads that are already
archived), run state, logs, cookies, tokens and session files. Mortgage documents keep
their own bucket (`skills/mortgage-index-harvest`).

## Layout

```text
s3://elephant-oracle-prepare/prepare/<state>/<county>/<source>/
  properties/<parcelKey>/<captureId>/   one capture of one property
      capture.zip | raw.json | page.html, owner.json, sales.csv …
      receipt.json
  bulk/<captureId>/                     one download covering many properties
      parcels.csv, layer.geojson …
      receipt.json
```

Example: `prepare/fl/duval/appraisal/properties/001234-0000/9f2c…e1/capture.zip`.

| Segment | Rule |
|---|---|
| `<state>` | Two lowercase letters (`fl`). The runtime reads it from `COUNTY_STATE_<COUNTY>` or the county permit profile's `stateCode`. |
| `<county>` | The runtime county slug (`duval`, `palm-beach`). |
| `<source>` | Lowercase slug naming where the bytes came from. Keep one key per source across runs. Permits always use `permits-<jurisdiction key>` with the key from the county permit profile, so live and bulk permit downloads for one jurisdiction sit together. |
| `<parcelKey>` | The runtime's `safeKeyPart(<official parcel id>)`: the id itself when it is path-safe, otherwise a cleaned form with a short hash suffix. It matches the local `artifacts/appraisal/<county>/<jobId>/<parcelKey>/` folder, so one parcel's appraisal and permit downloads share a key. |
| `<captureId>` | SHA-256 of the capture's file list: one `<sha256>  <name>` line per file (`sha256sum` format), sorted by name in byte order. |

Recompute a `captureId` from inside a capture folder:

```bash
find . -type f ! -name receipt.json | sed 's|^\./||' | LC_ALL=C sort \
  | while read -r f; do shasum -a 256 "$f"; done | shasum -a 256
```

Because the folder is named by its content, archiving the same bytes again changes
nothing, and a changed page gets a new folder next to the old one. Every object is written
with `If-None-Match: *`, so nothing is ever overwritten. When the same content is archived
twice, the first receipt stays, keeping the first capture time.

## `receipt.json`

Written after all of the capture's files. **A folder without `receipt.json` is incomplete:
archive it again.**

| Field | Meaning |
|---|---|
| `schema` | `oracle.prepare-receipt.v1` |
| `state`, `county`, `source`, `kind` | The key segments above |
| `parcelId`, `parcelKey` | The official parcel id and its key (`null` for `bulk`) |
| `captureId` | The folder name |
| `capturedAt` | When the source was fetched (UTC). In a backfill, the original download time if known, else the file's modification time. |
| `archivedAt` | When the archive write happened |
| `tool` | What produced the files: `oracle runtime capture (fetch)`, `permit adapter accela`, `qpublic recipe`, `permit-bulk collect arcgis-layer` … A backfill adds `(backfill)`. |
| `request` | The source request (method, URL, query, body), when known. `Cookie`, `Authorization` and API-key headers are always dropped. |
| `notes` | Free text, such as the permit parcel identifier, a layer's `where` clause or the reason a capture time is estimated |
| `files[]` | `name`, `bytes`, `sha256` and `contentType` for each file |

## Permits

Permit data arrives in two ways, and both end up in the same `permits-<jurisdiction key>`
folder:

```text
live portal adapter (PermitHarvest, one parcel)          bulk collector (permit-bulk collect)
  raw/<jurisdiction>/<key>.json                            <out dir>/ (pages, CSV, JSON, layers)
        │ automatic after a done harvest                         │ npm run archive -- upload --kind bulk
        ▼                                                        ▼
  permits-<j>/properties/<parcelKey>/<id>/raw.json         permits-<j>/bulk/<id>/<files>
                                                                 │
                                         permit-bulk snapshot → linked-permits.jsonl (derived, not archived)
                                         PermitHarvest reads it (mode "bulk-linked", not archived again)
```

- **Live adapter:** `raw.json` holds the portal's search references, the detail payloads
  and any failures for one parcel. A `blocked` or `failed` harvest is not archived. It is
  archived on the next `done` harvest.
- **Bulk collectors:** after every `permit-bulk collect`, archive its `--out` folder under
  the jurisdiction the source belongs to. Put the collector and its flags in `--tool` and
  `--notes` (for example `--tool "permit-bulk collect arcgis-layer" --notes "where=ISSUED>=2015"`).
  A county-wide source that serves several jurisdictions uses the key of the issuer that
  publishes it.

## Write

The runtime archives captures on its own; `PREPARE_ARCHIVE=off` is only for tests and
offline experiments, and the data must be backfilled afterwards. A capture whose upload
fails is retried as its own step and does not refetch the source. Writers need
`s3:PutObject` on `arn:aws:s3:::elephant-oracle-prepare/prepare/*` in the Prism account
(`008402584743`).
A machine running under another account needs a bucket-policy grant for its role: ask a
Prism Team Member and do not mine with the archive off.

Check access with the profile you selected and verified for the Prism account. The first
command must print `"008402584743"`; stop and pick another profile if it prints anything else:

```bash
AWS_PROFILE=<selected-profile> aws sts get-caller-identity --query Account   # must be "008402584743"
AWS_PROFILE=<selected-profile> aws s3api head-bucket --bucket elephant-oracle-prepare
```

Upload from `skills/use-oracle/runtime`:

```bash
# one download covering many properties
npm run archive -- upload --state fl --county duval --source cama --kind bulk \
  --dir <folder> --tool "county CAMA export" --request-url <download URL>

# one property's files
npm run archive -- upload --state fl --county duval --source appraisal --kind properties \
  --dir <folder> --parcel <official parcel id> --tool "qpublic recipe"

# a folder with one subfolder per property, each named by its official parcel id
npm run archive -- upload --state fl --county duval --source appraisal --kind properties \
  --dir <folder> --each --tool "qpublic recipe"
```

## Backfill

Backfill anything mined before the archive existed, or with it off. Every step is safe to
re-run: content that is already archived is skipped.

1. Confirm access (above) and the county's state.
2. **Runtime data on a mining machine**: every appraisal `capture.zip` and every `done`
   permit `raw.json` under `DATA_DIR`. Count first, then archive:

   ```bash
   DATA_DIR=<runtime data dir> npm run archive -- backfill --county duval --dry-run
   DATA_DIR=<runtime data dir> npm run archive -- backfill --county duval [--job <jobId>] [--parallel 16]
   ```

   The parcel id comes from the capture's `property_seed.json` or the parcel's
   `ready`/`eligibility`/`dead`/`failed`/`invalid` marker. `skippedExamples` lists files
   without one: archive those with `upload --parcel`.
3. **Recipe captures and older download folders**: `upload --each` (one subfolder per
   parcel) or `upload --parcel`. Rename subfolders to the official parcel id first. When the
   download time is known, pass it as `--captured-at <ISO>`; otherwise the newest file time
   is used and `--notes "capture time estimated from file times"` says so.
4. **Bulk files**: one `upload --kind bulk` per download, with the original URL in
   `--request-url`.
5. **Verify** one source at a time. Count receipts and compare with the ledger or seed count:

   ```bash
   AWS_PROFILE=<selected-profile> aws s3 ls --recursive \
     s3://elephant-oracle-prepare/prepare/fl/duval/appraisal/properties/ | grep -c '/receipt.json$'
   ```

## Read back

- **Latest capture of a parcel:** list `prepare/<state>/<county>/<source>/properties/<parcelKey>/`,
  read each `receipt.json` and take the newest `capturedAt`. Then
  `aws s3 cp --recursive s3://elephant-oracle-prepare/<that prefix>/ <dir>`.
- **Bulk downloads of a source:** list `…/<source>/bulk/` and read the receipts.
- An appraisal `capture.zip` is byte-identical to what transform reads. Put it at
  `artifacts/appraisal/<county>/<jobId>/<parcelKey>/capture.zip` and the runtime
  re-transforms it without fetching the source.
- Never list a whole county or state prefix to count progress: that is millions of keys.
  Counts come from the ledger and the progress store.
