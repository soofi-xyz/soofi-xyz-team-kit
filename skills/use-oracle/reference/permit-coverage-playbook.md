# Permit coverage playbook

Use this when a county's permit coverage is low, and when planning permit sources for a
new county. **Coverage** is the share of the county's properties with at least one linked
permit. The techniques come from the Tier 0 counties; the figures are Console coverage on
2026-11-30 and are evidence that a technique worked there, not targets.

This page adds to, and never replaces:
[`../../county-discovery/SKILL.md`](../../county-discovery/SKILL.md) (source catalog),
[`readiness-and-completeness.md`](./readiness-and-completeness.md) (permit readiness gate),
[`source-access.md`](./source-access.md) (classifying a refusal),
[`../../county-permit-adapter/SKILL.md`](../../county-permit-adapter/SKILL.md) (vendor
modules, bulk snapshots) and
[`permit-evidence-preflight.md`](./permit-evidence-preflight.md) (what a permit may be
used to conclude). Keep county URLs, field maps and thresholds in the county's sources
catalog and permit profile, not here.

## Hard rules

These apply to every step below. Where another page in this kit allows more (the approved
browser profile for a non-interactive challenge, alternate egress, or proxy rotation with
approval in `source-access.md`; a starting concurrency of 2 in `county-permit-adapter`),
follow the stricter rule here for permit coverage work.

- Never work around a CAPTCHA, a login, a bot challenge, `robots.txt`, or terms that ban
  automated access.
- Never change the user agent to get past a refusal, and never use a proxy.
- Open one polite connection per site. Measure before you choose a delay.
- Use free official sources first. Ask before buying data.
- When a source refuses, stop. Record the jurisdiction as `blocked` with the reason (what
  was shown, the date, the URL class) in the sources catalog, keep it visible in coverage,
  and move to the next source in the checklist.

## Checklist for low coverage

Work in this order. Stop a step when it is done or blocked, write down the result, and
re-measure coverage per jurisdiction before the next step.

1. **Find the widest single source.** Look for one layer or export that covers nearly the
   whole county across all permit types, usually the county or city-county government's
   own "all permits" layer.
2. **Add trade permits.** Confirm electrical, plumbing and mechanical permits are in the
   harvest, not only building permits. If the portal has no download, search it by
   permit-number prefix, one trade series at a time.
3. **Use the assessor's or appraiser's copy** to see which jurisdictions and years are
   thin, and as the source only where the issuer cannot be mined.
4. **Harvest each issuer, grouped by vendor.** Every city is its own source. Build one
   adapter per vendor system and run it across every city on that system.
5. **Read reports and archives.** Issued-permit reports, older yearly datasets, council
   packets, scanned reports, and Internet Archive copies of a city's own reports.
6. **Add state and regional records,** labelled as such.
7. **Run a linking pass, measured.** Add link rules one at a time, each tested on a truth
   sample first. Expect a few points at most.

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
  Maricopa). Treat a prefix as complete only when its result count is below the cap.
- **One issuer at a time.** Tarrant gained 13 cities this way, and Dallas grew in suburb
  waves. Cities share vendor systems (EnerGov, MyGov, OpenGov, Accela), so one adapter
  serves many.
- **Linking is the smallest lever.** Better linking of permits already collected adds a
  few points. Find more permits before tuning links.

## Sources

Catalog every source with its issuer, `source_role`, earliest record date and a sample
count, as `county-discovery` requires.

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
  date as the source.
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
  the raw capture, and check a sample by eye before use (Gwinnett/Snellville).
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
of the linked, published set. Never guess.

Apply rules in this order and stop at the first that matches:

1. **Parcel number** as printed, with only the profile's proven lossless normalization.
   Known variants: a shortened parcel ID (Atlanta: first 14 characters); a retired or
   split parcel number re-joined through the county's address IDs, or kept on the parcel
   it named (Mecklenburg, Clark).
2. **Map point inside exactly one parcel** (Duval: 99.75% correct when tested).
3. **Address, unique match only** (Hillsborough: 98.3% agreement with parcel links).
   Link a condo or townhouse permit to the unit named in the address, not the complex
   (Wake: 6,444 units). Where city names repeat or overlap, limit the match to the
   issuing city's tax districts (Fulton).
4. **Extra address rules,** each still requiring a unique match: street name one letter
   off within the same ZIP, highway number forms, an address that is unique in the whole
   county, quadrant or direction dropped (Bexar: 13,419 more properties; Gwinnett's loose
   key matched 117 of 119 on a small truth sample).

For every rule:

- Measure it on a truth sample (permits that also carry a parcel number) before use.
  Record the sample size and the agreement rate, and say when the sample is small.
- Label every record with its source and the link rule that linked it, so a rule can be
  measured, reported and withdrawn later.

## Hygiene

- **Filter records that are not improvements:** garage sales, special events,
  registrations and licences (Collin removed 6,962). Keep the filter list in the profile.
- **De-duplicate** by permit type plus number within a source, across sources, and
  against everything already published for the county.
- **Keep weak sources separate.** A source with no date, number or status (a septic
  layer, for example), or a status whose issuance cannot be confirmed (such as "Closed"),
  is optional: store it apart, label it, leave it off by default, and state its caveats
  wherever it is reported.
- **Measure a status per year range.** A status that reliably means "issued" in one
  period can mean something else in another. Test it against records with known issue
  dates for each range before trusting it; do not assume.

## Not possible in Oracle yet

Checked against `origin/main` at kit 0.205.0 by searching `skills/use-oracle/runtime/`.
A technique listed here needs a reviewed, versioned county tool that writes a bulk
snapshot (`PERMIT_BULK_DIR_<COUNTY>`, `county-permit-adapter`), or must be reported as
not done. Remove a line when the runtime gains the capability.

- **No prefix-search collector.** The backfill strategies are
  `bounded-source-enumeration` and `property-first` (`src/permits/backfill-plan.mjs`); no
  adapter enumerates a portal by permit-number prefix.
- **No text recognition for scanned permit reports.** The runtime has no recognition or
  PDF-text dependency (`package.json`) and no permit module that reads scans.
- **No spatial point-in-parcel link rule.** The ArcGIS adapters request no geometry
  (`returnGeometry: false`) and no permit module tests a point against parcel polygons.
- **No address link rules or link-rule label in the harvest.** `PermitHarvest` links to
  the requested parcel and uses the address only to route a parcel to its jurisdiction
  (`src/permits/harvest.mjs`); the normalized record has no link-rule field.
- **No Internet Archive reader.** No runtime module fetches archived copies.
- **`PublishGroup` does not publish permits.** No stage turns permit artifacts or bulk
  snapshots into a `property_improvement` group (`services/README.md`).

A browser-driven harvest is possible today per parcel: several vendor adapters start a
Chromium session. There is no browser-driven collector for whole lists.

## Report

In the permit coverage section of the required report, add: coverage before and after
each checklist step, the step that produced each gain, every jurisdiction recorded as
blocked with its reason, the truth-sample result for each link rule used, the number of
records filtered and de-duplicated, and any weak source kept and whether it is on.
