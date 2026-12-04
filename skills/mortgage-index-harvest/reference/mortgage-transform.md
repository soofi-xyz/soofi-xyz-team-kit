# Build and publish a county's mortgage transform

Mortgages are a **data group of their own**, built and published exactly like the county's
other groups: the appraisal transform yields `county`, the permit pipeline yields
`property_improvement`, and the mortgage pipeline yields the mortgage group. Nothing about
the pipeline is special to mortgages. Use the same skills and references the county uses:

| Step | Follow | Mortgage-specific part |
|---|---|---|
| Build the transform | [`build-county-transform`](../../build-county-transform/SKILL.md): the loop, the output contract, validation, coverage proof, replay, the transform PR | Inputs, matching and lexicon mapping (sections 1–5 below) |
| Publish | [`use-oracle/reference/car-publication.md`](../../use-oracle/reference/car-publication.md), once for the mortgage group | Section 6 below |
| Report | [`use-oracle/reference/pipeline-reporting.md`](../../use-oracle/reference/pipeline-reporting.md): stages 1–4, the same rules | Section 7 below |

The transform does two things in one deterministic script: it **matches** each recorded
mortgage to an Atlas parcel, and it **converts** the mortgage into lexicon records inside
that property's output directory. A transform reads only its inputs, so the Atlas data it
matches against is a declared input pinned by CID, not a live lookup.

Never read a mortgage or deed document to match it. Matching uses clerk metadata and Atlas
only. (Reading documents for loan terms is a separate step: `SKILL.md` section 3b.)

## 1. Inputs

| Input | What | Where |
|---|---|---|
| Enriched `index.json` | One per mortgage, with `clerk` and `transaction` sections ([`transaction-harvest.md`](transaction-harvest.md) §6) | `s3://<bucket>/documents/<ST>/<county>/<year>/<instrument>/index.json` |
| Atlas county group | The county's published `county` archive and tables: `property`, `parcel`, `address`, `deed`, `sales_history` and their joins, plus `person` and `company` owners where present. The seed of each property comes from here too | The county page in Atlas (`groups.county`), pinned by CID |
| County profile | Instrument-key parser, name stop-lists, legal parser variant, and the closing and matching rules chosen by measurement ([`transaction-harvest.md`](transaction-harvest.md) §3) | The transform's config |

Record the Atlas CID used and the roll's last sale date with every run. Mortgages recorded
after that date cannot link through a deed until Atlas is refreshed.

## 2. Normalize

- **Instrument key** so neighbours are comparable: Tarrant `D225110278` → (2025, 110278);
  Denton `2025-65774`; Maricopa `YY` + sequence; Duval and Mecklenburg by book/page.
  Atlas instrument numbers carry typos in some counties (Harris `RP-025-…`, `2025-RP-…`):
  normalize both sides.
- **Names:** split person and organisation; person key = surname + first given name;
  organisation key = name without LLC/INC/TRUST/THE noise (`GEIGER PROPERTIES 1 LLC` =
  `GEIGER PROPERTIES I LLC`). Drop lender, MERS, trustee and government-agency names before
  any name comparison.
- **Legal:** parse lot, block, subdivision, section/phase, unit, NCB (Bexar), plat book and
  page (Mecklenburg, Wake). Learn county-specific translations from earlier years only,
  never from the year being linked (Mecklenburg subdivision name → plat book).
- **Address:** house number, full street name, pre-direction, unit, ZIP; strip one
  street-type suffix only. Never use the mailing, return-to or prepared-by address.

## 3. Evidence per mortgage

| Code | Evidence | Strength |
|---|---|---|
| `P` | Parcel number printed by the clerk (Duval `PIN #`, a bare `RE#` in the legal) = `parcel.parcel_identifier` | Strong |
| `T` | The same-closing deed from `transaction.documents` → Atlas deed (instrument or book/page) → property | Strong |
| `A` | Property address = one Atlas situs address | Strong |
| `L` | Lot + block + subdivision (+ section/unit/NCB/plat) = exactly one Atlas parcel | Strong, except part lots, several lots and near-spelling subdivisions (flag those) |
| `N` | A borrower is the Atlas owner or the buyer on the property's sale | Confirms only |
| `R` | Refinance: the borrower's earlier mortgage with an identical legal is already linked to exactly one parcel | Strong when unique (97.3% in Mecklenburg) |
| `C` | County records: the closing deed in the county's sales list, the subdivision → plat table, the subdivision boundary, a past purchase by the borrower, the condo unit file ([`raising-coverage.md`](raising-coverage.md)) | Strong when measured at 96%+; name-free ones need a name confirmation when alone |
| `D1` | Plain neighbouring deed, not tied to the closing | Candidate only |

If the paired deed is not in Atlas (2–10% in Texas), look it up in the county's own sales
list, or use that deed's own clerk legal or address as `L` or `A` evidence. When the link
rate stays low, compare the clerk with the county's records and follow refinances back to
their earlier mortgage: [`raising-coverage.md`](raising-coverage.md).

## 4. Decide

1. Collect every strong evidence's parcel.
2. **One parcel from all strong evidence:** link it. Record each method.
3. **Strong evidence disagrees:** prefer `P`, then `T`, then `A`, then `L`, and record the
   conflict. Exception: when `P` is a parent or master parcel (Duval `…-0000`) and `T`
   names a child parcel, take `T`. Most measured disagreements were the legal matcher's
   mistakes (reserve splits, replats), not the pairing's.
4. **Several parcels for one evidence** (a deed covering a lot plus a common tract, an `L`
   tie): link only if another strong evidence or `N` picks exactly one; otherwise unlinked
   `ambiguous`.
5. **No strong evidence:** do not link. `N` alone, `D1` alone, `D1 + N` that disagree,
   and a same-minute neighbour are never links.
6. Every unlinked mortgage gets one reason: `no_closing_deed_and_no_property_field`,
   `deed_not_in_atlas`, `recorded_after_atlas_roll`, `ambiguous`, `conflict`,
   `condo_unit`, `acreage_or_survey`, `no_legal`, `other_county`.

## 5. Output: the county's per-property contract

Write the [per-property output contract](../../build-county-transform/reference/output-contract.md)
unchanged, one directory per **property** that has at least one linked mortgage:

```text
<property>/
└── data/
    ├── loan_1.json, loan_2.json, …          one entity per linked mortgage
    ├── relationship_property_loan_1.json …  property_has_loan
    ├── <mortgage data-group schema cid>.json data-group root
    └── seed files + <seed data-group schema cid>.json
```

- **Seed:** reuse the property's seed exactly as the county group published it, byte for
  byte, so the property hashes to the same CID as in the `county` archive.
- **`loan`:** `request_identifier` = `<county>-or:<instrument>`; `source_http_request` =
  the clerk request that returned the mortgage row (method, URL, query, body; no cookies or
  user agent); `lender_name` = first grantee that is not MERS; `loan_amount` = clerk
  consideration when the clerk publishes it; `borrower_count` = grantors.
  `person_has_loan` only after person identity resolution; a name string is not a person.
- **Everything without a lexicon home stays in `source_payload`** and goes on the
  findings doc's lexicon-gap list: instrument, recording date and time, book/page, doc
  type, the link method and evidence, the closing (transaction id, related documents), the
  PDF location (`loan_has_file`).
- **Unlinked mortgages** have no property directory, so they are not published. List them
  with their reasons in the run report; re-run the transform after an Atlas refresh or a
  rule change.

Then run the loop of `build-county-transform` as written:

1. **Samples:** 10–20 mortgages picked by variability: a purchase (closing deed), a
   refinance (property field only), a refinance next to a stranger's deed, a conflict, a
   deed missing from Atlas, a part-lot legal, a condo.
2. **Mode:** custom code is normal here; it must still write the contract byte for byte.
3. **Write the transform** (sections 1–5).
4. **Validate** every sample with `elephant-cli validate` against the live manifest. No
   error rows.
5. **Prove coverage:** every field of `clerk.raw` and `transaction` is either mapped or in
   `source_payload` with its gap recorded.
6. **Replay offline:** fixtures and tests under `skills/use-oracle/runtime/`.
7. **Hash a sample** for the mortgage group and export its tables; every class and
   relationship appears as its own table.
8. **Open the transform PR** in `Counties-trasform-scripts/<county>/` with
   `docs/<county>-mortgage-findings.md`: the field inventory, the matching rules chosen
   with their measurements, the link rate by method, unlinked by reason, agreement between
   independent methods (`T` vs `P`/`A`/`L`, 96% or better), and the lexicon-gap list.

Before any publication, a person reviews a random 30 linked mortgages per county, per
evidence method. Fix and re-run on failure.

## 6. Run the county and publish

1. **Per mortgage:** harvest (every inventory field and the closing), store or enrich
   `index.json` (`transaction-harvest.md` §4), transform into the group directory.
   Each step skips work already done: a ready window with a matching sha256, an
   `index.json` with this run's `parserVersion`, a transform output whose inputs
   (`index.json` sha256, Atlas CID, transform version) are unchanged.
2. **Per county, once for the mortgage group:** the full `car-publication.md` sequence:
   validate the group directory, hash it into the group's CAR, validate the CAR, export
   tables and write the group's entry on the county page, upload to Filebase and read both
   roots back, then open the Atlas PR (one county per PR).
3. Archive the run's downloads and derived files in `s3://elephant-oracle-prepare` per
   `use-oracle/reference/prepare-archive.md`, as for any county run.

## 7. Stages, owners and the current block

Stages 1–4 of `pipeline-reporting.md` apply unchanged: **Local** (harvest, enrich,
transform, validate, CAR, tables) → **IPFS** → **GitHub · Atlas** → **GitHub · IPNS**.
Oracle runs stages 1–3 and the miner merges the Atlas PR once `validate` is green; the
publish job does stage 4. The mortgage pipeline ends there: the group counts as published
when the global IPNS index carries it. In every status report name the stage, mortgages
indexed vs the portal's count, and mortgages linked ÷ indexed.

**Blocked until the lexicon is ready.** Publishing the mortgage group needs its data-group
schema and publication edges in the lexicon (`county_publication_has_loan`,
`declared_loan_count`, and `loan_has_file` for the PDF link; lexicon PR #219). Until they
land, stop after the transform PR, validation and the 30-record review, and report the gap
as a lexicon blocker.
