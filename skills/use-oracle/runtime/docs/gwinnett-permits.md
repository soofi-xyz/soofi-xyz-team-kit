# Gwinnett County, GA permits (FIPS 13135)

Ported 2026-11-30 from the county's file-based collection work into the runtime's permit
pipeline. Catalog: [`gwinnett-sources.yaml`](./gwinnett-sources.yaml). Profile:
`src/counties/gwinnett/permit-profile.mjs`.

## Shape

Gwinnett's public permit sources are bulk sources: none has a useful per-parcel search.
So every harvestable jurisdiction uses adapter key `bulk-snapshot`; `PermitHarvest` serves
each parcel from the linked snapshot under `PERMIT_BULK_DIR_GWINNETT` and sends no
request.

| Step | Command | Sends requests |
|---|---|---|
| Collect a source | `node bin/permit-bulk.mjs collect --county gwinnett --step <step> --source-dir <dir>` | yes |
| Reports to rows | `node bin/permit-bulk.mjs parse --county gwinnett --step weekly-reports\|snellville --source-dir <dir>` | no |
| Linked snapshot | `node bin/permit-bulk.mjs snapshot --county gwinnett --source-dir <dir> --parcel-index <csv> --out <bulk dir> [--include accela-closed,septic]` | no |
| Lexicon files | `node bin/permit-bulk.mjs improvement-group --bulk-dir <bulk dir> --identity-dir <County group output> --out <dir> --seed-group-cid <cid> --improvement-group-cid <cid>` | no |

Collect steps: `weekly-reports` and `snellville` (`--list <file>` of document URLs, or
`originalUrl<TAB>waybackTimestamp` lines for Internet Archive captures; `--batch <name>`),
`county-accela` (`--years`, `--detail`, `--include-closed`), `lilburn`,
`peachtree-corners` (`--layers <file>`), `county-septic`.

The parcel index is a CSV with `parcel_id`, `address`, `zip` and `tax_district` (the roll's
`DISTNUM`). Routing is by tax district (`permit-routing.mjs`). A county-issued permit on a
city parcel is filed under the parcel's jurisdiction and keeps its own `source_system`.

## Sources

| Jurisdiction | Source | Collector | Notes |
|---|---|---|---|
| Unincorporated | Weekly "Permits Issued" reports (county site 2022-2026; Internet Archive raw captures 2010-2021) | `document-report` | Prints the parcel. Needs `pdftotext` (poppler) for the parse step. |
| Unincorporated | Accela Citizen Access by case-number prefix | `accela-case-prefix` | Fills case numbers the reports do not carry. No issue date. |
| Unincorporated, optional | Accela status `Closed` | `accela-case-prefix` | Off by default. See caveats. |
| Unincorporated, optional | Septic tank record layer | `arcgis-layer` | Off by default. See caveats. |
| Lilburn | Tyler EnerGov self-service search API | `energov-search` | Parcel on some rows, structured address on all. |
| Peachtree Corners | City ArcGIS monthly layers, Sept 2018 to Nov 2021 | `arcgis-layer` | Current BS&A portal is blocked (reCAPTCHA; robots.txt). |
| Snellville | Monthly reports (city site; Internet Archive raw captures) | `document-report` | Scanned: rows come from OCR text boxes. No OCR engine is bundled. |

Blocked or custodian-only (recorded, never worked around): Mulberry (reCAPTCHA), Duluth
and Lawrenceville and Grayson (refuse scripted clients), Suwanee (reCAPTCHA; robots.txt),
Norcross (login), Sugar Hill, Buford, Dacula, Braselton, Loganville, Berkeley Lake, Auburn
(no online records), Rest Haven (issuer not determined).

## Link rules and measured accuracy

Each rule links only on exactly one roll parcel; otherwise the permit goes to
`unlinked.jsonl` with a reason. Every record carries `sourcePayload.link.rule`.

Truth set: the parcel printed in the weekly report (and present on the 2026 roll) against
the Accela address for the same case number. Measured 2026-11-30 by the collection run
(`measure-all.json`); the measuring script is not part of this runtime, and these numbers
are recorded in `src/counties/gwinnett/permits/link-evidence.mjs`, not re-derived by tests.

| Rule | Label | Agreement |
|---|---|---|
| Printed parcel on the roll | `parcel` | not address-derived |
| Exact address key | `address`, `address_countywide` | 46,955 of 47,369 (99.13%) |
| Loose key, quadrant and directionals dropped | `address_loose` | 117 of 119 (98.3%) |
| Loose key on several parcels, one in the printed ZIP | `address_zip` | 10 of 10 |
| Same house number, street one edit away, same printed ZIP | `address_fuzzy` | 147 of 149 (98.7%) |
| Retired printed parcel | printed address, county-wide, rules above | no separate truth set |

Measured and not used: the county address-point layer (793 of 878, 90.3%) and unit links
from it (25 of 30).

## Status handling (county Accela)

| Source status | Record | Lexicon status |
|---|---|---|
| Issued, Final, CO Issued | kept | Permitted |
| Renewed, Extended | kept | Permitted |
| Completed | kept | Completed |
| Expired | kept, raw status `Expired` | none |
| Closed | optional source only | none |
| Applications, voids, withdrawals; registrations without an issued status | not read | |

Weekly report rows are `Permitted` with the printed issue date.

## Optional sources and their caveats

- **Accela `Closed`** (`--include accela-closed`): the status does not say the permit was
  issued or the work finaled. The collection run reported that 74% of Closed records
  appear in the issued reports; that figure is not re-derived here. Records are labelled
  `gwinnett_county_accela_closed_permits`, `optionalSource: true`, with the caveat text,
  and get no lexicon status.
- **Septic tank records** (`--include septic`): a parcel identifier and a document name
  only. No date, no permit number, no status. The lexicon has no septic type, so the type
  is `Plumbing`. Labelled `gwinnett_county_septic_record_permits`, `optionalSource: true`.

To leave an optional source out of the lexicon files after including it in a snapshot, use
`improvement-group --exclude-source <sourceKey>`.

## Measured coverage (collection run, 2026-11-30; not reproduced by this runtime)

Parcels with at least one permit, of 315,343 roll parcels. Cumulative, in the order the
collection run measured them (`measure-all.json`); each step counts only new parcels.

| Step | New parcels | Total | Share | In this port |
|---|---|---|---|---|
| Published before these steps | | 110,779 | 35.1% | yes |
| A. Accela rows collected later, exact rule | 1,886 | 112,665 | 35.73% | yes |
| B. Accela issued: loose key | 28,239 | 140,904 | 44.68% | yes |
| C. Accela issued: ZIP tie-break and one-edit street | 1,444 | 142,348 | 45.14% | yes |
| D. Accela issued: county address-point layer | 553 | 142,901 | 45.32% | no (90.3% agreement) |
| E. Weekly rows with a retired parcel, and city rows, same rules | 133 | 143,034 | 45.36% | yes |
| F. Unit links | 41 | 143,075 | 45.37% | no (25 of 30 agreement) |
| G. Accela status Closed | 5,144 | 148,219 | 47.00% | optional |
| H. Accela Renewed, Extended, Completed | 93 | 148,312 | 47.03% | yes |
| I. Accela Expired | 2,216 | 150,528 | 47.73% | yes |
| J. Septic tank records | 42,037 | 192,565 | 61.07% | optional |

Because steps D and F are left out, this port's totals will be slightly lower than the
table's (at most 594 parcels before overlaps). Unincorporated tax district alone: 43.4%
before these steps, 59.2% after A to I, 72.6% after J.

## What is not written

Contractor, company, owner, applicant, tenant, cost and description are not stored by the
collectors, parsers or snapshot, and the lexicon transform refuses a record that carries
them. Contractor identity comes only from the official licence lookup
(`skills/use-oracle/reference/permit-evidence-preflight.md`).

## Gaps

- No Gwinnett appraisal adapter or County group exists in this runtime, so
  `improvement-group` has no identity files to join until that group is built.
- No Restate stage runs the collect, parse, snapshot or improvement-group steps, and
  `PublishGroup` does not publish this group. The steps are CLI-run.
- No OCR engine is bundled: Snellville needs OCR text boxes produced outside the runtime.
- The collectors are tested with synthetic fixtures. They have not been run live from this
  runtime.
- Listing the report documents (the county's report index, Internet Archive capture
  lists, the Peachtree Corners layer names) is manual: the collect steps take a list file.
