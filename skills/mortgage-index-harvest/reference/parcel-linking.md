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

1. **Deed recorded next to the mortgage.** Look for an Atlas deed whose instrument number
   is within ±2 of the mortgage's (in the sample, 556 of 594 hits were the instrument
   immediately before). Accept its parcel only when the mortgage's own lot, block and
   subdivision agree with that parcel. Never take the nearest deed blindly: widening the
   window from ±1 to ±3 tripled the disagreements, because the neighbour belonged to
   another closing.
2. **Legal description.** Parse `L <lot> [B <block>] <subdivision>` (also `LOT`, `BLK`,
   a leading `PT`). Delete apostrophes before splitting names into words (`KING'S` →
   `KINGS`), and drop plat words that are not names (`SUBD`, `ADDN`, `REVISED`,
   `CORRECTED MAP`, `ETAL`, `UNIT`, `PH`, …). Candidates are parcels whose lot and block
   match and whose subdivision text shares a word with the index name. A word matches when
   it is the same word, a clerk abbreviation of it (`VILL`/`VILLAGE` as a 3+ letter prefix;
   `HGTS`/`HEIGHTS`, `PK`/`PARK`, `TWNHMS`/`TOWNHOMES` with the same first and last letter
   and letters in order — so `TR` is not `TERRACE`), or spelled within 0.8 similarity.
   The index name's first word, its distinctive name, must match; when both names have two
   or more words, two must match (`KINGS FOREST` is not `KINGS LAKE`, `OAKHURST PARK` is
   not `PARK VILLAGE`). When several candidates remain, keep the one sharing the most
   tokens, with ordinals unified (`FIRST` = `1ST`) and a word the county cut at 30
   characters (`ADDITI`) counting for the whole word; if still tied, leave it unlinked.
   `scripts/link_mortgage_parcels.py` implements these rules and
   `scripts/test_link_mortgage_parcels.py` holds a case for each.
3. **Combine.** One parcel from all evidence: link it and record the methods. Two different
   parcels: leave unlinked with the reason. Store the evidence with every link.

Flag a link for a document check instead of trusting it when the legal is a part lot
(`PT L`, `L 12 PT L 11`), names several lots, or matched a subdivision only by a near
spelling. Almost every wrong link found came from the legal-description rule: part-lot
and several-lot legals (half of all wrong links), a clerk typo in the lot or block, and a
shared common word (`OAKHURST PARK` → `PARK VILLAGE`, `RIVERBEND` → `RIVER`) — the
distinctive-word, plat-word and abbreviation rules above remove the last kind. One
both-rules link was wrong in 400 checked documents; no deed-only link was.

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
| Every Hillsborough index record in S3, 2019-01..2026-12-01 (416,167), `scripts/link_mortgage_parcels.py` | 75.2% linked; 71–78% each year |
| Both rules linked (137,029), same parcel | 99.7% (465 disagreements left unlinked) |
| Fresh random links, 2022–2026, never used to tune the rules (36 documents) | 34 right, 2 wrong (94%) |
| Earlier checks, 2022–2026 (165 documents) | 164 right, 1 wrong |
| Links added by the 2026-12-02 rules (new documents) | 27 right, 2 wrong |
| Records where the 2026-12-01 and 2026-12-02 rules chose different parcels (about 1,000) | 13 right, 8 wrong; these stay hard |

The rules were tuned on one 100-document sample and measured on a second one they had
never seen. Expect about 75 of 100 mortgages linked from the index in any year, about 95%
of them right (94–99% across the samples). The person-review sample (section 7) is still
required before a load.

## 6. Verifying with documents and the document fallback

Use documents as the answer key for a sample, and as the fallback for unlinked records
only when the operator asks for it. Take documents from the private S3 document store
(`documents/<ST>/<county>/<year>/<instrument>/`) when they are already there (about 2.6 s
each, one at a time); otherwise fetch them from the vendor (Hillsborough: about 85 s each;
4 workers gave 156 documents an hour with no errors).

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

## 8. Backfill a county

Run the whole history in one pass on one machine; the rules above do not change. Measured
on Hillsborough, 2019-01..2026-12-01: 416,167 records linked in about 10 minutes on a laptop
with `scripts/link_mortgage_parcels.py --index '<windows glob>' --atlas <dir> --out <dir>`
(Python 3 with `duckdb`; later `--index` globs win for the same portal record).

1. **Index.** Use the county's index windows already in the private S3 bucket
   (`indexes/<county>/<jobId>/<from>-<to>.jsonl`, `elephant.mortgage-index.v1`) and harvest
   only the missing years with `mortgage-window-harvest` (section 1 of `SKILL.md`).
   Deduplicate on the portal's own record id.
2. **Parcel spine.** Read the county group's `property`, `deed` and `address` tables
   (part CIDs from the index scopes, `part_cids`) from a public IPFS gateway, check the
   Parquet magic and byte size against the scope, and join them locally (DuckDB). Do not
   page a whole county through the query tool: it returns 1,000 rows per call.
3. **Link.** Apply section 3 to every record. Write one row per mortgage: instrument,
   recording date, rule(s), parcel, flag, unlinked reason. Store it with the run, not in Git.
4. **Verify by era.** Draw a random sample of links per year and check it against documents
   from S3. Report confirmed, wrong with the reason, and unclear. When you change a rule,
   measure it on documents that were not used to make the change.
5. **Unlinked records.** Report them by reason. Hillsborough left 103,186 (25%): several
   candidate parcels 23,985, section/township/range 19,366, no parcel found 19,015, other
   legal forms 18,083, condo unit 12,366, blank legal 5,660, other instrument 3,704, no
   subdivision name 542, rules disagree 465. Read documents for them only when the operator
   asks (section 6).
6. **Load.** Mortgage data goes straight to Persist (`/persist/validate`,
   `/persist/ingest`), never to Filebase, IPFS or Atlas
   (`use-oracle/reference/pipeline-reporting.md`). Load a county only after the person-review
   sample passes.
7. **Keep it current.** Link each new index window the same way. The clerk keys the legal
   description 1–2 weeks after recording (on 2026-12-02 only 14 of 390 records from the last
   five days had one), so re-harvest the last three weeks on every update. The deed rule
   fills in once the roll shows the sale (about 2–3 months later in Hillsborough); re-run it
   for the recent months when the roll refreshes.
