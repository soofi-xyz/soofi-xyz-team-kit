# Mortgage e2e: document -> extracted loan -> linked parcel -> Atlas

Takes recorded mortgage documents already downloaded to
`s3://elephant-mortgage-documents-904370092316/documents/<ST>/<county>/<year>/<instrument>/`
(see `skills/mortgage-index-harvest` and `HANDOVER-POST-DOWNLOAD.md`), extracts the loan with terra,
links each loan to a county parcel, and publishes the loans as each county's `mortgage` archive in Atlas through
elephant-cli, the same route every data group takes. Persist imports it from Atlas; nothing here writes to Persist.

## Needs
- `AWS_PROFILE=elephant` access (S3 documents bucket, Bedrock `us.openai.gpt-6.1-terra` in us-east-2)
- `pdftoppm` (poppler) and `sips` (macOS) for page images
- `ROLL_ROOT`: folder holding the county roll downloads `link.py` reads, laid out as
  `<county>-<st>/source/...` (e.g. `tarrant-tx/source/full/rows.ndjson.gz`, `harris-tx/source/full/Real_acct_owner/real_acct.txt`,
  `maricopa-az/source/Parcels.zip`, `duval-fl-mortgage/work/parcels.tsv.gz`). Paths per county are in `roll()` in `link.py`.
- elephant-cli, Python 3 with `pyarrow`, and `ATLAS_DIR`: a clone of `elephant-xyz/atlas` (the county pages are read from it
  and the new `mortgage` group is written into it)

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
4. **Build** - `python3 build.py <ST> <county>` writes `groups/<county>/<parcel>/` for every linked record whose parcel the
   county's Atlas `county` group publishes, and `groups/<county>.held.json` for the rest with the reason. Each directory
   carries the property's published Seed and the county's `property` record, copied from the county archive by CID (so the
   property CID and the `property_has_loan` start join the county data), plus the Mortgage group: loan, borrowers (LLC,
   trust or bank as `company` + `company_has_loan`, people as `person` + `person_has_loan`) and edges. The archive is keyed
   by property, so a loan without a matched parcel, and a second loan on the same parcel, are held back, not published.
   Downloaded tables are cached in `cache/`.
5. **Validate and publish** - run the sequence in `skills/use-oracle/reference/car-publication.md` with
   `group=mortgage` and `./groups/<county>` as the group directory: `elephant-cli validate`, `hash --output-car`,
   `validate <car>`, `export-tables --atlas-page $ATLAS_DIR/counties/<ST>/<county>.json`, `upload` of the CAR and the tables,
   then one Atlas pull request for that county page. A code owner approves; merging is publication.

## Known gaps
- **The lexicon change must be published first.** The published `Mortgage` group requires `note_rate_percent`,
  `prepayment_penalty_indicator`, `loan_amount`, `note_amount`, `person_has_loan` and `property_has_loan` and has no
  `company_has_loan`, so `validate` (and Atlas CI) rejects most records until elephant-xyz/lexicon#213 is in the Filebase
  catalog. `build.py` takes the `Mortgage` CID from the manifest, so it needs no change when it is.
- Linking: no legal-description matching; Collin has no address matching; Denton has none (roll has no situs address).
