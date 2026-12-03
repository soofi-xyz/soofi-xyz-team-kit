# Build a county's mortgage transform (match + convert)

The mortgage transform does two things in one deterministic script: it **matches** each
recorded mortgage to an Atlas parcel, and it **converts** the mortgage and that link into
lexicon records. It reads only its inputs. A transform cannot query anything at run time,
so the Atlas data it matches against is a declared input, pinned by CID, not a live
lookup. The same inputs always give the same output.

Never read a mortgage or deed document to match it. Matching uses clerk metadata and Atlas
only. (Reading documents for loan terms is a separate step: `SKILL.md` section 3b.)

## 1. Inputs

| Input | What | Where |
|---|---|---|
| Enriched `index.json` | One per mortgage, with `clerk` and `transaction` sections ([`transaction-harvest.md`](transaction-harvest.md) §6) | `s3://<bucket>/documents/<ST>/<county>/<year>/<instrument>/index.json` |
| Atlas county tables | `property`, `parcel`, `address`, `deed`, `sales_history`, `property_has_sales_history`, `sales_history_has_deed`, and `person`, `company`, `sales_history_has_person`, `sales_history_has_company` where the county has them | The county group's published tables CID (Atlas index → `groups.county.tables`), fetched through a public gateway or `elephant-cli export-tables` |
| County profile | Instrument-key parser, name stop-lists, legal parser variant, and the closing and matching rules chosen by measurement ([`transaction-harvest.md`](transaction-harvest.md) §3) | `counties/<county>/mortgage-link.json` (or the transform's config) |

Record the Atlas tables CID and the roll's last sale date in every run's output.
Mortgages recorded after that date cannot link through a deed until Atlas is refreshed.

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
| `D1` | Plain neighbouring deed, not tied to the closing | Candidate only |

If the paired deed is not in Atlas (2–10% in Texas), use that deed's own clerk legal or
address as `L` or `A` evidence.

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
   and a same-minute neighbour are never links. Two weak signals that agree (`D1 + N`, or
   `N` + a legal that only names the subdivision, as in Hillsborough) may be emitted as a
   flagged `two_signal` candidate, not loaded until the 30-record review passes for that
   tier.
6. Every unlinked mortgage gets one reason: `no_closing_deed_and_no_property_field`,
   `deed_not_in_atlas`, `recorded_after_atlas_roll`, `ambiguous`, `conflict`,
   `condo_unit`, `acreage_or_survey`, `no_legal`, `other_county`.

## 5. Convert to the lexicon

| Lexicon | From |
|---|---|
| `loan` | One per mortgage. `request_identifier` = `<county>-or:<instrument>`; `lender_name` = first grantee that is not MERS; `loan_amount` = clerk consideration when the clerk publishes it; `borrower_count` = person/organisation grantors. Loan terms from document extraction are merged later |
| `property_has_loan` | Only for linked mortgages, to the Atlas property of the decided parcel |
| `person_has_loan` | Only after person identity resolution; a name string is not a person |

Keep everything the lexicon cannot hold yet in `source_payload`, and record it as a gap:
instrument number, recording date and time, book/page, doc type, the link method and
evidence, the closing (transaction id and related documents), the PDF location
(`loan_has_file`, lexicon PR #219), `county_publication_has_loan` and
`declared_loan_count` (also PR #219), and a loan↔deed edge. A lexicon gap stops publication
and is raised with a Prism Team Member, per the Oracle rules.

Per mortgage, also write a link record (instrument, decided parcel or unlinked reason,
methods, evidence, conflicts, Atlas CID). Per run, write the counts by method, by reason
and by year.

## 6. Prove it

1. **Lexicon:** `elephant-cli validate` against the live manifest
   (`build-county-transform` step 4). No error rows.
2. **Determinism:** two runs on the same inputs and Atlas CID give byte-identical output.
3. **Tests:** fixtures per county with a purchase (closing deed), a refinance (property
   field only), a refinance next to a stranger's deed (must stay unlinked or link by its
   own field), a conflict, a deed missing from Atlas, and a part-lot legal.
4. **Measure per county and year:** link rate by method, and agreement between independent
   methods where both fire (`T` vs `L`/`A`/`P`). Expect `T` vs the property field at 96%
   or more; investigate anything lower before running further.
5. **Human review:** a person checks a random 30 linked records per county, per evidence
   tier, before any bulk load. Fix and re-run on failure.

## 7. End-to-end flow per mortgage

Once a county's harvest and matching rules are chosen (`transaction-harvest.md` §2–3) and
its transform passes section 6, every mortgage runs through the same five steps. The unit
is **one recorded mortgage (one instrument)**, not a property: a property can carry many
mortgages, and some mortgages never link to a property. A county run is this flow over
every mortgage in a date window; each new day of recordings flows through it the same way.

Every step is idempotent. It writes its output to a fixed key, records what it was built
from, and skips when that record still matches, so a run can stop and resume anywhere,
and a re-run changes only what changed.

| Step | Input | Output (fixed key) | Skip when |
|---|---|---|---|
| 1. Index | The county's clerk sources, every field on the inventory | The mortgage's clerk row and its closing documents (deed and others), in the run's date-window files `enrich/<county>/<run>/…` | The window file is ready and its sha256 matches |
| 2. Store | Step 1 rows; `documents/<ST>/<county>/<year>/<instrument>/` | PDF in S3 already: back up `index.json` once to `index-backups/…`, add `clerk` + `transaction`, keep every original key. PDF absent: download `document.pdf` and write the same full `index.json` | `index.json` carries this run's `parserVersion` |
| 3. Transform | `index.json` + the county's Atlas tables at a pinned CID + the transform version | `transform/<ST>/<county>/<year>/<instrument>/records.json` (lexicon `loan`, and `property_has_loan` when linked) and `link.json` (decided parcel or unlinked reason, methods, evidence, conflicts, and the sha256 of the inputs) | The inputs sha256 in `link.json` equals sha256(`index.json`) + Atlas CID + transform version |
| 4. Validate | `records.json` | `validation.json` beside it (no error rows, lexicon manifest version) | It already passed for the same `records.json` sha256 |
| 5. Persist | `records.json` | `persist.json` beside it (validate and ingest responses, content sha256, time) | `persist.json` shows the same content sha256 ingested |

Rules for the flow:

- **Unlinked mortgages still flow.** They emit a `loan` without `property_has_loan`, and
  `link.json` keeps the reason. When Atlas is refreshed or a rule improves, re-run step 3;
  only mortgages whose inputs changed rebuild.
- **Never write back into the clerk record.** The parcel lives only in step 3's output.
- **Persist is append-only.** Existing vertices cannot gain properties, so a correction is a
  new vertex or edge, never an edit. `property_has_loan` targets the Persist property that
  the Atlas parcel already loaded.
- **Per-run summary:** `transform/<ST>/<county>/_runs/<run>.json` with counts per step
  (indexed, enriched, downloaded, skipped, linked by method, unlinked by reason, validated,
  ingested), the Atlas CID and its last sale date.
- **Progress:** keep writing `progress/<county>-<year>.json` (`SKILL.md` §3d).

Who runs which steps:

- **Oracle** runs steps 1–4 for a county on the miner's machine or a worker, then reports
  and stops. It does not run step 5.
- **The mortgage System**, a deterministic flow built with the System product (Zygarde
  builds the flow, Celebi configures the outcome), runs all five steps on a schedule,
  including step 5. Persist loads are released by a Prism Team Member, as for county data.
  Until that System exists and the lexicon gaps in section 5 are closed, nothing is
  loaded.
