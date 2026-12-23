# System county rerun checks (county-pipeline → county-publish)

Run these before a full rerun of counties through System's `county-pipeline` and
`county-publish` flows (Transform elephant engine, Seedless County). They take about an
hour, run no flow, and each one caught a blocker that cost hours in the 23 Dec 2026
lexicon #240 rerun. Any failed check is a stop until it is fixed or a person accepts it.

## 1. What Atlas will accept today

Atlas's check may install the newest elephant-cli rather than a pinned one.

```bash
gh api repos/elephant-xyz/atlas/contents/.github/workflows/validate.yml --jq .content | base64 -d \
  | grep -n -i 'elephant-cli\|releases/latest'
gh release list -R elephant-xyz/elephant-cli --limit 30   # stable releases since the county's last good publish
gh release view <tag> -R elephant-xyz/elephant-cli --json body --jq .body
```

If it installs the latest release, read every release since the county's last successful
publish, looking at changes to `transform`, `validate`, `hash`, `export-tables` and `upload`.
Stop when one changes what Atlas or Filebase accept.

Example: elephant-cli #327 (2.13, 18 Dec 2026) made the CountyTables root a raw block with
no links. Filebase's S3 "import CAR" then rejects a single tables CAR at
`CompleteMultipartUpload` (`InvalidArgument`, HTTP 503), after every part has uploaded.
Tables must be uploaded the way `elephant-cli upload` does: each Parquet part on its own,
plus the raw root block stored and pinned.

## 2. Parcel identity is unique

A Seedless County archive is built with `elephant-cli hash --identity-field parcel_identifier`.
Two records with the same `parcel_identifier` and different facts stop packaging with
`duplicate identity`. Check every split before converting:

```bash
# converted results (or a pilot's): count parcelIdentifier values seen more than once
aws s3 cp <results prefix>/SUCCEEDED_0.jsonl - | python3 -c '
import json, sys, collections
c = collections.Counter(json.loads(l)["parcelIdentifier"] for l in sys.stdin if l.strip())
d = {k: v for k, v in c.items() if v > 1}
print("records", sum(c.values()), "duplicate ids", len(d), "records on them", sum(d.values()))'
```

Before converting, run the same count over `parcel_identifier` in each zip's `parcel.json`
for the split. Any duplicate is a stop: decide the identity with the data owner first.

Example: Wake NC had 18,201 accounts (REID) sharing 1,078 PINs, mostly condos. The
county now uses the REID as `parcel_identifier`.

## 3. Captures are labelled

Open one input zip per county:

```bash
unzip -p <zip> captures.json | python3 -m json.tool | head -40
unzip -l <zip>
```

Every capture needs a `contentType` that matches its bytes. `county-strip` learns only
`text/html` or `application/json` pages and decides the type from that field.

Example: Clark NV saved JSON API responses as `captures/<name>.html` with no
`contentType`, so both strip attempts learned from 0 pages.

## 4. Sizes fit downstream limits

Estimate, from a pilot package or the last publish, `county.car` and the tables size
per county, and the result data a full run adds under System's batch results. Compare
with:

- Report sources that scan result files (`maxScanGiB`). On 23 Dec, County repair
  froze when `parcel_runs` reached 44 GiB against a 40 GiB limit.
- Filebase uploads: a single object or CAR import, part counts, and run time per upload.

## 5. Real failure rate

Run about 1,000 parcels per county locally through the path Transform runs:
`elephant-cli transform --embed-captures --offline` → `validate` → `hash`, on the
pinned lexicon cache. 20 parcels hide address-rule gaps that fail thousands of parcels in
a full run.

## 6. Flow behaviour to plan for

- **Zero tolerated failures in a batch Map.** One parcel that always returns HTTP 502
  stops the county, and every redrive repeats it. Find the parcel, then re-run the
  remaining parcels without it.
- **FixWithAgent waits for a person.** When the repair agent can't fix parcels, it
  opens an Asana task and the run waits. To avoid waiting hours, publish from the
  converted parcels: list only parcels with a successful result, because packaging
  refuses a county with more than 10 listed parcels missing.
- **Connect's 503 handling.** Connect classified every HTTP 503 as retryable `Throttled`.
  An `InvalidArgument` 503 is permanent, so read the error code before redriving a
  publish.
