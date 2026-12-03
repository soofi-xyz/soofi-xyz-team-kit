# Pipeline reporting (team data-mining process)

How a county moves through the team's data-mining pipeline, and how the Console sees each
stage. The Oracle agent's completion contract states the rules; this file holds the stage
table and the commands.

## Six stages per county

| # | Stage | Where the data is | Done when | Who |
|---|---|---|---|---|
| 1 | **Local** | The miner's machine only (`DATA_DIR`) | Readiness, mapping, ~25-parcel pilot, collect, convert, validate, CAR packed, tables exported | Oracle |
| 2 | **IPFS** | Filebase bucket `elephant-oracle-county-repair` | Archive root and tables root both read back through a public gateway | Oracle |
| 3 | **GitHub · Atlas** | Atlas PR touching only `counties/<STATE>/<county>.json` | PR merged with `validate` green | Oracle opens; the miner merges |
| 4 | **GitHub · IPNS** | Org `elephant-atlas` Filebase, `index.json`, global IPNS | The global IPNS index contains the county | Atlas publish job |
| 5 | **Persist · MCP** | Persist | Load finished in System flow `atlas-county-persist-load` | A Prism Team Member |
| 6 | **Persist · Metrics** | Persist | County metrics computed from the load | A Prism Team Member |

A county counts as **published only at stage 4**. A merged PR without the repointed IPNS is
stage 3.

- **Stage 2:** start the upload as soon as the CAR and tables validate; it needs no human
  go-ahead. Run one large upload at a time. When an upload or readback fails, retry at
  15, 30 and 60 minutes, then stop and report it. Never open the Atlas PR before both
  roots read back (`car-publication.md`).
- **Stage 3:** one county per PR. Request review from the code owners `movsiienko`,
  `samandun` and `mrndacreative`, and link the PR in the county's Asana story. One
  approval is enough; the miner merges once `validate` is green. Oracle never merges.
- **Stage 4:** the publish job copies both roots to `elephant-atlas`, rewrites
  `index.json` and repoints IPNS; a large county takes 50–100 minutes. A failed copy is
  retried hourly by the publish-retry job; an automatic revert is a failed publication.
- **Stage 5:** a Prism Team Member releases loads into `atlas-county-persist-load`, at most
  four at once. Oracle does not start loads.
- **Side lane:** HOA data goes straight to Persist through `/persist/validate` and
  `/persist/ingest`; it never goes to Filebase, IPFS or Atlas. Mortgage data is not a side
  lane: it is its own data group and runs stages 1–4 like county data, ending at the Atlas
  publication (`mortgage-index-harvest/reference/mortgage-transform.md`).

## Before mining

1. Take counties from Opendoor's 500-county schedule.
2. **Claim the county in Asana.** Search for the county. If someone has a story for it or
   has already mined it, stop and report who. Otherwise create or take the story and assign
   yourself (the miner). Without Asana access, ask the miner to claim it and wait.
3. **Publish-queue gate.** If any packed county is stuck in stages 2–4 (upload or readback
   failing after the 60-minute retry, an Atlas PR red or waiting, a publish job not
   repointing IPNS), start no new mining. Unblock it or report it first.
4. **Register the official parcel count** (below) and keep the coverage push installed
   (`bootstrap-oracle-infra`).

## Mine exit check and stops

Leave stage 1 only when the mined count is within 2% of the official parcel count, or the
cause of the gap is written down in the county findings. Data that is only for sale or
needs a purchase, form, or records request is never mined: record it blocked with
`blocked_reason: paid` or `request-only` and count it as an explained gap. Stop and alert a
Prism Team Member when the parcel backbone itself is paid or request-only, a lexicon gap
appears, or the count gap is unexplained or above 100% of the official count.

## How the Console sees progress

The Console's `county-coverage-persist` report (Pipeline tab) reads repository
`prismteam-ai/meet-backfill-progress-report`, directory `county-coverage/`. Its **Local**
column is mined ÷ official parcels.

- **While a run mines**, the exporter reports the Oracle run's validated count (parcels
  with `ready.json`, which is written only after validation passes) and the Pipeline
  stage reads **Mining (in progress)**
  (`prismteam-ai/meet-backfill-progress-report#153`, merged).
- **Once the County group is packed** (every gate passed, `.car` and
  `tables-export.json` under `publish/<county>/<jobId>/county/`), the finished
  `properties` count replaces it
  (`prismteam-ai/meet-backfill-progress-report#152`, merged).
- Only the county's own seed (`seeds/<county>.csv`) counts. Trial jobs (`pilot-`,
  `smoke-`, `sample-`, `test-`, `dev-`) never count, and a job with no run manifest yet
  counts only when named `full-<YYYYMMDD>` (`county-ingest-run` §3).

### Coverage push (every mining machine)

An hourly job runs `export_local_inputs.py --push`, which commits
`county-coverage/local-inputs/<machine-id>.json` to branch `county-coverage-inputs`. The
exporter reads Oracle runtime data dirs from `ORACLE_DATA_DIRS` (colon-separated) and
installs on an Oracle-only machine (no repair directory needed). It needs a Python with
`duckdb`; system Pythons on Arch, Debian 12+ and Homebrew refuse `pip install`, so use a
venv and pass it as `PYTHON`:

```bash
python3 -m venv ~/.local/share/county-coverage-venv
~/.local/share/county-coverage-venv/bin/pip install duckdb
# check prerequisites first, then install
gh api repos/prismteam-ai/meet-backfill-progress-report/contents/county-coverage/install-autopush.sh \
  -H 'Accept: application/vnd.github.raw' \
  | PYTHON=~/.local/share/county-coverage-venv/bin/python ORACLE_DATA_DIRS=<runtime>/data bash -s -- --dry-run
gh api repos/prismteam-ai/meet-backfill-progress-report/contents/county-coverage/install-autopush.sh \
  -H 'Accept: application/vnd.github.raw' \
  | PYTHON=~/.local/share/county-coverage-venv/bin/python ORACLE_DATA_DIRS=<runtime>/data bash
```

`<runtime>/data` is the absolute runtime `DATA_DIR`. If the installer refuses, fix what it
lists and run it again.

**Push by hand at milestones** (pilot passed, each finished chunk or each 10% of the seed
validated, appraisal drained, CAR packed, upload read back). Run the installed job once;
it refreshes its clone and pushes with the settings written at install:

```bash
bash ~/code/prismteam/county-coverage-autopush.sh   # beside COVERAGE_CLONE_DIR when that was set
```

**How long the Console takes.** A push reaches the Pipeline tab in two steps:

1. The **County coverage** GitHub workflow merges every machine's file with Atlas and
   uploads the build. Its hourly cron is unreliable, so after a milestone push run it by
   hand:
   `gh workflow run county-coverage.yml -R prismteam-ai/meet-backfill-progress-report`.
2. The Pipeline report (`county-coverage-persist`) refreshes hourly at :12 and takes about
   40 minutes.

So Local trails a push by about an hour. Report the Restate status and file counts as the
current numbers, and the Console as lagging until it catches up.

### Official parcel count

The Local column stays blank until the county has a row in
`county-coverage/parcel-counts.csv`. Once the canonical parcel count is fixed
(`county-seed-data`), open one PR in `prismteam-ai/meet-backfill-progress-report` that adds
the row (keep the state/county order), runs
`python3 county-coverage/persist_feed.py repin --as-of <UTC date>`, and passes
`python3 -m unittest discover -s county-coverage/tests`. State the source layer, the
counted key, and why it matches the seed. Example: PR
`prismteam-ai/meet-backfill-progress-report#151` (Cobb GA). Skip it when the row already
exists.

### Permit sources catalog (`data/permit-sources.csv`)

The Console's **Permits by source** tab (`permit-sources` report) tracks every county's
permit sources — both active portals/archives and blocked or custodian-only sources —
against what is published in Atlas/Persist and what is currently mined locally. Right after
permit-source discovery (`county-discovery`), whenever a new issuing portal or archive is
added, or when a source's access status or blocker changes, open a PR in
`prismteam-ai/meet-backfill-progress-report` updating `data/permit-sources.csv` (skip rows
that already exist and are up to date). Never leave a blocked source only in local notes.

Columns (15, in exact order):
`fips,source_key,source_name,source_type,description,portal_url,key_prefixes,access_status,blocker_reason,verified_at,harvest_mode,date_basis,target_from_date,target_to_date,notes`

- `source_key`: lowercase hyphen slug (`^[a-z0-9]+(?:-[a-z0-9]+)*$`), unique per `fips`.
- `key_prefixes`: pipe-separated canonical prefixes matching the report's DuckDB normalizer
  (`county-coverage/permit_sources_sql.py`):
  - dedicated city/county portal or file archive: `<host>` (lowercase, no `www.`, no `:80`/`:443`);
  - Accela (`aca-prod.accela.com`) and ArcGIS Online (`services[0-9]*.arcgis.com`): `<host>/<agency_or_org>`;
  - OpenGov ViewpointCloud (`*.viewpointcloud.com`): `<host>/v2/<city>`;
  - multi-tenant portals (`us.cloudpermit.com`, `mgoconnect.org`, `app.vertexplans.com`, `vertexplans.com`): `<host>/@tenant=<slug>`.
- `access_status`: `active` | `blocked_captcha` | `blocked_login` | `custodian_only` | `unavailable`.
  `blocker_reason` is required when `access_status != active` and must be blank when `active`.
- `source_type`: `city_portal` | `county_portal` | `county_gis` | `open_data` | `file_archive` | `assessor_page` | `records_request` | `other`.
  A `records_request` source is registered as blocked only; Oracle never files the request.
- `harvest_mode`: `date_desc` | `bulk` | `per_parcel` | `file_archive` | `unknown`;
  `date_basis`: `issue` | `application` | `completion` | `any` | `none`.
- `target_from_date` / `target_to_date`: ISO `YYYY-MM-DD` (leave `target_to_date` blank for
  live ongoing portals; set it for retired/closed legacy portals). Never use semicolons `;`
  in any CSV field.

After editing `data/permit-sources.csv`, regenerate `report/permit-sources.json` and run all
checks before committing both files in one PR:

```bash
python3 county-coverage/permit_sources_sql.py
python3 county-coverage/permit_sources_sql.py --check
python3 -m unittest discover -s county-coverage/tests
node --test 'tests/**/*.test.mjs'
```

### Local per-source permit progress (`progress.json`)

While mining, packing, or uploading a permit source — before it is published in Atlas and
loaded into Persist — write a per-source progress file on the mining machine at:

```text
<DATA_DIR>/artifacts/permits/<county>/sources/<source_key>/progress.json
```

(The exporter also reads `<repair_dir>/source/<name>/fetch-progress.json` when it declares
`"source_key"`.)

Schema:

```json
{
  "source_key": "san-antonio-accela",
  "state": "TX",
  "status": "in_progress",
  "records": 42500,
  "properties": 18200,
  "min_date": "2016-01-04",
  "max_date": "2026-11-30",
  "note": "Harvesting 2010-2015 date window",
  "updated_at": "2026-12-01T08:00:00Z"
}
```

- `source_key`: lowercase slug matching `data/permit-sources.csv` (unregistered slugs still
  surface as **Local (unconfigured)** until the catalog PR merges).
- `status`: `in_progress` | `mined` | `packed` | `uploaded` | `blocked`.
- `records`: integer ≥ 0 (permit rows collected so far for this source).
- Optional fields: `state` (2-letter uppercase US state; include it whenever
  `docs/<county>-sources.yaml` is absent), `properties` (distinct linked properties ≥ 0),
  `min_date` / `max_date` (`YYYY-MM-DD`), `note` (short plain-language status, no `;` or `|`),
  and `updated_at` (UTC ISO-8601; falls back to file mtime).

Update `progress.json` at every permit-source milestone (start, each significant batch or 10%,
`mined`, `packed`, `uploaded`, or `blocked`), then run `county-coverage-autopush.sh` and
`gh workflow run county-coverage.yml -R prismteam-ai/meet-backfill-progress-report`. The
workflow publishes the updated CSVs and triggers a `permit-sources` report refresh so the
Console's **Permits by source** tab shows `Permits extracted`, `Local rows`, local status badges
(`Local (in progress)`, `Local (mined)`, `Local (packed)`, `Local (uploaded)`, `Blocked (local)`),
and the **Local** filter pill before Atlas publication.

### Mortgage sources catalog (`data/mortgage-sources.csv`) and document progress (`progress.json`)

The Console's **Mortgages by source** tab (`mortgage-sources` report) tracks every county's
Clerk/Recorder mortgage source — active portals, CAPTCHA/login-blocked portals, and
custodian-only, paid or request-only counties (recorded as blocked, never requested or bought) — with **Documents** downloaded, **Extracted**,
**Index records**, **Doc coverage %**, and **In Persist** loan counts.

1. **Register every discovered or blocked recorder source** in
   `prismteam-ai/meet-backfill-progress-report` `data/mortgage-sources.csv` (13 columns):
   `fips,source_key,source_name,vendor,doc_types,portal_url,index_access,document_access,blocker_reason,verified_at,target_from_date,target_to_date,notes`
   - `index_access`: `active` | `blocked_captcha` | `blocked_login` | `custodian_only` | `unavailable`.
   - `document_access`: `free_pdf` | `free_png` | `blocked_captcha` | `blocked_login` | `paid_only` | `custodian_only` | `unavailable`.
   - `blocker_reason`: required whenever `index_access != active` or `document_access` is not `free_pdf`/`free_png`; blank when both are freely accessible. Never use semicolons `;`.
   - Regenerate and validate before opening the PR:
     ```bash
     python3 county-coverage/mortgage_sources_sql.py
     python3 county-coverage/mortgage_sources_sql.py --check
     python3 -m unittest discover -s county-coverage/tests
     node --test 'tests/**/*.test.mjs'
     ```
2. **Write per-source mortgage document & index progress** on the mining/sync machine at:
   ```text
   <DATA_DIR>/artifacts/mortgage-sources/<county>/<source_key>/progress.json
   ```
   ```json
   {
     "source_key": "duval-acclaim",
     "state": "FL",
     "status": "downloading",
     "index_records": 1510741,
     "documents_downloaded": 53457,
     "documents_extracted": 1200,
     "min_date": "2025-01-01",
     "max_date": "2026-11-26",
     "note": "2025-2026 PDFs stored in S3",
     "updated_at": "2026-12-01T09:00:00Z"
   }
   ```
   - `status`: `in_progress` | `indexed` | `downloading` | `downloaded` | `extracting` | `extracted` | `loaded` | `blocked`.
   - Omitted numeric counters (`index_records`, `documents_downloaded`, `documents_extracted`) are
     preserved across machines during merge, so an index machine and an S3 document-count machine
     do not overwrite each other. Existing `artifacts/mortgage-index` / `artifacts/mortgage-window`
     runs also surface automatically.
   - Push with `county-coverage-autopush.sh` and `gh workflow run county-coverage.yml -R prismteam-ai/meet-backfill-progress-report`
     (which triggers a `mortgage-sources` refresh right after uploading changed CSVs).
3. **Live fleet counts go to S3, not git.** The local `progress.json` above and this git
   catalog are the reviewed registry and per-machine artifact. For the live per-county-year
   download/harvest counts that the Console **Data Mining** dashboard aggregates across many
   operators at once, write the shared S3 progress store
   (`s3://elephant-mortgage-documents-904370092316/progress/<county>-<year>.json`, each
   harvester overwriting its own county-year key) — see
   `../../mortgage-index-harvest/reference/progress-store.md`. Git/PRs are reserved for
   reviewed code and config, not high-frequency operational counts.

## In every status and required report

Name the county's Pipeline stage (1–6) and the Local % (mined ÷ official parcels), and
flag when the Console lags the Restate status or the file counts by more than about an
hour (`monitoring-county-ingestion`). Give it beside the Restate hand-off block from
`npm run status` (`county-ingest-run/reference/full-run-flow-control.md`): the Restate UI
link, the SSH tunnel, the parcels-left query, the Console Pipeline tab link, and (for permit
or mortgage work) the Console Permits by source or Mortgages by source tab link.
