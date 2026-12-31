# Tarrant County, TX permits

Permit sources and lexicon rules for `TX/tarrant/property_improvement`. Tarrant has no
county-wide permit source: every city issues its own, so permits are collected one issuer
at a time, grouped by vendor (playbook step 4,
[`permit-coverage-playbook.md`](../../../../reference/permit-coverage-playbook.md)).

| File | What it holds |
|---|---|
| [`sources.json`](./sources.json) | Every issuer: vendor, collector, tenant, status (`harvested`, `blocked`, `not_built`, `no_public_source`), history start, the 2026-11 counts, blockers and unblock options |
| [`classify.mjs`](./classify.mjs) | Permit type / status → lexicon `improvement_type`, `improvement_action`, `improvement_status`; the `notImprovementTerms` list |
| [`plan.template.json`](./plan.template.json) | Snapshot plan for the harvested issuers; copy it beside the run's `parcel-index.csv` and `rows/` |
| [`scripts/`](./scripts/README.md) | The 2026-11 and 2026-12 run scripts: collect, normalize, match, build and verify the group, upload, report catalog rows, and archive to `s3://elephant-oracle-prepare` |

## Re-mine

Run from `skills/use-oracle/runtime/`. Collectors send the runtime's own user agent, one
request at a time; a refusal, login or challenge stops the run (exit 3). Classify a
refusal with [`source-access.md`](../../../../reference/source-access.md) before you record
an issuer as blocked.

1. **Parcel index.** From the published `TX/tarrant/county` group, write
   `parcel-index.csv` (`parcel_id,address,zip,scope`), `scope` being the issuer's
   `jurisdictionKey` for parcels whose situs city is its `tadCity`. Write one situs address
   per line per city (`addresses/<jurisdictionKey>.txt`) and the distinct street names
   (`streets/<jurisdictionKey>.txt`, `mygovStreetCore` of each street).
2. **MyGov issuers** (`vendor: mygov`): no list of all permits, so collection follows the
   address list.

   ```bash
   node bin/permit-bulk.mjs collect --collector mygov-locations --tenant mansfield_tx \
     --addresses addresses/mansfield.txt --out raw/mansfield
   ```

3. **EnerGov issuers** (`vendor: energov`): one query returns at most 10,000 hits.
   Collect a small tenant whole; the collector refuses (exit 4) a tenant over the window.
   Split a large one (`split: keywords`) by street, then by address for a street still
   over the window:

   ```bash
   node bin/permit-bulk.mjs collect --collector energov-search \
     --base-url https://egov.gptx.org/EnerGov_Prod/SelfService --tenant-name GrandPrairieTXProd \
     --keywords streets/grand-prairie.txt --fallback-addresses addresses/grand-prairie.txt \
     --out raw/grand-prairie
   ```

4. **Prepare rows** with the Tarrant classifier (`--vendor energov-keywords` for a
   keyword-split tenant):

   ```bash
   node bin/permit-bulk.mjs prepare --vendor mygov --in raw/mansfield \
     --out rows/mansfield.ndjson --classifier counties/tarrant/permits/classify.mjs
   ```

5. **Snapshot** with the plan, then `improvement-group`; read `snapshot-summary.json` for
   links per rule and the truth sample before trusting the `address` rule.

Re-mining an issuer and republishing supersedes the whole group: carry the Fort Worth and
Arlington records forward with the issuer records (the 2026-11 run kept all 1,253,997 of
them with identical record CIDs).

## Known gaps

- **34% of the 2026-11 issuer records have no `improvement_type`** (146,139 of 430,291):
  mostly legacy records with no type text (Grand Prairie, Hurst), but also 16,500
  Mansfield "New Home Permit" and about 15,000 certificate-of-occupancy records.
  `classify.mjs` keeps the published rules; a rule change is a new versioned output.
- **Fort Worth** rows carry no issue, completion or close date.
- **Arlington** history starts 2023-11 (7.1% of parcels have a permit).
- **Keller** before 2024-06 is on eTRAKiT; **Colleyville** has nothing online before
  2020.
- Ten issuers are blocked and five have no public source: see `sources.json` for each
  blocker and its unblock options.
- No contractor, person or license record is written: the vendors' search answers carry
  no license numbers.
