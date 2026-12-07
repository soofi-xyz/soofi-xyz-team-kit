# Permit coverage playbook

Use this when a county's permit coverage is low, and when planning permit sources for a
new county. **Coverage** is the share of the county's properties with at least one linked
permit. The techniques come from the Tier 0 counties; the figures are Console coverage on
2026-11-30 and are evidence that a technique worked there, not targets.

This page adds to, and never replaces:
[`../../county-discovery/SKILL.md`](../../county-discovery/SKILL.md) (source catalog),
[`readiness-and-completeness.md`](./readiness-and-completeness.md) (permit readiness gate,
issuer and secondary copies),
[`source-access.md`](./source-access.md) (access rules, classifying a refusal),
[`../../county-permit-adapter/SKILL.md`](../../county-permit-adapter/SKILL.md) (vendor
modules, bulk snapshots) and
[`permit-evidence-preflight.md`](./permit-evidence-preflight.md) (what a permit may be
used to conclude). Keep county URLs, field maps and thresholds in the county's sources
catalog and permit profile, not here.

## Access

The access rules for every permit source are the kit's own:
[`source-access.md`](./source-access.md). This page sets none. Classify a refusal there
before you record a jurisdiction as `blocked`, then keep it visible in coverage with the
reason and move to the next source in the checklist.

The bulk collectors (`runtime/src/permits/bulk/`, CLI `runtime/bin/permit-bulk.mjs`) are
built conservative, as defaults in code:

- they send the runtime's own user agent (`PermitHttpClient`);
- one request at a time, with a minimum gap per collector (`permit-bulk collectors`
  prints it); `--delay-ms` can only lengthen the gap;
- `Retry-After` is honoured on 429 and 5xx;
- a 401 or 403, a login redirect, or a CAPTCHA or challenge page stops the run
  (`BulkSourceStop`, exit 3). The run is resumable, and a stop is not retried.

Use free official sources first. Ask the user before buying data.

## Runtime map

Run commands from `skills/use-oracle/runtime/`. Collectors were tested against fixtures
only; measure the first live run of each on a small slice.

After every `collect`, archive its `--out` folder to the prepare archive under the
jurisdiction's key: `npm run archive -- upload --state <st> --county <slug> --source
permits-<jurisdiction key> --kind bulk --dir <out dir> --tool "permit-bulk collect
<collector>"` ([`prepare-archive.md`](./prepare-archive.md)). Per-parcel responses are
archived by the runtime whatever their status. The linked snapshot is archived as
`derived` by `npm run archive -- backfill` (or `upload --kind derived`).

| Technique | Module or command |
|---|---|
| Whole public layer, with or without geometry | `node bin/permit-bulk.mjs collect --collector arcgis-layer --layer-url <url> --out <dir> [--geometry --out-sr <wkid>]` (`src/permits/bulk/arcgis-layer.mjs`) |
| Trade permits and others by permit-number prefix (Accela) | `collect --collector accela-case-prefix --base-url <url> --agency <code> --series <prefix> --years <YYYY,...> --out <dir> [--detail]` (`src/permits/bulk/accela-case-prefix.mjs`; recipe [`cookbooks/accela-case-prefix.md`](./cookbooks/accela-case-prefix.md)) |
| One issuer's whole list (Tyler EnerGov self-service) | `collect --collector energov-search --base-url <url> --tenant-name <name> --out <dir>` (`src/permits/bulk/energov-search.mjs`); a tenant over the 10,000-hit window exits 4: add `--keywords <streets> [--fallback-addresses <addresses>]` |
| One issuer's permits by address (MyGov) | `collect --collector mygov-locations --tenant <tenant> --addresses <situs list> --out <dir>` (`src/permits/bulk/mygov-locations.mjs`) |
| Collector output to prepared rows (EnerGov, MyGov) | `prepare --vendor energov\|energov-keywords\|mygov --in <dir> --out <rows.ndjson> --classifier <county classify.mjs>` (`src/permits/bulk/vendor-rows.mjs`; example county: `runtime/counties/tarrant/permits/`) |
| Issued-permit reports, council packets, older yearly files | `collect --collector document-list --list <file> --out <dir>` (`src/permits/bulk/document-list.mjs`): each document byte for byte with a receipt |
| Internet Archive copy of an issuer's own report | the same collector; a list line `originalUrl<TAB>captureTimestamp` fetches the raw archived bytes and marks the receipt `archived_copy` |
| Link by printed parcel, then address | `src/permits/address-link.mjs`: exact key in the issuer's area, exact key county-wide, loose key (directions and quadrant dropped), ZIP tie-break, one-letter street in the same ZIP |
| Link by map point inside one parcel | `src/permits/point-in-parcel.mjs` (`point_in_parcel`) |
| Filter records that are not improvements | `src/permits/hygiene.mjs` `createNotImprovementFilter` (plan key `notImprovementTerms`) |
| De-duplicate by permit type + number, first row kept | `src/permits/hygiene.mjs` `dedupeByTypeAndNumber` |
| Build the linked snapshot, with the link rule on every record and a truth sample per rule | `node bin/permit-bulk.mjs snapshot --plan <plan.json> --out <bulk dir>` (`src/permits/bulk/snapshot.mjs`); then `PERMIT_BULK_DIR_<COUNTY>` |
| Weak source kept apart | plan source with `"optional": true` and a `"caveat"`; left out unless `snapshot --include <sourceKey>` |
| Source with no per-parcel search | adapter key `bulk-snapshot` in the permit profile (`src/permits/adapters/bulk-snapshot.mjs`) |
| Snapshot to `property_improvement` files | `node bin/permit-bulk.mjs improvement-group ...` (`src/permits/improvement-group.mjs`); file-level, no Restate stage |

The snapshot plan and the prepared-row shape are in
[`../../county-permit-adapter/SKILL.md`](../../county-permit-adapter/SKILL.md) (Bulk-only
sources). Field names are mapped per vendor (`vendor-rows.mjs`); what a status or type
means in lexicon terms is county work: keep it in the county's classifier with its tests.

## Checklist for low coverage

Work in this order. Stop a step when it is done or blocked, write down the result, and
re-measure coverage per jurisdiction before the next step.

1. **Find the widest single source.** Look for one layer or export that covers nearly the
   whole county across all permit types, usually the county or city-county government's
   own "all permits" layer.
2. **Add trade permits.** Confirm electrical, plumbing and mechanical permits are in the
   harvest, not only building permits. If the portal has no download, search it by
   permit-number prefix, one trade series at a time (`accela-case-prefix` collector).
3. **Use the assessor's or appraiser's copy** to see which jurisdictions and years are
   thin, and as the source only where the issuer cannot be mined.
4. **Harvest each issuer, grouped by vendor.** Every city is its own source. Build one
   adapter per vendor system and run it across every city on that system.
5. **Read reports and archives.** Issued-permit reports, older yearly datasets, council
   packets, scanned reports, and Internet Archive copies of a city's own reports.
6. **Add state and regional records,** labelled as such.
7. **Run a linking pass, measured.** Build the snapshot with the printed-parcel rule
   only, read the truth sample it reports for every other rule, then enable rules one at a
   time in the plan's `linkRules`. Expect a few points at most.

Then apply the [hygiene](#hygiene) rules before anything is counted or published.

## What the top counties have in common

- **One source that covers nearly everything.** Duval (84.4%) rests on one city-county
  "All Permits" layer of 3.65 million records.
- **Trade permits reach far more homes than building permits.** This was the largest
  single gain: Wake went from 23.5% to 81.3%, Mecklenburg from 64.3% to 72.2% (605,919
  new permits). A water heater, panel or air-conditioning replacement has a trade permit
  and no building permit.
- **Prefix search where there is no download.** Search the portal by permit-number
  prefix, per trade letter series and year, and split a prefix further when a result set
  hits the portal's cap (Wake: about 573,000 more permits; also Mecklenburg, Gwinnett,
  Maricopa). Treat a prefix as complete only when its result count is below the cap. The
  `accela-case-prefix` collector searches blocks of ten case numbers, so no block reaches
  the cap, and marks a year finished only when it wrote `DONE.json`.
- **One issuer at a time.** Tarrant gained 13 cities this way, and Dallas grew in suburb
  waves. Cities share vendor systems (EnerGov, MyGov, OpenGov, Accela), so one adapter
  serves many.
- **Linking is the smallest lever.** Better linking of permits already collected adds a
  few points. Find more permits before tuning links.

## Sources

Catalog every source with its issuer, `source_role`, earliest record date and a sample
count, as `county-discovery` requires. Register every discovered and blocked permit source
in `prismteam-ai/meet-backfill-progress-report` `data/permit-sources.csv`, and write
`<DATA_DIR>/artifacts/permits/<county>/sources/<source_key>/progress.json` at each
milestone (`in_progress`, `mined`, `packed`, `uploaded`, `blocked`) before pushing coverage
per [`pipeline-reporting.md`](./pipeline-reporting.md) so the Console **Permits by source**
tab reflects local progress before Atlas publication.

- **Assessor or appraiser copy.** A secondary copy: use it for discovery, cross-checks,
  and jurisdictions readiness records as `issuer_portal_minable: false`. Where it sits
  beside issuer data (Hillsborough, 79.9%; Collin's appraisal-district feed), keep the
  issuer's record and remove the copy's duplicate. Never publish it as the whole county's
  permits.
- **Issued-permit reports.** County weekly or monthly reports cover unincorporated areas
  that have no searchable portal (Maricopa: about 61,000 properties; also Richardson and
  Boulder City).
- **Internet Archive copies.** When a city's live site blocks automation, read the
  Archive's copies of that city's own published reports (Maricopa/Glendale: about 10,000
  properties). Never fetch the blocked live site. Record the archived URL and capture
  date as the source. The `document-list` collector contacts only the Archive for such a
  line and keeps the original URL, capture timestamp and digest in its manifest.
- **Search results that show only the permit number.** Many portals list the permit
  number, and at most its type or status, and keep the dates and details on a separate
  page behind each result's link. Open the detail page of every result and take the
  dates from it; a harvest of the list alone makes dated permits look undated. Check
  one result's detail page on the first sample of every source.
- **Search by each property's own address** when a city offers a search form and no list
  (Apex). This is the slowest route; size it first.
- **Neighbouring issuers.** A parcel on a county line can be permitted by the next
  county's or city's issuer (Durham for Wake parcels).
- **State and regional records.** Water-well driller reports, manufactured-home
  installations and regional septic permits are permits issued by a state or regional
  body (Bexar, Harris, Mecklenburg wells). Label the issuer as that body.
- **Other permit types.** Demolition, right-of-way, and sidewalk or driveway permits are
  improvements to a property and are often in a separate layer.
- **Council packets.** Small cities publish monthly permit tables in council agenda
  packets (Bexar).
- **Scanned reports.** Read them with text recognition, keep the scan and its digest as
  the raw capture, and check a sample by eye before use (Gwinnett/Snellville). The
  runtime fetches the scans (`document-list`); it has no text recognition (see below).
- **Older datasets.** Yearly open-data files and pre-2004 layers hold history the
  current portal dropped (Dallas, Las Vegas).
- **Browser harvest.** Drive a portal through a browser only where its terms allow
  automated access and it shows no challenge (Cobb).
- **Contractor details** come from the state licence board, never from the permit
  (Clark). The contractor rules in `agents/oracle.md` apply unchanged.
- **Code-enforcement cases** are separate records on a property, not permits (Fulton).
  Keep them out of the permit count.

## Linking

Link a permit only when one rule gives exactly one parcel. Keep a permit that matches no
parcel or several parcels in the artifacts as unlinked with its reason, and leave it out
of the linked, published set. Never guess. `permit-bulk snapshot` does this: unlinked rows
go to `unlinked.jsonl` with the reason, and only `parcel` is on until the plan names more
rules in `linkRules`.

Apply rules in this order and stop at the first that matches:

1. **Parcel number** as printed, with only the profile's proven lossless normalization.
   Known variants: a shortened parcel ID (Atlanta: first 14 characters); a retired or
   split parcel number re-joined through the county's address IDs, or kept on the parcel
   it named (Mecklenburg, Clark).
2. **Map point inside exactly one parcel** (Duval: 99.75% correct when tested). Rule
   `point_in_parcel`: refused when the point is in no parcel, in several, or on a
   boundary. Points and parcel polygons must share one coordinate system (`--out-sr`).
3. **Address, unique match only** (Hillsborough: 98.3% agreement with parcel links).
   Link a condo or townhouse permit to the unit named in the address, not the complex
   (Wake: 6,444 units). Where city names repeat or overlap, limit the match to the
   issuing city's tax districts (Fulton).
4. **Extra address rules,** each still requiring a unique match: street name one letter
   off within the same ZIP, highway number forms, an address that is unique in the whole
   county, quadrant or direction dropped (Bexar: 13,419 more properties; Gwinnett's loose
   key matched 117 of 119 on a small truth sample). Rules `address_countywide`,
   `address_loose`, `address_zip`, `address_fuzzy`. Highway number forms, unit-level condo
   links and tax-district limits beyond the issuer's area are not in the runtime.

For every rule:

- Measure it on a truth sample (permits that also carry a parcel number) before use.
  Record the sample size and the agreement rate, and say when the sample is small.
  `snapshot-summary.json` reports `truthSample.<rule> = {sample, agree}` per source.
- Label every record with its source and the link rule that linked it, so a rule can be
  measured, reported and withdrawn later. Snapshot records carry
  `sourcePayload.sourceKey` and `sourcePayload.link.rule`, and they pass unchanged into
  the parcel artifacts `PermitHarvest` writes.

## Hygiene

- **Filter records that are not improvements:** garage sales, special events,
  registrations and licences (Collin removed 6,962). Keep the filter list in the county's
  snapshot plan (`notImprovementTerms`; default: garage sale, special event,
  registration, matched on the permit type).
- **De-duplicate** by permit type plus number within a source, across sources, and
  against everything already published for the county. The snapshot keeps the first row
  per issuer, so list the issuer's source before any copy of it. It does not read what
  is already published; pass those keys to `dedupeByTypeAndNumber` (`seen`) in county
  code.
- **Keep weak sources separate.** A source with no date, number or status (a septic
  layer, for example), or a status whose issuance cannot be confirmed (such as "Closed"),
  is optional: store it apart, label it, leave it off by default, and state its caveats
  wherever it is reported. In the plan: `"optional": true` with a `"caveat"` (required);
  every record of it carries `optionalSource` and `sourceCaveat`.
- **Measure a status per year range.** A status that reliably means "issued" in one
  period can mean something else in another. Test it against records with known issue
  dates for each range before trusting it; do not assume.

## Not possible in Oracle yet

Checked at kit 0.225.0 by searching `skills/use-oracle/runtime/`. A technique listed here
needs a reviewed, versioned county tool, or must be reported as not done. Remove a line
when the runtime gains the capability.

- **No text recognition for scanned permit reports.** The runtime has no recognition
  engine and no PDF-text dependency (`package.json`); `document-list` fetches the files,
  and turning a report into rows is county code.
- **No Restate or `PublishGroup` stage for bulk permit snapshots.** `permit-bulk` is a
  set of commands run by hand; `improvement-group` writes files only, and `PublishGroup`
  does not assemble or publish a `property_improvement` group (`services/README.md`).
- **No browser-driven collector for whole lists.** Several vendor adapters start a
  Chromium session per parcel; no collector drives a browser through a portal's list.

Smaller gaps, stated where they apply above: no mapping from ArcGIS, Accela or
document-list output to prepared rows without county code (EnerGov and MyGov have
`permit-bulk prepare`), no de-duplication against already published permits from the
command line, and no highway-form, unit-level or tax-district address rules.

## Report

In the permit coverage section of the required report, add: coverage before and after
each checklist step, the step that produced each gain, every jurisdiction recorded as
blocked with its reason, the truth-sample result for each link rule used, the number of
records filtered and de-duplicated, and any weak source kept and whether it is on.
