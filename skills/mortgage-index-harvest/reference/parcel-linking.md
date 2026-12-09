# Link a recorded mortgage to its property: clerk metadata only

Decided 2026-12-07. Oracle links a mortgage to a property in **one way only**: from the
mortgage's own clerk metadata, and from the clerk metadata of the deed recorded in the same
closing. There is no other linking method. A mortgage this rule cannot place is not
published; it is reported.

## 1. The parcel

Take the parcel from the first of these that gives one:

1. **The mortgage's own clerk record.** A parcel or PIN field on the clerk's record (Duval
   `PIN #`, Clark `Parcel #`), or a PIN printed in the clerk's legal-description text
   (Duval `DocLegals`, for example `PIN 162222-1215`; `src/mortgage/parcel-link.mjs`
   `parcelIdFromRecord()` normalizes it).
2. **The deed recorded in the same closing.** The deed that carries the mortgage's own
   clerk transaction id (Duval `TransactionId`; the equivalent where a clerk publishes one),
   taken from the enriched `index.json` `transaction` section
   ([`transaction-harvest.md`](transaction-harvest.md) §4). Use its parcel only when that
   deed's clerk metadata (parcel field or PIN in its legal text) gives **exactly one**
   parcel/PIN.

Normalize the PIN to the county's `parcel.parcel_identifier` (Duval: strip the dash, add
`R`, `162222-1215` -> `1622221215R`) and find the property in the county's published Atlas
`county` group, pinned by CID. That property supplies the seed the output directory needs
(`mortgage-transform.md` §5).

Measured on Duval: the same-closing deed added **17,183** mortgages and agreed with the
mortgage's own PIN **98.1%** of the time where both exist. With both steps, **78.4%** of all
Duval mortgages have a parcel.

## 2. The borrowers

- Every **grantor** of the mortgage is a borrower. A business name (LLC, INC, CORP, TRUST,
  BANK, ...) becomes a `company` + `company_has_loan`; any other name becomes a `person` +
  `person_has_loan`.
- Never from **grantees**: the lender, MERS and trustees are not borrowers. The lender stays
  in `loan.lender_name`.
- One `person` or `company` per borrower **per loan**. Never merge a borrower across loans.
- Names are written "LAST FIRST MIDDLE". Drop ETAL / ETUX noise.

## 3. Links and what is published

| Clerk metadata gives | Publish | Links |
|---|---|---|
| A parcel and names | Yes | `parcel_has_loan` and the person/company links |
| A parcel only | Yes | `parcel_has_loan` |
| Names, no parcel | **No**: list it in the run report as `no_parcel_in_metadata` | none |
| Neither | No: list it in the run report | none |

The county archive is keyed by property, so a mortgage without a parcel has nowhere to go.

## 4. The document file

Pin the mortgage PDF on IPFS (UnixFS CIDv1, raw leaves, 256 KiB chunks) and write a `file`
(`file_format: pdf`, `ipfs_url: ipfs://<cid>`, `original_url` = the clerk's public https
document URL, never `s3://`) with `loan_has_file`. Never put an S3 address in published data.

## 5. Never

- Never read the mortgage or deed document to link it. Reading documents for loan terms is a
  separate step (`SKILL.md` §3b) and never places a mortgage.
- Never use any other evidence: no legal-description matching, no address matching, no names
  as evidence, no deed found by position, no other recordings of the borrower, no other
  property records. Only the two clerk-metadata steps above.
- Evidence comes only from public sources an outside miner can reach (the clerk website and
  Atlas), never from our private copies.

## 6. Report

Per county: mortgages indexed; with a parcel from the mortgage's own record; with a parcel
from the same-closing deed; agreement between the two where both exist; held as
`no_parcel_in_metadata`; held with neither parcel nor names; borrowers as `person` and as
`company`; files pinned. A person reviews a random 30 linked mortgages per county before any
bulk load.
