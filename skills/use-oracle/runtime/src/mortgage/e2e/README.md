# Mortgage e2e: document -> extracted loan -> linked parcel -> Persist

Takes recorded mortgage documents already downloaded to
`s3://elephant-mortgage-documents-904370092316/documents/<ST>/<county>/<year>/<instrument>/`
(see `skills/mortgage-index-harvest` and `HANDOVER-POST-DOWNLOAD.md`), extracts the loan with terra,
links each loan to a county parcel, and loads the loan + borrowers onto that parcel in Persist.

## Needs
- `AWS_PROFILE=elephant` access (S3 documents bucket, Bedrock `us.openai.gpt-6.1-terra` in us-east-2)
- `pdftoppm` (poppler) and `sips` (macOS) for page images
- `PRISM_DOMAIN`, `PRISM_API_KEY` for the Persist API
- `ROLL_ROOT`: folder holding the county roll downloads `link.py` reads, laid out as
  `<county>-<st>/source/...` (e.g. `tarrant-tx/source/full/rows.ndjson.gz`, `harris-tx/source/full/Real_acct_owner/real_acct.txt`,
  `maricopa-az/source/Parcels.zip`, `duval-fl-mortgage/work/parcels.tsv.gz`). Paths per county are in `roll()` in `link.py`.
- `ELEPHANT_CLI` (optional): path to elephant-cli for the lexicon check

## Steps (run from this folder)
1. **Extract** - `PAGES=3 node extract-e2e.mjs ST/county/year/instrument ...` writes `out/<county>/<instrument>.json`
   (loan fields + borrower names, property address, parcel id and legal description as printed; MERS MIN recovered with a
   second high-resolution pass when the first read fails the Luhn check). Use `PAGES=5` for Texas, where the address is often later.
2. **Link** - `python3 link.py <county> ...` adds `link` to each record. Evidence, strongest first: parcel id on the document
   (`pid`, or `pid_alt` via the roll's alternate account id), address == one roll situs (`addr`), adjacent deed + owner surname
   (`deed_adjacent+owner`). One parcel from all evidence -> linked (`high` when a parcel id or two methods agree, else `medium`);
   disagreeing evidence or an address on several parcels -> left unlinked with `link_notes`. Roll owner vs borrower is recorded
   as confirmation only (new purchases post-date the roll).
3. **Human review (required before any bulk run)** - draw a random sample (we used 30 per county, seed recorded), show a
   reviewer page images next to the extracted fields and the linked parcel's roll address/owner, and record a verdict per
   record. Do not bulk-load a county until its linked sample is confirmed correct. 2026-11-28 sample: 189 of 300 linked.
4. **Resolve** - write `pick.json` (`{county: instrument}`), then `python3 resolve.py` finds each parcel's property vertex in
   Persist (newest county publication first) -> `resolved.json`.
5. **Validate** - `python3 run_validate.py` builds (a) an Elephant Mortgage data-group folder per record and runs
   `elephant-cli validate`, (b) the Persist GraphSON graph and runs Persist `validate` -> `validate-summary.json`.
6. **Ingest** - `python3 ingest.py` posts each valid graph to Persist `ingest`; results append to `ingest-ledger.jsonl`.
   Do not ingest while county loads are running (a mortgage write triggers a county-wide metric recount that stalls loads).

## Known gaps
- **elephant-cli rejects every record today**: the published lexicon requires `note_rate_percent`, `prepayment_penalty_indicator`,
  `loan_amount`, `note_amount`, a `person_has_loan` borrower **and** `property_has_loan`, and has no `company_has_loan`, so
  most recorded mortgages, LLC/trust borrowers and unmatched loans fail. Until the lexicon change in
  `HANDOVER-POST-DOWNLOAD.md` §5 is published, step 6 loads straight into Persist instead of going through elephant-cli + Atlas.
- Once it is published, `build.py` must follow it: take the new `Mortgage` CID, leave `property_has_loan` out of an
  unlinked record instead of requiring `link`, and write company borrowers as `company` + `company_has_loan` instead of
  dropping them.
- Linking: no legal-description matching; Collin has no address matching; Denton has none (roll has no situs address).
