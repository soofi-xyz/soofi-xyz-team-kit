# Tarrant permit run scripts (2026-11 / 2026-12)

The scripts that produced the published `TX/tarrant/property_improvement` group: the
13-issuer gap fill in 2026-11 and the Southlake addition in 2026-12 (Atlas PR 259). They
are kept as the record of that run. For a new run, prefer the runtime collectors in the
parent [`README.md`](../README.md) (`permit-bulk collect` / `prepare` / `snapshot`), which
replace `energov_harvest.py`, `energov_streets.py` and `mygov_harvest.py`.

## Layout

The Python scripts expect to sit in `<work>/code/` and read or write their siblings:

```text
<work>/
  code/          these scripts
  src/<j>/       raw collector output per jurisdiction (pages/, receipts.jsonl, logs)
  raw-runtime/   runtime collector output before conversion (runtime_energov_to_src.mjs)
  out/<j>/       permits.jsonl, matched permits, match_report.json; out/summary.jsonl
  stage*/        group/, CAR, tables, hash CSV, CLI logs, Atlas checkout
```

`<j>` is the issuer's `jurisdictionKey` from [`../sources.json`](../sources.json) with
`-` written as `_`.

## Order

| Step | Script | What it does |
|---|---|---|
| 1 | `energov_harvest.py`, `energov_streets.py`, `mygov_harvest.py` | Collect an issuer into `src/<j>/` (EnerGov whole tenant, EnerGov split under the 10,000-hit window, MyGov per address). Superseded by `permit-bulk collect`. |
| 1b | `runtime_energov_to_src.mjs` | Convert `permit-bulk collect --collector energov-search --keywords` output into the `src/<j>/` layout, rebuilding each request body with `energovPermitSearchBody` so the recorded body hashes match |
| 2 | `normalize.py` | One permit row per source record → `out/<j>/permits.jsonl` |
| 3 | `match.py` | Link permits to TAD parcels (`request_identifier` = TAD account) |
| 4 | `lexmap.py` | Permit type and status → lexicon `property_improvement` fields |
| 5 | `summary.py`, `reconcile_permits.py` | `out/summary.jsonl`; gate checks per issuer |
| 6 | `build_group.py` | Build the group directory (Seed root + Property Improvement per property), carrying the published records forward. Schemas come from `TARRANT_SEED_SCHEMA` and `TARRANT_PI_SCHEMA`: use the latest lexicon manifest, which Atlas `validate` checks against |
| 7 | `validate_records.py`, `verify_cids.py`, `dagcid.py`, `compare_groups.py` | Validate new records against the class schema; check record CIDs; confirm every record of the previous group keeps its CID |
| 8 | Elephant CLI 2 | `validate group`, `hash group`, `validate <car>`, `export-tables`, `upload` |
| 9 | `tables_full_car.mjs`, `car_file_upload.mjs` | From an Atlas checkout: build and upload the full tables CAR (S3 `import=car`) and the plain archive CAR to Filebase. Credentials come from `FILEBASE_*` environment variables only |
| 10 | `count_by_source_key.py`, `permit_sources_catalog.py` | Counts by the progress report's source key; `data/permit-sources.csv` rows and `progress.json` per source for `meet-backfill-progress-report` |
| 11 | `archive_to_prepare.sh` | Archive `src/`, `raw-runtime/`, `out/`, groups, publish dirs and these scripts to `s3://elephant-oracle-prepare/prepare/tx/tarrant/` ([`prepare-archive.md`](../../../../../reference/prepare-archive.md)); `--dry-run` first |

```bash
TARRANT_WORK=<work> AWS_PROFILE=<Prism profile> \
  skills/use-oracle/runtime/counties/tarrant/permits/scripts/archive_to_prepare.sh --dry-run
```
