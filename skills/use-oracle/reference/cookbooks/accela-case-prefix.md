# Accela Citizen Access: bulk enumeration by case-number prefix

Permit portal used by many counties and cities. This recipe is the **bulk** route for an
agency whose general search has no date range and no export. Per-parcel live search is the
`accela` adapter (`skills/county-permit-adapter/SKILL.md`). The collector is tested with
fixtures only in this runtime; measure the first live run on one year.

## URLs

- Search form: `https://aca-prod.accela.com/<AGENCY>/Cap/CapHome.aspx?module=<Module>&TabName=<Module>`
- Record page: `…/<AGENCY>/Cap/CapDetail.aspx?Module=<Module>&TabName=<Module>&capID1=…&capID2=…&capID3=…&agencyCode=<AGENCY>`

Find the agency code and module from the agency's "search permits" link. Find the
case-number series (for example `BLD<year>-<5 digits>`; one series per trade where the
agency uses letter series) from a published report or one record page.

## Access

- Public form, no login. Access rules: [`../source-access.md`](../source-access.md).
- The collector sends one request at a time, 2 s apart by default (it refuses under 1 s),
  with the runtime's own user agent. `Retry-After` is honoured. A login redirect,
  challenge page or 401/403 stops the run with exit 3 and leaves the year unfinished.
- Do not run two collectors against the same host at once.

## How the enumeration works

- The general search accepts a partial permit number. A four-digit block
  (`BLD2012-0000`) returns at most ten case numbers on one result page, so no paging is
  needed. The collector walks blocks upward and stops a year after `missStop` (default 30)
  empty blocks in a row.
- The collector builds prefixes as `<series><year>-<4 digits>`. An agency that numbers
  its cases differently needs a change to the collector, with a fixture test.
- A search with exactly one hit redirects to the record page; the collector reads it as a
  one-row result.
- The form is ASP.NET: every search posts the hidden fields of the page before it. The
  collector refetches the form when a response carries no result grid.
- Output: `grid/<year>/<batch>.ndjson.gz` with a receipt per batch and `DONE.json` when the
  year finished; then `detail/<year>/…` for the selected rows. Reruns resume. Map only
  finished years to prepared rows.

## What the pages print

- Grid: case number, date (the record's **opened** date, not an issue date), record type,
  status, address.
- Record page: parcel number, type of work, census code and use for most records. Kept:
  those labelled fields only. Not stored: applicant, owner, licensed professional, contact.

## Status

The status is the record's current state, not a history. Decide per agency which states
mean an issued permit and keep the rest out or separate. A status such as `Closed` alone
does not say the permit was issued: keep those rows as an optional source with a caveat.

## Throughput

At 2 s per request one year of about 10,000 case numbers is about 1,000 searches plus one
detail request per usable row: several hours per year. Plan the run by year and resume.

## Run

```bash
node bin/permit-bulk.mjs collect --collector accela-case-prefix \
  --base-url https://aca-prod.accela.com --agency <AGENCY> --series <prefix> \
  --years 2012,2013 --out <dir> [--module Building] [--detail] \
  [--detail-status "Issued,Final"]
npm run archive -- upload --state <st> --county <slug> --source permits-<jurisdiction key> \
  --kind bulk --dir <dir> --tool "permit-bulk collect accela-case-prefix" \
  --notes "agency=<AGENCY> series=<prefix> years=2012,2013"
```

Archive every finished `--out` folder to the prepare archive
([`../prepare-archive.md`](../prepare-archive.md)).
