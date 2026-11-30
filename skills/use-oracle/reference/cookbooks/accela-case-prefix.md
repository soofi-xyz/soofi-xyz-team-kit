# Accela Citizen Access: bulk enumeration by case-number prefix

Permit portal used by many counties and cities. This recipe is the **bulk** route for an
agency whose general search has no date range and no export. Per-parcel live search is the
`accela` adapter (`skills/county-permit-adapter/SKILL.md`). Ported from the Gwinnett County,
GA collection (2026-11); the collector is tested with fixtures only in this runtime.

## URLs

- Search form: `https://aca-prod.accela.com/<AGENCY>/Cap/CapHome.aspx?module=<Module>&TabName=<Module>`
- Record page: `…/<AGENCY>/Cap/CapDetail.aspx?Module=<Module>&TabName=<Module>&capID1=…&capID2=…&capID3=…&agencyCode=<AGENCY>`

Find the agency code and module from the agency's "search permits" link. Find the
case-number series (for Gwinnett `BLD<year>-<5 digits>`) from a published report or one
record page.

## Access

- Public form, no login. Read the agency's terms and `robots.txt` first; if the form shows a
  CAPTCHA, a login, or a bot challenge, the source is blocked: stop.
- One request at a time, 2 s apart by default (the collector refuses under 1 s), the
  runtime's own user agent. `Retry-After` is honoured. A login redirect, challenge page or
  401/403 stops the run with exit 3 and leaves the year unfinished.
- Do not run two collectors against the same host at once.

## How the enumeration works

- The general search accepts a partial permit number. A four-digit block
  (`BLD2012-0000`) returns at most ten case numbers on one result page, so no paging is
  needed. The collector walks blocks upward and stops a year after `missStop` (default 30)
  empty blocks in a row.
- A search with exactly one hit redirects to the record page; the collector reads it as a
  one-row result.
- The form is ASP.NET: every search posts the hidden fields of the page before it. The
  collector refetches the form when a response carries no result grid.
- Output: `grid/<year>/<batch>.ndjson.gz` with a receipt per batch and `DONE.json` when the
  year finished; then `detail/<year>/…` for the rows the county plan selects. Reruns resume.
  The snapshot builder reads only finished years.

## What the pages print

- Grid: case number, date (the record's **opened** date, not an issue date), record type,
  status, address.
- Record page: parcel number, type of work, census code and use for most records. Kept:
  those labelled fields only. Not stored: applicant, owner, licensed professional, contact.

## Status

The status is the record's current state, not a history. Decide per agency which states
mean an issued permit and keep the rest out or separate. Gwinnett: Issued / Final /
CO Issued, Renewed, Extended and Completed are used; Expired keeps no lexicon status;
`Closed` alone does not say the permit was issued, so it is an optional source.

## Throughput

At 2 s per request one year of about 10,000 case numbers is about 1,000 searches plus one
detail request per usable row: several hours per year. Plan the run by year and resume.

## Run

```bash
node bin/permit-bulk.mjs collect --county <key> --step county-accela \
  --source-dir <dir> --years 2012,2013 [--detail] [--include-closed]
```
