# Mortgage e2e: document -> extracted loan -> linked parcel -> Atlas

Takes recorded mortgage documents already downloaded to
`s3://elephant-mortgage-documents-904370092316/documents/<ST>/<county>/<year>/<instrument>/`
(see `skills/mortgage-index-harvest` and `HANDOVER-POST-DOWNLOAD.md`), extracts the loan with terra,
links each loan to a county parcel, and publishes the loans as each county's `mortgage` archive in Atlas through
elephant-cli, the same route every data group takes. Persist imports it from Atlas; nothing here writes to Persist.

## Needs
- `AWS_PROFILE=elephant` access (S3 documents bucket, Bedrock `us.openai.gpt-6.1-terra` in us-east-2)
- `pdftoppm` (poppler) and `sips` (macOS) for page images
- elephant-cli, Python 3 with `pyarrow`, and `ATLAS_DIR`: a clone of `elephant-xyz/atlas` (the county pages are read from it
  and the new `mortgage` group is written into it)

## Steps (run from this folder)
1. **Extract** - `PAGES=3 node extract-e2e.mjs ST/county/year/instrument ...` writes `out/<county>/<instrument>.json`
   (loan fields + borrower names, property address, parcel id and legal description as printed; MERS MIN recovered with a
   second high-resolution pass when the first read fails the Luhn check). Use `PAGES=5` for Texas, where the address is often later.
2. **Link** - set `link.parcel_id` on each record from clerk metadata only, per
   `skills/mortgage-index-harvest/reference/parcel-linking.md`: the parcel/PIN on the mortgage's own clerk record, else the
   PIN of the deed with the same clerk transaction id when it gives exactly one. Never from the document: the address, parcel
   id and legal description `extract-e2e.mjs` reads from the page are not linking evidence. (The document-based `link.py`
   used for the 2026-11-28 sample was removed on 2026-12-07.)
3. **Human review (required before any bulk run)** - draw a random sample (we used 30 per county, seed recorded), show a
   reviewer page images next to the extracted fields and the linked parcel's roll address/owner, and record a verdict per
   record. Do not bulk-load a county until its linked sample is confirmed correct. 2026-11-28 sample: 189 of 300 linked.
4. **Build** - `python3 build.py <ST> <county>` writes `groups/<county>/<parcel>/` for every linked record whose parcel the
   county's Atlas `county` group publishes, and `groups/<county>.held.json` for the rest with the reason. Each directory
   carries the property's published Seed, copied from the county archive by CID (so the property CID joins the county
   data), plus the Mortgage group: one `loan_<i>` per loan on the parcel (`loan_identifier` = `<FIPS>:<instrument>` from
   the Atlas page's `fips`, `recording_date` from the clerk index), `parcel_has_loan` from the Seed's own `parcel` record,
   and borrowers (LLC, trust or bank as `company` + `company_has_loan`, people as `person` + `person_has_loan`). The
   archive is keyed by property, so a loan without a parcel from clerk metadata is held back, not published; several loans
   on one parcel are all published (`parcel_has_loan` is one-to-many). Downloaded tables are cached in `cache/`.
5. **Validate and publish** - run the sequence in `skills/use-oracle/reference/car-publication.md` with
   `group=mortgage` and `./groups/<county>` as the group directory: `elephant-cli validate`, `hash --output-car`,
   `validate <car>`, `export-tables --atlas-page $ATLAS_DIR/counties/<ST>/<county>.json`, `upload` of the CAR and the tables,
   then one Atlas pull request for that county page. A code owner approves; merging is publication.

## Known gaps
- **The PDF link is not written here.** `file` + `loan_has_file` (the pinned PDF's `ipfs_url`) come from the county's
  own transform; see `skills/mortgage-index-harvest/reference/mortgage-transform.md`.
- `build.py` takes the `Mortgage` and `Seed` CIDs from the live lexicon manifest (current Mortgage group: `parcel_has_loan`,
  one-to-many; `property_has_loan` no longer exists), so a schema change needs no code change unless a required field is added.
