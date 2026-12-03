# Link recorded mortgages to parcels from the index

Give every mortgage index record a `parcel_identifier` from the index row itself, before
anyone opens a document. Read a document only for the records the index cannot link, and
only when the operator approves document work for that county.

Measured on Hillsborough FL, 2026-12-01: 1,186 index records (2026-06-01..05 and
2026-11-03) plus 120 documents read as an answer key (section 6).

## 1. What the index carries

The index has no property address and no parcel field. Book and page can be blank. What
links a record to a parcel is the legal description and the instrument number.

| Vendor | Legal description in the index | Notes |
|---|---|---|
| Hillsborough (`hillsclerk-ori`) | `Legal`: `L 3 B 4 <SUBDIVISION>`, 97% filled, lot-style 84% | No address, no parcel |
| Duval (Acclaim) | `DocLegals`; some batches embed `PIN 162222-1215` | `parcel-link.mjs` reads the PIN |
| Texas (publicsearch.us) | Structured `legals`: lot, block, subdivision | |
| Harris | Structured legal: subdivision, section, lot, block | |
| Mecklenburg | Free-text legal | |
| Maricopa | None | Deed adjacency only |

## 2. Parcel spine

Use the county's published Atlas `county` group: the Persist index query tool
(`query_index`, read-only Athena over registered Atlas indexes) or tables from
`elephant-cli export-tables`. Always filter `atlas_state`, `atlas_county` and
`atlas_data_group = 'county'`.

- `property.parcel_identifier` and `property.property_legal_description_text` (for
  Hillsborough this is the subdivision name, cut at 30 characters).
- `deed.instrument_number` → `deed.property_cid` → `property`.
- `address.unnormalized_address`: the situs row is the one with `postal_code` set; the
  other row is the owner's mailing address.
- Folio: Atlas does not publish it. The Florida Statewide Cadastral layer that Atlas
  Florida counties come from has it as `ALT_KEY`. Query that layer by
  `PARCEL_ID IN (...)`; a `where` on `ALT_KEY` returns HTTP 400.

Hillsborough parcel ids encode the plat: characters 1–2 range, 3–4 township, 5–6 section,
7–9 subdivision code, 10–15 block, 16–20 lot, 21 lot decimal, 22 jurisdiction letter. A
block or lot field that starts with a letter is left-justified (`M00000` is block `M`);
a numeric field is zero-padded (`000012` is block `12`).

## 3. Link rules, strongest first

1. **Deed from the same closing.** Take the deed the clerk recorded in the mortgage's own
   closing: the same transaction id where the clerk has one (Duval `TransactionId`,
   Hillsborough receipt number), else
   a deed next to the mortgage whose buyer is the borrower. Its Atlas parcel is the link.
   Never take the nearest deed blindly: a refinance has no deed of its own, so its
   neighbour belongs to another closing. Plain ±1 agreed with the property field only
   55–86% across nine counties; the same-closing deed agreed 96.7–100%
   ([`transaction-harvest.md`](transaction-harvest.md) §1). Where no closing can be built
   yet, accept a neighbouring deed only when the mortgage's own lot, block and subdivision
   agree with its parcel (in the Hillsborough sample, 556 of 594 hits were the instrument
   immediately before; widening from ±1 to ±3 tripled the disagreements).
2. **Legal description.** Parse `L <lot> [B <block>] <subdivision>` (also `LOT`, `BLK`,
   a leading `PT`). Candidates are parcels whose lot and block match and whose subdivision
   text shares a significant word with the index subdivision (or spells it within 0.8
   similarity). When several remain, keep the one sharing the most phase and unit tokens;
   if still tied, leave it unlinked.
3. **Combine.** One parcel from all evidence: link it and record the methods. Two different
   parcels: leave unlinked with the reason. Store the evidence with every link.
4. **Never link on a name alone.** A borrower who is the Atlas owner of one property can
   still be buying a second one, and common names collide: name-only links agreed with the
   legal description 81% of the time in Hillsborough. A name may confirm another
   evidence; it never places a mortgage by itself.

Flag a link for a document check instead of trusting it when the legal is a part lot
(`PT L`, `L 12 PT L 11`), names several lots, or matched a subdivision only by a near
spelling. Both wrong links in the sample were of this kind: a part-lot legal, and a clerk
who keyed `B 5 … PH 202` where the document says Block S, Phase 2D2. No deed-adjacency
link was wrong.

Do not attempt an index link for condominium units (`UNIT`, `#236 … CONDO`), section /
township / range legals, `SILD` or `INST #…` references to another instrument, or blank
legals. Record the reason instead.

## 4. Freshness

Deed adjacency needs the sale on the appraiser roll. Hillsborough's Atlas sales ended
2026-09-17, so mortgages recorded 2026-11-03 got no deed links at all. The legal-description
rule still worked on that day (67%), because the parcel exists before its sale posts.
Report the roll's last sale date with every run.

## 5. Measured result (index only)

| Measure | Result |
|---|---|
| Deed adjacency, confirmed by the legal (June, 1,023 records) | 45% at ±1, 49% at ±2 |
| Legal description (2026-06-01 / 2026-11-03) | 61% / 67% |
| Either rule (2026-06-01) | 70% |
| Both rules linked, same parcel | 93 of 93 |
| Index links confirmed by the document | 56 of 58 (46 of 48 in a random 100) |

On an ordinary day expect about 70 of 100 mortgages linked from the index, about 96% of
them right.

## 6. Verifying with documents and the document fallback

Use documents as the answer key for a sample, and as the fallback for unlinked records
only when the operator asks for it. Take documents from the private S3 document store
(`documents/<ST>/<county>/<year>/<instrument>/`) when they are already there; otherwise
fetch them from the vendor (Hillsborough: about 85 s each; 4 workers gave 156 documents
an hour with no errors).

- Hillsborough documents are scanned images with no text layer. Read pages 1–4 as images
  (`gpt-6.1-terra` in production, section 3b of `SKILL.md`). The property address is in
  "which currently has the address of … (Property Address)"; the parcel number is in the
  page-1 header or under the granting clause; Exhibit A comes next.
- Printed parcel numbers come as a 10-digit folio (`053965-2232`), a 9-digit folio missing
  its leading zero (pad to 10), a folio behind a letter (`A0606321006`), or the full code
  (`U-08-28-17-5V9-000023-00006.0` → `1728085V9000023000060U`: range, township, section,
  subdivision, block, lot, decimal, letter). Resolve a folio through `ALT_KEY`.
- Match a printed address on house number, full street name, pre-direction (`W` vs `E`
  can be different parcels) and ZIP; strip one street-type suffix only; require the unit
  for condominiums; accept a single parcel.
- In the sample, 95 of 100 documents printed the property address and 83 printed a parcel
  number; the printed number and address agreed 74 of 74 times. Documents placed 55 of 60
  records the index could not link. The rest were farm, commercial or multi-parcel
  mortgages with no single address.

Never treat the borrower's mailing address, Return-to or Prepared-by address as the
property address.

## 7. Report

Per county: index records, links by rule, unlinked by reason, roll freshness, the verified
sample (size, confirmed, wrong with reasons) and how many documents the unlinked rest would
need, with the time that takes at the measured rate. Keep the kit's rule: a person reviews a
random sample of 30 linked records per county before any bulk load.
