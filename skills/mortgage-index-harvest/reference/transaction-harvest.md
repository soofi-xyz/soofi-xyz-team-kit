# Harvest mortgages as closings (transaction harvest)

Team decision, 2026-12-03. A purchase mortgage and its deed are recorded as one closing.
The deed names the property, and Atlas holds the deed with its parcel. So the Mortgage
data group is harvested **by closing, not by mortgage**: every document recorded with the
mortgage comes down with it, and the linker finds the parcel through the deed.

This replaces the first mortgage-only harvest. Run it from scratch for every covered
county, with one exception: a document whose PDF is already in the private document store
is **not downloaded again**, but its `index.json` is still **enriched** with everything
the harvest brings back. A document we already have and one downloaded today end with the
same full `index.json`.

Fit every step to the county's own metadata. There is no universal rule: section 3 says
what identifies a closing in each county.

## 1. Why: what plain deed ±1 gets wrong

"Deed ±1" (take the deed whose instrument or page sits next to the mortgage) looks right
but fails on every refinance: a refinance has no deed of its own, so the neighbour is a
stranger's closing. Measured against an independent parcel signal (printed parcel number,
or the mortgage's own lot/block/subdivision or address):

| County | Plain deed ±1 right | Deed from the same closing right | Same-closing signal |
|---|---|---|---|
| Duval FL | 81.4% | **99.4%** (all 246,004 mortgages, 2020–26) | Clerk `TransactionId` |
| Hillsborough FL | 90.7% | **99.3%** (861 of 867; the 6 are legal spelling variants) | Clerk receipt number (`Recpt #`) |
| Tarrant TX | 77.6% | **100%** (432 of 432) | Deed within ±5, buyer = borrower |
| Bexar TX | 77.2% | **98.8%** | Same |
| Collin TX | 82.7% | **98.1%** | Same |
| Dallas TX | 81.9% | **96.7%** | Same |
| Denton TX | 86.4% | **98.8%** | Same |
| Harris TX | 83.2% | **97.6%** | Deed (W/D, DEED) within ±5, buyer = borrower |
| Mecklenburg NC | 76.0% (−1) | **98.4%** | Deed within ±5 book/page, same day, buyer = borrower |
| Maricopa AZ | 55–67% | **100%** (49 of 49) | Deed at N-1/N-2 sharing a borrower name |

Samples: Duval every 2020–26 mortgage (246,004; checked against the printed parcel number); Hillsborough 2025-06-01..14 (1,770);
Texas 2025-06-16..20 (2,723);
Harris 2025 public days (906); Mecklenburg 2025–26 (67,459); Maricopa 300 mortgages.
Of the Texas ±1 links the clerk could check but **not** confirm, 4% were right.

Rules that follow:

- **Never load a link from plain deed ±1.** Keep it only as a candidate.
- **Never load a link from a borrower name alone.** One owner can hold many properties,
  a recent buyer is still listed at the old house, and common names collide. In
  Hillsborough, name-only links agreed with the legal description 81% of the time.
- **The same minute is not enough.** Unrelated closings share a minute (Tarrant
  D225107813: a deed at +1 in the same minute, different buyer).
- About 30–40% of mortgages are refinances, HELOCs or second mortgages with no deed in
  their closing. Only a property field (section 4, step 1) links them.

## 2. Flow per county

1. **Harvest the closing.** Pull the clerk's metadata for the mortgage and for every
   document that can share its closing: deeds always (warranty, special warranty,
   quitclaim, certificate of title, deed with doc stamps), and the other documents the
   portal ties to the same transaction when it has a transaction id. Keep **every field**
   the portal returns, raw, next to the normalized fields. Do not drop ids the current
   normalizers drop (publicsearch `rsId`, `createdAt`, party types, `returnAddress`;
   Mecklenburg's extra parties; Harris `outlot`).
2. **Build each mortgage's closing** with the county rule in section 3. Record how it was
   found (`transactionId` or `adjacent+buyer=borrower`), the transaction id when there is
   one, and every related document.
3. **Check the document store** for `documents/<ST>/<county>/<year>/<instrument>/`:
   - **Present:** do not download. Back up the current `index.json` once to
     `index-backups/<ST>/<county>/<year>/<instrument>/index.json` (the bucket has no
     versioning), then enrich it: add the `clerk` and `transaction` sections, keep every
     original key (`sha256` too, so the downloader's skip logic still works), and stamp a
     `parserVersion` so the job is resumable.
   - **Absent:** download the document as before and write the same full `index.json`.
4. **Transform** the enriched `index.json` files into lexicon records, linking each
   mortgage to its parcel through the evidence ladder in section 4. How to build that
   script: [`mortgage-transform.md`](mortgage-transform.md).

Run clerk calls where the clerk answers (Duval and Hillsborough time out from outside the
US: use a US EC2 worker with instance-initiated terminate; publicsearch.us needs the real
browser per `real-browser-session`). Pace at 1.5–2 s, save each date window to S3 as soon
as it is fetched, resume by skipping saved windows, and stop on HTTP 403/429 or any
challenge page.

## 3. What identifies a closing, per county

| County | Transaction id? | Closing rule | Data to harvest beyond the mortgage |
|---|---|---|---|
| Duval FL (Acclaim) | **Yes**: grid `TransactionId` | Deed with the same `TransactionId` | Deed grid rows (doc types 87 DEED, 88 DEED DOC STAMP, 83 CERTDEED, 68 A/CDEED) with `TransactionId`, `BookPage`, parties |
| Hillsborough FL (open API) | **Yes**: receipt number, only in the legacy KeywordSearch row `Name` string (`… Recpt # - 7093048`; deeds print `Recpt #: 7093270`) | Deed `(D) DEED` on the same receipt; if a receipt holds 2+ deeds, the one whose buyer = borrower, then the nearest instrument. Same second within ±3 (99.1%) or buyer = borrower within ±3 (99.4%) are fallbacks; same time alone is not | Receipts: `POST /ORIPublicAccess/api/CustomQuery/KeywordSearch` `{"QueryID":316,"QueryLimit":5000,"Keywords":[record date ≥ day start, ≤ day end (keyword 1634)]}`, one call a day (split by time if it reaches 5,000; parse the string, keep instrument, receipt, doc label, time). Deed rows from the Search API with `["(D) DEED"]` for buyer names |
| Tarrant, Bexar, Collin, Dallas, Denton TX (publicsearch.us) | No (`rsId` is a running number; consecutive within a closing in Tarrant only) | Deed within ±5 instruments whose grantee = the mortgage's grantor. Tarrant: same submitter (`returnAddress.addressName`) is a second check | Deed index: Tarrant `D` (and `MD`); Bexar `DEED`; Collin `DEED`; Dallas `WD`, `DE`, `QCD`, `GD`, `SD`; Denton `WD`, `DE`, `QCD`, `GD`, `CORRTN WAR DEED`. About 1,085 deeds a day across the five |
| Harris TX (RP.aspx) | No; no recording time | Deed (`W/D`, `DEED`) within ±5 instruments, grantee = borrower | Deed rows for the same day windows; `outlot` |
| Mecklenburg NC (Aumentum) | No; date only | Deed within ±5 documents in book/page order, same record date, buyer = borrower. Atlas sales carry buyer names, so no deed harvest is needed | All parties (82% of mortgages have more than the first borrower) |
| Maricopa AZ (public API) | No (the API's `transactionId` fields are payments) | Deed at N-1 or N-2 (up to N-5 past disclaimer deeds) sharing a normalized borrower name. Time adds nothing on top | Borrower names (`/documents/{n}`, one call per mortgage); recording minute from `/document/returnlog/mailback/{n}` if wanted |

Instrument quirks: Denton `instrumentNumber` has no year (use `documentNumber`,
`2025-66420`); Maricopa recording numbers are `YY` + sequence; Harris days are gap-free
sequences (`RP-2026-439821`…); Mecklenburg and Wake order by book/page. Holidays differ
by county (Juneteenth 2025: four Texas counties recorded nothing, Collin did).

Maricopa's API answers HTTP 403 `"Document is blocked"` for some single restricted
documents. Treat it as a stop until the operator decides whether a single blocked
document may be skipped.

## 4. The `index.json` after enrichment

```json
{
  "...original keys": "unchanged (instrument, recordDate, docType, files, sha256, source)",
  "clerk": {
    "source": "<portal and endpoint>",
    "parserVersion": "<county>-clerk-vN",
    "harvestRun": "<run id>",
    "recordDateTime": "2026-01-30T14:03:35-05:00",
    "grantors": ["..."], "grantees": ["..."],
    "legalDescriptions": ["..."], "legals": [{"lot": "", "block": "", "subdivision": ""}],
    "propertyAddresses": [], "parcelNumber": null, "consideration": null,
    "raw": {"...": "every field of the clerk row exactly as returned"}
  },
  "transaction": {
    "method": "transactionId | adjacent+buyer=borrower | none",
    "transactionId": 5267601,
    "documents": [
      {"instrument": "2025129662", "bookPage": "21312/1519", "docType": "DEED",
       "recordDateTime": "...", "grantors": ["..."], "grantees": ["..."],
       "legal": "...", "offset": -1}
    ]
  }
}
```

The file holds the clerk's record only. **No parcel id from matching goes into it**: the
parcel link is the transform's output.

Enrichment already done (2026-12-03): Hillsborough 283,393 of 283,398 (`clerk` only);
Duval 245,034 in progress (`clerk` from the detail page and grid); Tarrant 2,391 of
about 44,000. No county has a `transaction` section yet.

## 5. Status and gaps per county (2026-12-03)

| County | Index-only link rate today | Next |
|---|---|---|
| Duval | 93% on 100 enriched. Over all 246,004: TransactionId deed places 48.9% at 99.4%, and adds 22.4 points over the parcel number printed in the grid legal | Add `transaction` to all `index.json`; deeds 2020–26 harvested (266,772 rows) |
| Hillsborough | 80% with names; 67% confirmed by two signals. Receipt pairing places 54% of mortgages at 99.3% (most of the rest are refinances) | Harvest receipts 2021–26 (about 2,200 calls) and deeds; add `transaction`; Atlas deeds end about mid-2026 |
| Tarrant | 96% (address + legal) on the fixed harvest | Re-harvest mortgages (only 5% have address/legal) and deeds |
| Bexar / Collin / Dallas / Denton | 82–85% with the same-closing rule (sample) | Deed index harvest |
| Harris | 78% legal; 89% with the deed rule (2025) | 2025–26 windows were never harvested; Atlas deeds end 2025-12-31 |
| Mecklenburg | 77% confirmed (deed rule 46% + lot/plat confirmed by owner 31%) | All parties (needs the disclaimer yes); condo and subdivision→plat tables |
| Maricopa | About 20% (Atlas keeps only each parcel's latest sale) | Borrower names for every mortgage; person owners are missing from Atlas |
| Wake, Clark, Cobb, Fulton, Gwinnett | Blocked (CAPTCHA or terms); nothing held | Record as blocked (`SKILL.md` section 6) |
