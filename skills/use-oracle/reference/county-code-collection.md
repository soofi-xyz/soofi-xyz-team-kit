# County code collection

Every script and workflow written while mining a county is saved in
`github.com/elephant-xyz/Counties-trasform-scripts` under `<county>/`, so the next run
of that county, and the next county on the same vendor, starts from working code. Code
that exists only on the mining machine is not done.

## Before writing code

Read the repository on GitHub (`gh api repos/elephant-xyz/Counties-trasform-scripts/contents/<county>`
or the web). The bundled runtime never depends on a clone of it; a checkout is needed only
to open the pull request.

1. Read `<county>/`: its `README.md`, `docs/<county>-sources.yaml` and
   `docs/<county>-county-findings.md`. Reuse or extend what is there. Do not write a
   second fetcher or transform for a source that already has one.
2. For a new source, find the vendor in [`cookbooks/README.md`](./cookbooks/README.md)
   and in the repository's `VENDORS.md`. Start from the listed county's `capture/` and
   `transform/` code and change only what differs.
3. Record in the run report which saved code was reused and what had to change.

## What to save

| Folder | Holds |
|---|---|
| `<county>/README.md` | Sources, data groups and counts, the order of steps for each run, settings, reuse notes |
| `<county>/capture/` | Source fetchers: bulk downloads, layer or API harvesters, browser flows |
| `<county>/transform/` | Raw capture to lexicon records, linking and reconciliation scripts |
| `<county>/pipeline/` | The run order as scripts or workflow definitions: validate, hash, export, upload |
| `<county>/workflows/` | Restate services, workflows or handlers of the bundled runtime that were changed for this county, each with the runtime path it replaces and the kit version it was taken from |
| `<county>/docs/` | `<county>-sources.yaml` and `<county>-county-findings.md` |
| `<county>/tests/`, `<county>/fixtures/` | Tests and one small sample capture per source (under 1 MB in total) |
| `<county>/scripts/` | An existing appraiser page transform; keep it where it is |

Save one-off diagnostic scripts only when they produced a number in the findings.

Save a runtime file only when it was modified for the county. Do not copy the unmodified
bundled runtime. When the change would help every county, open a team-kit pull request for
the runtime as well and link it from the county README.

## What never goes in

- Credentials, tokens, cookies, session files, or the paths of files that hold them.
- Machine paths and user names. Read locations from environment variables and list them
  in the README.
- Scraped data beyond the small fixtures above. Captures live in the prepare archive
  ([`prepare-archive.md`](./prepare-archive.md)); reference them by their
  `s3://elephant-oracle-prepare/…` prefix.
- Archives, tables, logs and run state (they go to the prepare archive).

Before each commit, search the staged files for home-directory paths, key-like strings
and environment files, and remove what is found.

## When to save

Open the county's pull request at the first milestone and push to it at each later one:

| Milestone | Push |
|---|---|
| Pilot passed for a source | Its fetcher, transform, a fixture and the sources catalog |
| Full capture finished | Fetcher changes, measured pacing and throughput in the README |
| Group validated and packed | Transform and linking scripts, the pipeline script, counts in the findings |
| Upload read back, before the Atlas PR | The upload step and anything changed since |
| A source turns out blocked | The probe script and the blocker in the sources catalog and findings |

One pull request per source or logical change. The Atlas county-page PR links to it. A
county is not complete while code written for it is unsaved.

## Reuse index

After the pull request merges, add or update the vendor's line in the repository's
`VENDORS.md` (vendor, how to recognize it, county folder, files to start from). When a
second county uses the same vendor, move what both share into a recipe under
[`cookbooks/`](./cookbooks/README.md) and link the two county folders from it.

## In the report

State the pull request URL, the files added or changed, the saved code that was reused,
and any script left unsaved with the reason.
