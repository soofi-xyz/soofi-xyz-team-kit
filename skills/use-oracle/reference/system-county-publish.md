# Republish a county through System with source documents

How a county is republished by System (story "Publish every source document to IPFS and
Atlas, as a System"), and the rules learned on the first republishes (Denton, Bexar,
Maricopa, Cobb, Wake). Read it before you switch a county's source documents on, start or
redrive `county-publish`, review or merge its Atlas PR, or count a county's source
documents. Oracle's own local publication path stays in
[`car-publication.md`](car-publication.md) and [`pipeline-reporting.md`](pipeline-reporting.md).

## The path

| Step | Where | What it does |
| --- | --- | --- |
| 1 | Transform county option `sourceDocuments` | Per-county switch: embed each parcel's source pages in its property |
| 2 | System flow `county-pipeline` | First step counts every county's source HTML pages (Report `county-source-files`), then converts each parcel |
| 3 | System flow `county-strip` (optional) | Strips page boilerplate before the republish and publishes nothing; the republish writes the strip as `work` records (`stripWork`, section 9) |
| 4 | System flow `county-publish` | Transform packages `county.car` + `tables.car` and the Atlas page; Connect uploads both to Filebase and opens a **draft** Atlas PR (branch `repair/<st>-<county>`) |
| 5 | People | Mark the PR ready, a member of `elephant-team` merges |
| 6 | Atlas `publish.yml` | Pins, indexes, repoints the `elephant-atlas` IPNS |
| 7 | Persist | Registered IPFS index sync copies the new tables into Athena |

Flow sources: `prismteam-ai/county-pipeline-configuration` `system/county-pipeline`,
`system/county-strip`, `system/county-publish` (README of each). Celebi owns their templates
([county flows](../../configure-system-product/reference/county-flows.md)); Kecleon owns the
Transform switch ([county options](../../build-transform-product/reference/county-options.md)).

## 1. Switching source documents on means one republish

- The switch is the Transform SSM parameter `/<stack>/elephant/county-options`
  (`/Transform/elephant/county-options`, us-east-2), keyed by the county's archive
  language, the exact `from` of its mapping:
  `{"counties": {"county-archive-denton-tx": {"sourceDocuments": true}}}`. Missing
  parameter or county means off. No deploy; Transform reads it within 60 s.
- On, Transform passes `elephant-cli package --embed-captures` (each page in `captures.json`
  becomes an individual `source_document`) and `export-tables --decode-source-documents`
  (pages stored as plain text in the tables).
- The pages go **into the property's County data group**, linked from its
  `source_http_request` by `source_http_request_has_source_document`. Every property
  archive and `county.car` root changes, so a county gets its source documents only by a
  full republish: `county-pipeline` over every parcel, then `county-publish`. Turn on
  `stripWork` (and `recordMappedWork`, if wanted) before that run so one republish carries
  the pages and their `work`; never republish twice for one switch.
- Switch a county on only once its transform writes a `source_http_request` for every
  parcel: with `--embed-captures` elephant-cli rejects a parcel without one.

## 2. The page-count step

`county-pipeline`'s first step refreshes Report `county-source-files` and waits for it. The
report counts each county's source HTML pages (`.html`, `.htm`, `.html.gz`) under
`prepare/<st>/<county>/` in the prepare archive, from the newest daily S3 Inventory, into
`report_ledger.county_source_files__html_pages`; the County repair report shows it as
**Source pages**. The run output's `sourcePages.status` is `COUNTED`, `FAILED`, `UNKNOWN` or
`NOT_STARTED`. It is a report, not a gate: the run converts parcels whatever the status.
It counts HTML only, so a county whose published captures are JSON shows few or no source
pages there (section 8).

## 3. Persist refuses table parts over the part size

`export-tables` cuts each table into parts of at most `part_size_bytes` (default
1,073,741,824, 1 GiB). Persist's registered IPFS index sync refuses a tables root with any
part above its declared `part_size_bytes`, keeps the county's previous tables, and the
reports show 0 source documents for it (Bexar and Denton, 12 Dec: `source_document` parts
1.078–1.092 GB). elephant-cli builds older than `e54ada1` (elephant-cli#283) can write
oversized parts; Transform and the county-package image pin `build-e54ada1…` (transform#123,
county-pipeline-configuration#44). Atlas `validate` does not check part sizes.

Before an Atlas PR is marked ready, read the CountyTables manifest, the first block of
`tables.car` (dag-json, `{"codec":"zstd","county_root":…,"label":"CountyTables","part_size_bytes":…,"tables":{…}}`).
`county-publish` leaves it at `runs/elephant-packages/<package_id>/outputs/tables.car` in
Transform's data bucket. The manifest is the first block, so a ranged read of the first
8 MiB holds it:

```bash
AWS_PROFILE=<selected-profile> aws s3api get-object --region us-east-2 \
  --bucket <transform data bucket> --key runs/elephant-packages/<package_id>/outputs/tables.car \
  --range bytes=0-8388607 tables-head.car
python3 - tables-head.car <<'PY'
import json, sys
data = open(sys.argv[1], "rb").read()
start = data.index(b'{"codec"')
doc, _ = json.JSONDecoder().raw_decode(data[start:].decode("utf-8", "replace"))
assert doc["label"] == "CountyTables"
cap = doc["part_size_bytes"]
over = [(name, part["bytes"]) for name, table in doc["tables"].items()
        for part in table["parts"] if part["bytes"] > cap]
print("part_size_bytes", cap, "parts", sum(len(t["parts"]) for t in doc["tables"].values()))
print("OVER" if over else "OK", over)
PY
```

Every `tables.<name>.parts[].bytes` must be ≤ `part_size_bytes`. If the read ends inside the
block (`raw_decode` fails), widen the range. An oversized part means re-package with a
pinned build ≥ `e54ada1`; do not merge.

## 4. The Atlas PR: draft, ready, merge

- `county-publish` opens or refreshes a **draft** PR (Connect `github-atlas`
  `github-open-draft-pull-request`). Automation never marks it ready or merges.
- A person marks it ready only after Atlas `validate` is green and the part-size check in
  section 3 passes. A member of the `elephant-team` GitHub team approves and merges.
  Oracle and Celebi never merge.
- One PR per county; a rerun force-moves the same branch to main plus the new page.

## 5. After the merge

1. **Atlas publish run.** `publish.yml` runs on every push to main under
   `concurrency: publish`: one run at a time, and GitHub keeps only the newest waiting run,
   so a waiting run replaced by a newer one shows **cancelled**. That is normal, not a
   failure. Each run takes main as it is and publishes every root `index.json` does not
   list yet, so the newer run carries the county. Require a **successful** run that
   started after the merge. `publish-retry.yml` (hourly, `:17`)
   starts a run when main holds something unpublished and no merge will; a red
   `left out of the index` job names counties still owed.
2. **Persist indexed the new archive.** Persist syncs `index.json` every 15 minutes. Check
   Athena read-only (workgroup `PersistStack` in soofi-safavi):

   ```sql
   SELECT state, county, data_group, table_name, status, rows, archive_cid, index_cid
   FROM persiststack_registered_ipfs_indexes.index_scopes
   WHERE state = '<ST>' AND county = '<county>' AND data_group = 'county'
   ```

   Done when the rows carry the merged page's new `archive_cid` (the `county.car` root) with
   `status = 'ready'`. The old `archive_cid`, or `pending`/`quarantined`, means not done.
   Report the publish run URL and this result with the county.

## 6. Redrives and reruns

- `county-publish` Connect transaction ids include the roots the step sends (the tables
  upload and the PR include the tables root) and the execution's redrive count
  (county-pipeline-configuration#46; exact format in Celebi's
  [county flows](../../configure-system-product/reference/county-flows.md)). A redrive, or a
  fresh run with a new `tables.car`, starts a new upload and PR job instead of being
  deduped onto the old one; a fresh run of unchanged files reuses the stored job.
- Since connect#65 a repeated job request with the same transaction id for a finished job
  answers the new callback from the stored result. Before it, such a run waited forever
  (Denton and Bexar, 12 Dec). If a run hangs at an upload step, confirm the Connect install
  includes #65.
- Executions keep the definition they started with: after a template fix installs, start
  new runs; redriving an old run replays the old definition.

## 7. Reading source documents back

Read a published source document by CID from our own Filebase account with our
credentials: Connect `filebase` flow `filebase-read-cid` (`as: "block"` for a dag-json
document, `as: "file"` for UnixFS bytes such as a `car`), prismteam-ai/connect-atlas#5. Never
through a public IPFS gateway and never by listing a bucket. Atlas `index.json` and the
county page are the index: take the CID from them (or from Persist's tables), not from S3
paths.

## 8. Counting and reconciling documents

- Documents and parcels are not one-to-one: a parcel can carry several pages, and one
  bulk file covers many parcels.
- Per-page counties (each parcel captured from the source): reconcile published
  `source_document` counts against the county's raw page files in S3.
- Bulk or archive counties (a Transform split of a bulk file): reconcile against the
  properties the archive covers, i.e. the split run's parcel count (`county-publish`
  `parcels`), not against S3 page files.
- Only the content types actually in the published captures matter downstream: read
  `captures.json` in the county's split zips (the parcel list `county-pipeline` ran) to
  learn them, not old raw crawls in the prepare archive. Bexar and Wake publish JSON, Cobb
  HTML. Pick `county-strip` `contentType` and judge the HTML-only Source pages count from
  that.

## 9. Stripping before the republish

- Celebi runs `county-strip` once per county and content type before the republish
  ([county flows](../../configure-system-product/reference/county-flows.md)): HTML counties
  with `contentType: "text/html"`, `threshold: 0.9` (Cobb, 14 Dec); JSON counties with
  `contentType: "application/json"`, `threshold: 1` (7 counties, 14 Dec). A JSON county that
  learns an empty set (Wake) keeps every field; that is correct.
- A strip publishes nothing. The pages' `work` records (`extracted` and `retained`, linked
  to the `source_document`) are published only by the county's republish with Transform's
  `stripWork` (and, if wanted, `recordMappedWork`) county options on: `county-pipeline`,
  then `county-publish`, then the Atlas PR (sections 1 and 4). Set the options, which apply
  within about a minute with no deploy, before starting the republish.
- The HTML Stripping report counts **suspicious** pages (fewer than 10 removed) for
  HTML pages only; every published page is stripped, HTML and JSON alike. Do not read a
  JSON county's missing suspicious count as a missing strip.
