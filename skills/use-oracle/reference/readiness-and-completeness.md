# Readiness and completeness

County readiness is **enforced** by
`skills/use-oracle/scripts/validate-county-readiness.py`. A checklist is not sufficient.
`onboard-county`, `county-seed-data`, and `county-ingest-run` (pilot or full) MUST run the
validator and STOP on a non-zero exit.

The machine-readable county source catalog is
`skills/use-oracle/runtime/docs/<county>-sources.yaml` — the same file `county-discovery`
already writes. Do not create `Counties-trasform-scripts/<county>/sources/sources.json`.

Human findings stay in `skills/use-oracle/runtime/docs/<county>-county-findings.md` and are
PR'd to `Counties-trasform-scripts/<county>/docs/`.

Read the YAML catalog before any refresh. When a probe reveals a quirk, incident, or URL
change, update the YAML in the same piece of work.

## County source catalog fields

Record the following in `docs/<county>-sources.yaml`:

- County name, state, canonical slug, and FIPS
- Source snapshot and verification times
- Required history boundary
- Current jurisdictions and required predecessor systems
- Canonical assessed-property source and count (an assessor-maintained layer on the
  county's own ArcGIS server qualifies; record the layer URL, `returnCountOnly` result,
  snapshot time and the egress used to reach it)
- Tax-roll year and preliminary/final/certified status
- Geometry source and feature count
- Parcel identifier formats and exact join keys
- Count discrepancy, explanation, and seed decision
- `parcel.separately_assessed_without_geometry` (`acknowledged` or `none`) when GIS is below assessed
- Appraisal access method and safe throughput
- One permit entry per jurisdiction or delegated authority
- `permits.assumes_unified_countywide_history` (must not be true)
- Official custodian, portal, vendor, tenant/agency identifier, and `portal_kind`
- `source_role` (`primary` = the issuing authority; `secondary` = an appraisal-district,
  assessor, state open-data, or vendor copy) and, for a secondary row,
  `issuer_portal_minable` with evidence
- Record-search / `historical_records` versus application-submission capability
- Anonymous, authenticated, CAPTCHA, manual, or custodian-only access state
- Earliest accessible record date and known exclusions
- Adapter family, reuse decision, implementation status, fixture, and test evidence
- Reported count, enumeration strategy, and enumeration status
- Pagination, result-cap, partition, and drift behavior
- Safe concurrency and full-run estimate
- Publication rights and privacy constraints
- Stack proof: `stack.orchestrator` (`restate`), `stack.restate_admin_url`,
  `stack.services_registered`, `stack.verified_at`, and `stack.publication`
  (`in_scope`, `upload_node`)
- Approved exceptions and unresolved blockers

## County Readiness Preflight

Run the validator after bounded `county-discovery` and catalog updates, and again before
seed, pilot, or full ingestion:

```bash
python3 skills/use-oracle/scripts/validate-county-readiness.py \
  skills/use-oracle/runtime/docs/<county>-sources.yaml
```

**STOP** before `county-seed-data`, adapter pilots/scale-out, or `county-ingest-run` while
any gate is `BLOCKED`. This applies when `onboard-county` is invoked directly.

At intake, automatically begin bounded source/jurisdiction enumeration, adapter
fingerprinting and implementation scaffolds, AWS remote BBB execution setup, stack
proof, upload-node and Atlas-PR readiness checks, and blocked-source recording. These
independent preparation tracks continue while a readiness gate is blocked; bulk traversal
and pilots do not.

Report each gate as:

- `PASS`
- `BLOCKED`
- `APPROVED_EXCEPTION`
- `NOT_APPLICABLE`

A readiness report must name the evidence, blocker owner, required action, and next permissible
automated action.

The validator returns `preparation_allowed`, `execution_allowed`,
`required_blocker_actions`, and `next_automated_actions`. Execute every safe continuation
action while blocked. On PASS, enqueue the next dependency-ready stage from the durable run
manifest without waiting for operator confirmation.

### Jump-of-ingest rules (every county)

Apply these before seed on the county in front of you. They are reusable failure modes,
not a roster of special counties:

- GIS polygons are not the assessed-property population. Compare GIS to the tax roll.
- If counts differ, `parcel.discrepancy_explanation` is required. Above the 2% threshold,
  GIS-only seeding is BLOCKED until an approved exception names the cause, canonical
  denominator, seed decision, excluded population, and coverage effect.
- If GIS is below assessed, set `separately_assessed_without_geometry` so condominium and
  other units without unique geometry are not dropped.
- Enumerate every incorporated, unincorporated, delegated, and predecessor jurisdiction.
  No `needs-review`. A close parcel match does not skip municipal permit discovery.
- Never treat a county one-stop, application-intake, or supplemental-approval portal as
  unified historical municipal permits (`assumes_unified_countywide_history` must not be
  true; `portal_kind` in that family cannot have `historical_records: true`).
- Never treat a secondary copy as the permit source. An appraisal district or assessor
  copies only the permits it needs to value improvements, usually without license numbers
  or fees and over a short window (`portal_kind` `appraisal-derived`, `assessor-copy`,
  `open-data-mirror`, `vendor-aggregate`; `source_role: secondary`). It cannot have
  `historical_records: true`, and it can be a jurisdiction's planned source only when
  `issuer_portal_minable: false` is recorded with evidence. Use it otherwise for discovery
  and cross-checks.

### Parcel readiness gate

- Distinguish assessed tax parcels from GIS geometry features.
- GIS polygons are not automatically the complete property population.
- Compare county appraiser, tax-roll/NAL, and GIS counts when available.
- Use the tax roll or equivalent assessed-property roll as the canonical population unless an
  explicit decision establishes another source.
- Preserve condominium and separately assessed units without unique geometry.
- Join geometry where available; never fabricate it.
- Treat identifiers as strings and preserve leading zeros and punctuation.
- Prove representative identifiers against the owning source.
- Use a configurable discrepancy threshold, defaulting to 2%.
- If sources differ beyond the threshold, stop until the cause, canonical denominator, seed
  decision, excluded population, and coverage effect are documented and approved.
- Never publish a GIS-feature count as complete assessed-property coverage without
  qualification.

### Permit readiness gate

- Enumerate every incorporated, unincorporated, delegated, and required predecessor
  jurisdiction.
- Cataloged jurisdiction count must equal the expected jurisdiction count.
- Classify every jurisdiction as supported, delegated, manual-only, blocked, unavailable,
  excluded, or custodian-only.
- No jurisdiction may remain `needs-review` before full ingestion.
- Prove whether each portal exposes historical permit records, not merely application
  submission or supplemental county approval.
- Identify one authoritative source boundary per jurisdiction and historical period. The
  authoritative source is the issuing authority, not a secondary copy of its permits.
- Record each issuer's earliest record date and a sample count from its own portal so the
  publish gate can compare harvested volume and history against it.
- Every required vendor must have a reusable adapter, test fixture, throughput measurement, or
  explicit implementation plan (`county-permit-adapter` / Accela template / generic path).
- Determine this during initial discovery and start missing adapter scaffolds, fixtures, and
  bounded tests as soon as the source contract is known. Do not wait for parcel ingestion.
- Determine result caps, pagination behavior, date boundaries, record-type partitions, session
  requirements, and anonymous-access limits before scaling.
- Blocked or unavailable jurisdictions must remain visible in coverage.
- For `blocked`, `custodian-only`, and `manual-only` rows, record `blocked_reason`
  (`paid`, `request-only`, `captcha`, `login`, `terms-forbid`, `unreachable`, `not-published`,
  or `adapter-pending` (free public source, scraper not finished)) and leave the row out of harvest. Never catalog a records request,
  access agreement, or purchase as a route: Oracle mines only free, public data that
  does not have to be requested.

### Stack readiness gate

Restate is the only run-state store and files under `DATA_DIR` hold all data. There is no
SQL destination to prove. Before a seed, pilot, or full run, prove the stack through
`bootstrap-oracle-infra` and record it in the catalog:

```yaml
stack:
  orchestrator: restate
  restate_admin_url: http://localhost:9070
  services_registered: true   # `npm run register` lists all 7 services with none missing
  verified_at: "<iso8601>"
  publication:
    in_scope: false            # true when Atlas publication is authorized
    upload_node: null          # required when in_scope is true
```

The gate passes only when `orchestrator` is `restate`, `services_registered` is `true`, and
`verified_at` is set. When `publication.in_scope` is `true`, `upload_node` must name the
publicly reachable upload node. A missing `stack` section is BLOCKED.

A catalog that still carries a `destination:` section (Query DB project, branch, endpoint,
identity sources) gets a non-blocking WARN that the section is obsolete. Delete it when you
next touch the catalog.

Start stack and publication readiness at intake. Verify upload credentials by secret
identifier/availability and a safe runtime check—never by storing values in the source
catalog—and verify Atlas repository access plus the county-page path. If access is missing,
request it immediately and continue independent discovery and adapter work.

### Enrichment readiness gate

BBB and places do not control permit-capture completeness. When a permit prints a
license number, resolve it by official license-detail lookup, then the Sunbiz company.
Use the permit license number, person name, and company name only as DBPR search
keys. Persist company, person, and license from the DBPR record. If DBPR returns no
match, write no contractor, person, or license. Write
`property_improvement_has_contractor` from `property_improvement` to `company` (the
contractor is the company, not a separate class), `contractor_has_license` from
`company` to `license` (relationship objects are only `from` and `to`; the license
id is `license_identifier` on class `license`), and `contractor_has_person` from
`company` to `person` (schema title `company_to_person`; the person is an object
with `first_name` and `last_name`, not a string field, and there is no license field
on the person). Do not classify that lookup as optional enrichment, and do not wait
for a statewide relationship extract before reading permits that already carry a
license.
If `enrichment.bbb.expected_count`
equals `advertised_listing_count`, the catalog must also set `listing_page_cap` and
`cap_acknowledged: true`. Advertised directory totals are not harvestable census counts.

## Readiness validation

The validator fails (`exit 1`) when:

- Required source metadata is missing
- The canonical parcel denominator is unresolved
- A material count discrepancy lacks an approved resolution
- Identifier resolution has not been proven
- Jurisdictions are missing or unclassified
- A central submission portal is incorrectly treated as a historical record source
- A required adapter has no implementation plan
- Enumeration boundaries or result caps are unknown
- Throughput and full-run duration are unknown
- The `stack` section is missing, `orchestrator` is not `restate`, `services_registered` is
  not true, or `verified_at` is missing
- `stack.publication.in_scope` is true without `stack.publication.upload_node`
- A blocked / custodian-only / manual-only jurisdiction lacks a valid `blocked_reason`
- Any jurisdiction plans a `records_request`, `purchase`, or `access_agreement`
- A secondary permit copy is marked `historical_records: true`, or is planned as a
  jurisdiction's source while that jurisdiction's issuing portal is minable or unproven
- BBB `expected_count` copies an advertised listing total without a page-cap acknowledgment
- Publication targets or approvals are missing when publication is in scope
- Existing checkpoints do not match the current source, registry, configuration, or schema
  signatures

## Reconciliation identities

Source totals are claims, not evidence.

For every source or partition, prove:

```text
reported = received + explicit_source_missing

received =
  normalized
  + excluded_nonpermit
  + invalid

normalized =
  unique_logical
  + duplicate_extra

unique_logical =
  linked
  + valid_unlinked
```

A capped, truncated, regressing, duplicated, or unreconciled source must fail closed.

Drive `monitoring-county-ingestion` for artifact vs ledger counts. Map:

- reported → source-claimed totals in the catalog
- received / captured → local/S3 artifact counts
- normalized / unique_logical → transform outputs (`build-county-transform`)
- validated / reconciled → `ready` in the `CountyLedger` summary and ready-marker counts in
  the run manifest from `reconcile-county.mjs` (`county-ingest-run`, Reconcile)
- linked / valid_unlinked → permit link results recorded under `stage: "permits"` (an
  unlinked permit with a reason is a valid unmatched record)
- published → Atlas county page merged, global Atlas IPNS verified, MCP SQL synchronized

## Completeness evidence gates

A county may be marked complete only when all of the following pass:

**BOUNDARY GATE.** Every current jurisdiction and required predecessor system has an
authoritative, explicit source boundary.

**TERMINAL GATE.** No pending, running, cooling, capped, truncated, or retryable work remains.

**RECONCILIATION GATE.** Every source and partition satisfies the reconciliation equations.

**EXCEPTION GATE.** Every missing or failed record is finite, identified, and explicitly
accepted.

**DURABILITY GATE.** Raw snapshot digest, the run manifest
(`data/runs/<county>/<jobId>/manifest.json`), terminal checkpoint, and chunk receipts exist.

**LEDGER GATE.** A strict reconcile passes: `seed = ready + dead + invalid`; every harvested
permit is linked to its requested parcel or unlinked with a reason; every ready parcel's
`ready.json` hash covers its validated `transformed.zip`; tombstoned parcels (ready, then
dead or invalid) are excluded from group directories; zero ledger-vs-file mismatches.

**IDEMPOTENCE GATE.** An identical re-run produces the same logical counts and no duplicate
source or parcel keys.

**QUERY GATE.** Atlas tables reconcile to the validated CARs, and scoped MCP 2.0 queries
succeed from the synchronized Atlas SQL snapshot.

**PROVENANCE GATE.** The completeness flag is derived from frozen manifests — not adapter
counts, dashboard labels, or pilot success.

Never record a source's coverage `expected_count` as if the source were complete unless these
gates pass for that source. Reputation/places gaps (BBB, places) must not silently change
core permit-capture completeness. A missing Sunbiz detail URL or license-detail lookup
blocks automatic identity edges for that permit and enqueues the official lookup. A
missing public-records extract blocks only historical qualification when the permit has
no license number. Neither authorizes a name match.

## Publish fail-closed

Before publication:

- pass `reconcile-county.mjs --strict` and finish identity-edge, roof-age, and enrichment
  reconciliation;
- assemble group directories from ready parcels only (`--assemble <group>`);
- validate every lexicon group;
- pass the permit-coverage gate: every jurisdiction whose issuing portal is minable has
  issuer-sourced rows or a named blocker; no secondary copy is published as a
  jurisdiction's or the county's permits; per-jurisdiction history start and row count are
  compared with the issuer's own portal, and a jurisdiction more than 50% below its issuer
  sample or peer median per 1,000 parcels, or starting after the issuer's earliest record,
  is flagged. Until every minable issuer is harvested, publish permit availability as
  `supported_partial`, never `supported_full`;
- build and validate one CAR per county/data group;
- derive normalized tables only with `elephant-cli export-tables`;
- upload archive and tables roots and perform remote CID readback;
- let `export-tables --atlas-page` write the county group entry;
- merge one Atlas county-page PR only after `validate` passes;
- verify the global Atlas IPNS and synchronize MCP 2.0 SQL.

Publication reads validated group directories, never Restate run state, the ledger, or the
run manifest. Do not upload working, coverage, or ledger artifacts. Do not create a parallel
county registry or pointer.

Apply the atomic completion and snapshot-drift rules in
[`continuous-ingestion.md`](./continuous-ingestion.md). A capture or reconciliation milestone is not
done; completion requires Atlas readback and MCP visibility. A newer reconciled manifest marks
the published Atlas group stale and queues a replacement CAR/table/Atlas-PR sequence; execute
that queue under [`continuous-safe-optimization.md`](./continuous-safe-optimization.md).

Availability must be typed `unsupported`, `supported_partial`, or `supported_full`. Never
represent unsupported access as zero records.

## Failure-mode fixtures

These fixtures prove the jump-of-ingest rules. They are not a list of counties to treat
as special cases. Numbers inside a fixture are illustrative. Always refresh live source
evidence for the county being ingested.

| Fixture | Mode |
|---|---|
| `fixtures/readiness/material-gis-assessed-discrepancy.yaml` | Material GIS vs tax-roll gap; GIS-only seed BLOCKED |
| `fixtures/readiness/unclassified-permit-jurisdiction.yaml` | Parcel PASS; unclassified municipality BLOCKED |
| `fixtures/readiness/unified-portal-not-municipal-history.yaml` | County one-stop is not municipal permit history |
| `fixtures/readiness/secondary-copy-not-permit-source.yaml` | An appraisal-district or other secondary copy is not the permit source while issuer portals are minable |
| `fixtures/readiness/ready-minimal.yaml` | PASS |
| `fixtures/readiness/blocked-without-reason.yaml` | Blocked/custodian/manual-only rows need `blocked_reason` |
| `fixtures/readiness/blocked-with-reason-passes.yaml` | A request-only source recorded as blocked passes |
| `fixtures/readiness/planned-request-or-purchase-blocks.yaml` | A planned records request or purchase blocks |
| `fixtures/readiness/advertised-listing-count-is-not-harvestable.yaml` | Advertised BBB listings are not `expected_count` without a page-cap acknowledgment |
| `fixtures/readiness/stack-ready-publication-in-scope.yaml` | PASS — Restate stack proven, publication in scope with an upload node |
| `fixtures/readiness/stack-missing.yaml` | No `stack` section; BLOCKED |
| `fixtures/readiness/stack-services-not-registered.yaml` | Services not registered with Restate; BLOCKED |
| `fixtures/readiness/stack-publication-without-upload-node.yaml` | Publication in scope without `upload_node`; BLOCKED |
| `fixtures/readiness/legacy-destination-section-warns.yaml` | Obsolete `destination:` section; PASS with a WARN |

Provenance: these modes were learned during 2026 Florida ingests (large GIS-under-tax-roll
gaps with condo/geometry-null units; close GIS/tax-roll match that still required separate
municipal permit sources; central e-permits portals that were not historical coverage) and a 2026 Texas ingest
(an appraisal district's open-data permit copy published as the whole county while city
portals went unharvested).
Keep the rules; do not hard-code those county names into runtime behavior.
