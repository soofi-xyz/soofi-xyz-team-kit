# Mortgage Data Group — post-download handover

Last updated 2026-11-27. This covers everything **after** the documents are downloaded:
OCR → field extraction → link to person & parcel → load into Persist. For the download
fleet itself (AWS workers, S3 layout, how to run more years/counties), see
`aws/HANDOFF.md`. Story: Asana task 1220921880558990.

---

## 1. What you're starting from (the raw material in S3)

Bucket `elephant-mortgage-documents-904370092316` (us-east-2). One folder per document:
`documents/<ST>/<county>/<year>/<instrument>/` → `document.pdf` **or** `page-0001.png …`,
plus `index.json` (instrument, recording date, docType, grantors, grantees, legal
description, source URL, sha256). PDF counties: Duval, Hillsborough, Maricopa. PNG
(page-image) counties: the TX publicsearch five + Mecklenburg (their sites sell the PDF;
only page images are free).

**Downloaded so far (document count), as of this handover:**

| County | 2026 | 2025 | Notes |
|---|---|---|---|
| Duval FL | 24,987 ✅ | 28,470 ✅ | complete both years |
| Maricopa AZ | 117,074 ✅ | 74,964 ✅ | complete (missing ~5% of 2026 = newest recordings not yet imaged) |
| Hillsborough FL | ~21,000 (running) | ~4,200 (running) | slow county; still downloading |
| Dallas TX | 7,808 | — | capped ~19% by the "Verify you are human" check |
| Tarrant TX | 10,337 | — | capped ~24% |
| Bexar TX | 11,078 | — | capped ~26% |
| Denton TX | 6,638 | — | capped ~23% |
| Mecklenburg NC | 85 | — | viewer times out from AWS; deprioritized |

The county **index** (every mortgage per county/year, incl. grantor names + legal
description) is also in S3 under `indexes/<county>/<job>/*.jsonl` — richer than the
per-document `index.json`, and the source of clean borrower/lender names.

Reachable-but-not-done counties need a **records request / bulk-data purchase** (the TX
caps, Collin, Harris, and Wake/Clark/Cobb/Fulton/Gwinnett). Never solve or evade a CAPTCHA.

---

## 2. Stage 1 — OCR (image/PDF → text): AWS Textract

- Pilot proven on 27 samples (`start-document-text-detection` for PDFs,
  `detect-document-text` per page for PNGs; concatenate LINE blocks in page order).
- Textract reads PNG pages as well as PDFs (the "Unofficial Copy" watermark that breaks
  macOS Vision OCR does **not** break Textract).
- Cost ≈ $1.50 / 1,000 pages. Docs average ~18 pages → ~$27 / 1,000 docs for all pages,
  or ~$6 / 1,000 if you OCR only pages 1–4 (where borrower, lender, amount, MERS, dates
  live). **Recommendation: OCR pages 1–4 for the fields; OCR all pages only if you need
  full-text.**

---

## 3. Stage 2 — Field extraction — **DECIDED: multimodal `gpt-6.1-terra`, no OCR**

This was tested head-to-head on **1,000 Bexar documents** with **document-derived ground
truth** (Textract OCR + `extractLoanTerms`, independent of the index) and **hand-verified**.
Code: `aws/extract-run.mjs` (runner) + `src/mortgage/extract.mjs` (validation/normalize).

**Send the page images (pages 1–3) straight to `gpt-6.1-terra`** — no OCR, no regex-as-primary,
no Comprehend. Per-field exact accuracy vs ground truth (terra vs gpt-6-luna):

| field | gpt-6-luna | **terra** |
|---|---|---|
| loan_amount | 74% | **95%** |
| note_date | 88% | **96%** |
| maturity_date | 56% | **96%** |
| program | 82% | **91%** |
| lender | 94% | **98%** |
| MERS (exact 18 digits) | 27% | **60%** (→ fixed by the MERS pass) |

**Hand-verified:** on loan-amount disagreements, terra matched the document **every time**;
luna had digit-level errors (transposed/dropped/added digits). So **luna is not adequate for
the loan amount** (the key field) — **use terra.** Cost: terra ~$3.9/1k live, **~$2/1k batch**
(~10× under Comprehend). Config: low reasoning (`additionalModelRequestFields
{"reasoning":{"effort":"low"}}`), `maxTokens` 2500, pages 1–3 at ~1000px, `MAIN_PROMPT` from
`extract.mjs`. terra is a reasoning model — give it room in `maxTokens` or it emits no JSON.

### The MERS pass (critical — MERS is the universal, stable loan ID)
MERS is the one weak field (60% exact) because an 18-digit number loses a digit when the page
is downscaled. The pipeline fixes it:
1. **Validate every MIN with its Luhn check digit** (`luhnValidMin` — verified against real
   recorded MINs; the 18th digit is a mod-10 checksum). A MIN that passes is almost certainly
   read right; one that fails was misread.
2. When a MIN is missing or fails the checksum, **re-read it from a high-resolution page 1**
   (`MERS_PROMPT`, ~2200px) and keep it only if the checksum then passes.
3. A MIN that still fails is dropped and the record is flagged `needs_review`.

### Post-processing & validation — `normalizeExtraction(raw, ctx?)`
Maps the model output to a loadable `loan` record and makes it trustworthy:
program→`mortgage_type` (FHA→Fha, VA→Va, USDA→UsdaRuralDevelopment, GSE→Conventional);
program→prepayment rule; note+maturity→`term_months`; keeps a MERS **only if Luhn-valid**;
sets `needs_review` when the amount is missing or a MIN failed its checksum; carries a
`confidence` block. Names: it uses the county index names if you pass `ctx.index`, else the
model's (terra lender ~98%).

### Comprehend — tested, rejected
Comprehend DetectEntities was wrong on money (returned the **$137.50 recording fee** as an
amount), buried the lender among Fannie/Freddie/MERS/vendors/notaries, and missed MERS and
program. ~$15/1k. **Do not use it.**

### Run modes
- **Testing / moderate volume / per-shard on an EC2 worker:** `aws/extract-run.mjs`
  (env `COUNTY`,`STATE`,`YEAR`,`LIMIT`,`CONC`). Writes `extracted/<ST>/<county>/<year>/<inst>.json`
  (validated record + `confidence` + `needs_review`). Resumable (skips docs already extracted).
- **Production (millions of docs):** build a **Bedrock batch manifest** from the same prompts
  (one request per doc) — ~50% cheaper, high throughput, no rate juggling. Run the **MERS pass
  as a second batch** over only the `needs_review` records. This is the recommended path at scale.

---

## 4. Stage 3 — Linking to person & parcel

**Person (borrower):** the index `grantors` are the borrowers; `grantees` are the
lender + MERS. Normalize names (see `src/mortgage/names.mjs`: `parseIndexedPersonName`,
`chooseLender` — drops MERS, keeps the real lender, handles DBA/AKA/suffixes).

**Parcel:** the recorder index has **no parcel field**, but for **Duval** the legal
description often embeds a **PIN** (e.g. `PIN 162222-1215`). `src/mortgage/parcel-link.mjs`
→ `parcelIdFromRecord()` normalizes it to the Persist `parcel_identifier` (strip dash, add
`R` → `1622221215R`), and `parcelLookupGremlin()` builds the lookup.
- **Verified:** 89 of ~94 distinct Duval PINs in one month matched a real Persist
  parcel (~95%). Persist has full property coverage for our FL counties — **Duval ~404k
  parcels, Hillsborough ~527k**.
- **Gap:** the PIN is only present in *some* index batches (Jan-2026 ~75%, other months
  ~0% — just lot/subdivision text). For no-PIN records **there is no parcel join available
  today**: Persist's Duval property has only parcel_identifier + physical attrs + tax
  (no `subdivision`, address, owner populated, though the lexicon allows them), and the
  **document text does not print the parcel/RE# either** (only Doc#, book/page, LOAN#,
  MERS). → The real fallback is loading the **county appraiser parcel crosswalk**
  (subdivision+lot → RE#, address → RE#) — the "property spine". That is a data-ingestion
  task, not a text matcher.

---

## 5. Stage 4 — Load into Persist (the target model)

Relevant lexicon (from `describe_schema`):

- **`loan`**: `loan_amount`, `note_amount`, `note_date` (date), `note_rate_percent`,
  `prepayment_penalty_indicator` (bool), `lender_name`, `mortgage_type`
  (`Conventional|Va|Fha|UsdaRuralDevelopment|LocalAgency|StateAgency|PublicAndIndianHousing`),
  `loan_purpose_type` (`Purchase|Refinance|MortgageModification|Unknown`),
  `lien_priority_type`, `occupancy`, `loan_closing_date`, `end_date`, `borrower_count`.
- **`person`**: `first_name`, `middle_name`, `last_name`, `person_identifier`.
- **Edges:** `person_has_loan` (borrower → loan), `property_has_loan` (parcel → loan),
  `finance_relation__has_loan`, `terms_of_loan__has_loan`.

Field mapping from the extractor → loan:
`program` → `mortgage_type` (FHA→Fha, VA→Va, USDA→UsdaRuralDevelopment, GSE→Conventional);
`loanAmount` → `loan_amount` **and** `note_amount`; `noteDate` → `note_date`;
`maturityDate` → `end_date`; `initialRatePercent` → `note_rate_percent`;
`prepaymentPenalty` → `prepayment_penalty_indicator`; `lenderName` → `lender_name`.
Link: borrower `person` —`person_has_loan`→ `loan` ←`property_has_loan`— `property`
(the parcel matched in Stage 3).

### ✅ The `loan` lexicon EXISTS — verified against live Persist (2026-11-28)
A `describe_schema(["loan"])` against the live graph **confirms the `loan` vertex is present**
with every field above, **and** the link edges we need: `property_has_loan`, `person_has_loan`,
`terms_of_loan__has_loan`, `finance_relation__has_loan`. So mortgage data has a real target in
the lexicon today — no new vertex is required. (This resolves the open "does the lexicon support
mortgage?" question from the call: it does.)

### ⚠️ The gap: the published `Mortgage` data group rejects most recorded mortgages
Recorded security instruments usually **do not state the note rate**, and the prepayment penalty
is only knowable from a rider or the program rule. The published lexicon (`Mortgage` data group
`bafkreidopm3ydngeogo7kn32nx7khpp3cjhjy5ujttipnfyj5rljcrl63y`) makes `elephant-cli validate` fail
on all of these (confirmed 2026-11-28 with elephant-cli 1.x on the ten-county e2e and on real
Bexar loans):

- `loan.note_rate_percent`, `loan.prepayment_penalty_indicator`, `loan.loan_amount` and
  `loan.note_amount` may not be null.
- `person_has_loan` **and** `property_has_loan` are required, so an LLC/trust borrower or a loan
  without a confident parcel match cannot be loaded.
- There is no `company_has_loan`, so a company borrower has no edge at all.

elephant-cli needs no change: it validates whatever data group the lexicon manifest publishes.
The fix is a lexicon change in `elephant-xyz/lexicon` (`src/data/lexicon.json`,
[elephant-xyz/lexicon#213](https://github.com/elephant-xyz/lexicon/pull/213)): make the four
fields nullable, make both edges optional, and add `company → loan` (`company_has_loan`,
one-to-many). Rebuild the model composition (`npm run model:composition`); its compatibility
report rates the change `ZERO_BREAKING_STRICT_ADDITIVE`. Validated locally against that proposed
lexicon, every realistic case passes (no rate, no amount, company borrower, no parcel match) and
bad data still fails (a rate given as text, a missing key, an empty borrower list). Real Bexar
loans: 0/5 pass on the published lexicon, 5/5 on the proposed one. Keys stay required: write
`null`, do not leave a field out. Until the change is published, load through Persist (§5b /
`src/mortgage/e2e/`).

Two transform rules the lexicon already enforces:

- **Borrowers:** link a company borrower (LLC, Inc, Trust) with `company_has_loan`; do not drop it
  and do not link the company's owners, who are not on the note. When the matched property already
  has owner vertices in Persist and the borrower matches one, link that vertex; create a new person
  or company only when no owner matches (a new purchase usually post-dates the roll).
- **Name case:** the `person` name pattern allows a capital only at the start of each word part,
  so write `Mcconnell` and `Deleon`, not `McConnell` and `DeLeon`.

---

## 5b. Stage 5 — End-to-end into Persist (the `loan` data group) — **next: Richard**

This is the only piece not yet built. Prove the **extract → transform → validate → persist** cycle
on a **handful of real documents (1–3 per county)** before anyone distributes counties to mine.
Use the **same `elephant-cli` path county data uses** (see the `build-county-transform` and
`county-ingest-run` skills) — just targeting the `loan` vertex instead of `property`:

1. **Extract** — run the terra pipeline (`aws/extract-run.mjs`, §3) on a few S3 docs per county →
   validated `loan` records (`extracted/<ST>/<county>/<year>/<inst>.json`).
2. **Map → lexicon JSON** — apply the field mapping in §5 (`program`→`mortgage_type`,
   `loanAmount`→`loan_amount`+`note_amount`, dates, rate, lender) to produce a `loan` fact, plus a
   `person` (borrower, from the index `grantors`) and the parcel link (§3).
3. **Validate** — `elephant-cli validate <dir> --output-csv errors.csv`. **This is the real test:**
   it tells you which required fields are missing (expect `note_rate_percent` /
   `prepayment_penalty_indicator`). Record them → that's the nullability ask above.
4. **Hash + submit/persist** — `elephant-cli hash`, then the normal submit/ingestion path, exactly
   as county data is pushed. Confirm the `loan` + `person` + edges land in Persist (query with the
   read-only Persist MCP).
5. **Parcel match** — for Duval, `src/mortgage/parcel-link.mjs` (`parcelIdFromRecord`) links the
   PIN → `property`; for no-PIN / other counties there is **no parcel join yet** (§3 gap — design
   the appraiser crosswalk). The test can persist the `loan`+`person` without the parcel edge where
   the PIN is absent, and flag it.

**Done = one document per county visible in Persist as a `loan` with its borrower `person` (and a
`property_has_loan` edge where a parcel was matched), and a written list of any lexicon fields that
had to be made nullable.** Then counties can be distributed to mine at scale.

---

## 6. Code pointers (branch `feat/mortgage-data-group-v2`, PR #462)

Run from `skills/use-oracle/runtime`.
- `src/mortgage/loan-terms.mjs` — `extractLoanTerms` (field extractor) + tests.
- `src/mortgage/names.mjs` — name/lender normalization + tests.
- `src/mortgage/parcel-link.mjs` — PIN → parcel matcher + tests (committed `0c8f7c1`).
- `src/mortgage/documents.mjs`, `bin/elephant-county.mjs` — download/index CLI.
- Persist access: the read-only Persist MCP (`run_gremlin`, `describe_schema`,
  `count_by_label`) against the live graph; writes go through the normal ingestion path
  (not these tools).
- Tests: `npx vitest run tests/mortgage-*.test.mjs` (all green).

---

## 7. What's left (the teammate's scope)

1. **Extract at scale:** the terra pipeline (`aws/extract-run.mjs`, §3) over the S3 documents —
   multimodal `gpt-6.1-terra` on page images + the MERS pass, **no OCR/regex/Comprehend**; write
   validated results keyed by instrument (Bedrock batch for the full corpus).
2. **Link to the correct property (the hard open problem):** borrower (index names → `person`) is
   straightforward; **matching each mortgage to the right parcel is not solved for most records**.
   Duval has a PIN in some legal descriptions (`parcel-link.mjs`, ~95% where present); for no-PIN
   Duval and for every TX/other county there is **no parcel join today** — design the appraiser
   crosswalk (subdivision+lot → RE#, address → RE#) or another reliable link. This is a required
   deliverable, not optional.
3. **Lexicon:** confirmed the `loan` vertex exists (§5); confirm/relax the required fields
   (`note_rate_percent`, `prepayment_penalty_indicator`, amounts) via the e2e validate step.
4. **Load** `loan` + `person` + edges into Persist; expose via the Persist MCP / metrics.
5. **Rate estimation (later):** fill `note_rate_percent` from the market rate at `note_date`
   where the document doesn't state it (as agreed in the meeting).
6. **Coverage:** keep Hillsborough finishing; pursue records-request / bulk-data for the
   CAPTCHA-blocked counties; re-run Maricopa/Duval newest-day gaps in a few days.

---

## 8. Open decisions (for product / Soofi)
- **Mortgage → property link:** no-PIN parcel matching = load the appraiser crosswalk (bigger data
  task) vs. ship PIN-only linking (Duval) first. This is the main unsolved piece.
- Extraction method is **decided: terra on images, batch** (§3) — OCR, regex and Comprehend were
  all tested and rejected on accuracy/cost. Confirm acceptance.
- TX / blocked counties (Dallas now CAPTCHA-blocked too): records request vs. local
  human-in-the-loop runner (`local/local-run.mjs`) vs. leave partial. Never solve/evade a CAPTCHA.

## E2E scripts

The extract -> link -> human review -> Persist scripts used for the 2026-11-28 ten-county e2e and 300-document sample are in
`src/mortgage/e2e/` (start with its README.md).
