# Shared S3 progress store (live harvest/download progress)

How many operators, each mining a different county on a different machine, report live
harvest and download counts so one Console **Data Mining** dashboard can aggregate across
the whole fleet. This is the live operational feed; it does **not** replace the reviewed
source catalog and stage coverage in `prismteam-ai/meet-backfill-progress-report`
(`../../use-oracle/reference/pipeline-reporting.md`) — see "What this is not," below.

## The convention

Each harvester writes **one small JSON per county-year** to a deterministic key in the same
bucket that already holds the mortgage documents:

```text
s3://elephant-mortgage-documents-904370092316/progress/<county>-<year>.json
```

Example: `s3://elephant-mortgage-documents-904370092316/progress/dallas-2026.json`.

```json
{
  "county": "dallas",
  "year": 2026,
  "downloaded": 53457,
  "indexTotal": 61200,
  "lastUpdatedUtc": "2026-12-02T09:00:00Z",
  "owner": "mac-studio-aya"
}
```

- Required: `county`, `year`, `downloaded`, `indexTotal`, `lastUpdatedUtc`, `owner`.
  - `downloaded`: documents stored to S3 for this county-year so far (integer ≥ 0).
  - `indexTotal`: index records (recorded mortgages) known for this county-year — the
    denominator for the dashboard's coverage %.
  - `lastUpdatedUtc`: UTC ISO-8601 of this write; the dashboard shows staleness from it.
  - `owner`: the operator/machine that owns this county-year (e.g. `mac-studio-aya`,
    an EC2 instance id). It is how the dashboard attributes a county to a miner.
- Optional: `state` (2-letter uppercase), `status`
  (`indexing` | `downloading` | `downloaded` | `extracting` | `extracted` | `blocked`),
  `indexRecords` vs `downloaded` split, `note` (short plain text, no `;` or `|`).

Each update **overwrites its own `<county>-<year>.json` key** — a plain PutObject /
`aws s3 cp`. There is no shared file, no append, no read-modify-write. Because every
county-year is its own key, **N operators mining different counties never conflict**: no
merge, no race, no lost update. Claim and mine one county-year per owner, the way counties
are claimed in Asana (`../../use-oracle/reference/pipeline-reporting.md`); two operators on the
same county-year is a coordination mistake to avoid, not a merge to resolve.

## When to write

- **Periodically during a run** — piggyback on the fleet worker's existing 5-minute
  log-sync (`skills/use-oracle/runtime/aws/worker-run.sh`), or every significant batch /
  ~10% of the county-year. A write is one tiny PutObject, so frequent writes are cheap.
- **On completion** of the county-year (final `downloaded == indexTotal`, or `status`
  terminal), so the dashboard settles on the true totals.

## How the dashboard reads it

The dashboard / report lists only the small `progress/` prefix and reads the handful of
tiny JSONs (one per county-year), then aggregates `downloaded` / `indexTotal` across all
counties and all owners. It **never** does a full LIST of the `documents/` object tree to
count progress: that tree holds millions of keys and the LIST times out. Keeping the live
counts in a separate, tiny prefix is what makes the dashboard fast.

## Rejected alternatives

- **Local-only `progress.json`.** Writing only
  `<DATA_DIR>/artifacts/mortgage-sources/<county>/<source_key>/progress.json` on the mining
  machine (`../../use-oracle/reference/pipeline-reporting.md`) cannot aggregate across the
  fleet: one dashboard host can read its own disk but not the other operators' local files,
  so it never sees counties mined on other machines. Fine as a per-machine artifact; not a
  cross-fleet feed.
- **PR + workflow.** Committing live counts to a git repo
  (`prismteam-ai/meet-backfill-progress-report`) and running `county-coverage.yml` is wrong
  for high-frequency operational data: git and PRs are reserved for **reviewed** code,
  config and schema changes. Live counts updated every few minutes across many machines
  create constant merge churn and review overhead, and the report lags the run by about an
  hour. Keep git for the reviewed mortgage **source catalog** (`data/mortgage-sources.csv`)
  and published stage coverage; keep the live counts in S3.

S3 is the right plane because it is the data plane every miner already has: the same bucket
and credentials used to store the documents, reachable from any operator's machine and from
the dashboard, with no shared-write contention when each county-year owns its own key.

## What this is not

This store is only the live download/harvest counts. The reviewed source registry
(`data/mortgage-sources.csv`: which recorder, access status, blockers) and the published
pipeline-stage coverage still live in `prismteam-ai/meet-backfill-progress-report` and are
updated by PR exactly as `../../use-oracle/reference/pipeline-reporting.md` describes. Register
and block sources there; emit live counts here.

## Tooling (follow-up)

The write should become automatic rather than manual. The `mortgage-documents` download
command (`skills/use-oracle/runtime/src/mortgage/documents.mjs`) already knows the
per-county-year index total and how many documents it has stored as it resumes; it (or the
fleet `worker-run.sh` periodic log-sync, which already runs `aws s3 sync` every 5 minutes)
should emit `progress/<county>-<year>.json` with the counts above. Until that lands, write
the file by hand at the milestones in "When to write."
