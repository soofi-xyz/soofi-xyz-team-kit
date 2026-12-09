# Build and publish a county's mortgage transform

Mortgages are a **data group of their own**, built and published exactly like the county's
other groups: the appraisal transform yields `county`, the permit pipeline yields
`property_improvement`, and the mortgage pipeline yields the mortgage group. Nothing about
the pipeline is special to mortgages. Use the same skills and references the county uses:

| Step | Follow | Mortgage-specific part |
|---|---|---|
| Build the transform | [`build-county-transform`](../../build-county-transform/SKILL.md): the loop, the output contract, validation, coverage proof, replay, the transform PR | Inputs, linking from clerk metadata and lexicon mapping (sections 1–5 below) |
| Publish | [`use-oracle/reference/car-publication.md`](../../use-oracle/reference/car-publication.md), once for the mortgage group | Section 6 below |
| Report | [`use-oracle/reference/pipeline-reporting.md`](../../use-oracle/reference/pipeline-reporting.md): stages 1–4, the same rules | Section 7 below |

The transform does two things in one deterministic script: it **links** each recorded
mortgage to a parcel from clerk metadata only ([`parcel-linking.md`](parcel-linking.md)), and
it **converts** the mortgage into lexicon records inside that property's output directory. A
transform reads only its inputs, so the Atlas data it looks the parcel up in is a declared
input pinned by CID, not a live lookup.

Never read a mortgage or deed document to link it. Linking uses the clerk metadata of the
mortgage and of the deed with the same clerk transaction id, nothing else. (Reading documents
for loan terms is a separate step: `SKILL.md` section 3b.)

## 1. Inputs

| Input | What | Where |
|---|---|---|
| Enriched `index.json` | One per mortgage, with `clerk` and `transaction` sections ([`transaction-harvest.md`](transaction-harvest.md) §4) | `s3://<bucket>/documents/<ST>/<county>/<year>/<instrument>/index.json` |
| Atlas county group | The county's published `county` archive and tables: `property` and `parcel` (to find the property for a PIN) and each property's seed | The county page in Atlas (`groups.county`), pinned by CID |
| County profile | Instrument-key parser, the clerk's parcel/PIN field and legal-text PIN pattern, the clerk's transaction-id field, PIN -> `parcel_identifier` normalization, business-name markers | The transform's config |
| Pinned PDFs | The IPFS CID of each mortgage's PDF and the clerk's public https document URL | The run's pin log |

Record the Atlas CID used with every run.

## 2. Normalize

- **Instrument key:** the county's own instrument number (Tarrant `D225110278` -> (2025,
  110278); Denton `2025-65774`; Maricopa `YY` + sequence; Duval and Mecklenburg by
  book/page).
- **PIN:** to the county's `parcel.parcel_identifier` (Duval `162222-1215` ->
  `1622221215R`).
- **Borrower names:** grantors only, as "LAST FIRST MIDDLE"; drop ETAL / ETUX noise; a name
  with a business marker (LLC, INC, CORP, TRUST, BANK, ...) is a company. Drop lender, MERS
  and trustee names: they are grantees, never borrowers.

## 3. Evidence per mortgage

One method, in this order ([`parcel-linking.md`](parcel-linking.md)):

1. **Own PIN:** a parcel/PIN field on the mortgage's clerk record, or a PIN in its clerk
   legal-description text.
2. **Same-closing deed PIN:** otherwise, the deed in `transaction.documents` that shares the
   mortgage's clerk transaction id, when that deed's clerk metadata gives exactly one
   parcel/PIN.
3. **Borrowers:** every grantor, as a person or a company.

Nothing else is evidence. Record which of 1 or 2 gave the parcel.

## 4. Decide

1. **Parcel present** (step 1 or 2), and the PIN is a property in the county's Atlas group:
   publish the mortgage with `parcel_has_loan`, plus the person/company links when it has
   borrower names.
2. **Names but no parcel:** do not publish. List it in the run report as
   `no_parcel_in_metadata`.
3. **Neither parcel nor names:** do not publish. List it in the run report.
4. A PIN that is not in the county's Atlas group: do not publish; list it with the PIN.

## 5. Output: the county's per-property contract

Write the [per-property output contract](../../build-county-transform/reference/output-contract.md)
unchanged, one directory per **property** that has at least one linked mortgage:

```text
<property>/
└── data/
    ├── loan_1.json, loan_2.json, …          one entity per linked mortgage
    ├── relationship_parcel_loan_1.json …    parcel_has_loan
    ├── person_*.json / company_*.json       one per borrower per loan
    ├── relationship_person_loan_*.json …    person_has_loan / company_has_loan
    ├── file_1.json …                        the mortgage PDF on IPFS
    ├── relationship_loan_file_1.json …      loan_has_file
    ├── <mortgage data-group schema cid>.json data-group root
    └── seed files + <seed data-group schema cid>.json
```

- **Seed:** reuse the property's seed exactly as the county group published it, byte for
  byte, so the property hashes to the same CID as in the `county` archive.
- **`loan`:** `request_identifier` = `<county>-or:<instrument>`; `source_http_request` =
  the clerk request that returned the mortgage row (method, URL, query, body; no cookies or
  user agent); `lender_name` = first grantee that is not MERS; `loan_amount` = clerk
  consideration when the clerk publishes it; `borrower_count` = grantors.
- **Borrowers:** every grantor, never a grantee. A business name (LLC, INC, CORP, TRUST,
  BANK, ...) is a `company` + `company_has_loan`; any other name is a `person` +
  `person_has_loan`. One per borrower per loan, never merged across loans.
- **`file`:** the PDF pinned on IPFS (UnixFS CIDv1, raw leaves, 256 KiB chunks):
  `file_format: pdf`, `ipfs_url: ipfs://<cid>`, `original_url` = the clerk's public https
  document URL, linked with `loan_has_file`. Never an `s3://` address in published data.
- **Everything without a lexicon home stays in `source_payload`** and goes on the
  findings doc's lexicon-gap list: instrument, recording date and time, book/page, doc
  type, which clerk-metadata step gave the parcel, the closing (transaction id, related
  documents).
- **Mortgages without a parcel** have no property directory, so they are not published.
  List them in the run report (`no_parcel_in_metadata` when they have names).
  Re-run the transform after the clerk metadata or Atlas changes.

Then run the loop of `build-county-transform` as written:

1. **Samples:** 10–20 mortgages picked by variability: a PIN on the mortgage's own record,
   a PIN only on the same-closing deed, a deed with two PINs (held), names but no parcel
   (held), a company borrower, several borrowers.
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
   `docs/<county>-mortgage-findings.md`: the field inventory, the link rate by step (own
   PIN, same-closing deed PIN), the agreement between the two where both exist, the
   mortgages held by reason, and the lexicon-gap list.

Before any publication, a person reviews a random 30 linked mortgages per county. Fix and re-run on failure.

## 6. Run the county and publish

1. **Per mortgage:** harvest (every inventory field and the closing), store or enrich
   `index.json` (`transaction-harvest.md` §3), transform into the group directory.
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
