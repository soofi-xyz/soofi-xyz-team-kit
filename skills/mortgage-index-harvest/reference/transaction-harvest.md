# Harvest mortgages with their closing documents (transaction harvest)

Team decision, 2026-12-03. Every document the clerk ties to a mortgage's closing comes down
with the mortgage, and its clerk metadata goes into the mortgage's `index.json`. Where the
clerk publishes a transaction id, the deed recorded in the same closing can give the parcel
when the mortgage's own record has none ([`parcel-linking.md`](parcel-linking.md)).

Run it for every covered county, with one exception: a document whose PDF is already in the
private document store is **not downloaded again**, but its `index.json` is still
**enriched** with everything the harvest brings back. A document we already have and one
downloaded today end with the same full `index.json`.

## 1. Discover every field the clerk publishes

Do this for every county before harvesting, and again when a portal changes. The goal is a
**field inventory**: every field the public site exposes for mortgages and deeds, where it
lives, and whether the harvester keeps it. Then harvest everything on that inventory.

1. **Walk every public route**, in the real browser where the site needs one, one tab at
   a time, at the usual pace:
   - the search results grid, every column (not only the ones the harvester parses);
   - the document detail page;
   - the site's own background data calls (open the browser's network log: the JSON or
     XHR behind the grid and the detail page often carries more than the page shows);
   - other search modes (by name, book/page, date, doc type, parcel, legal);
   - legacy, keyword or custom-query endpoints the site still serves (the clerk's own
     pages call them, for example for a "released through" banner);
   - cross-reference, "related documents" and marginal-reference links;
   - free daily or bulk index files.
2. **Look for these first:**
   - a parcel, PIN, account or folio number field, and a PIN printed in the legal text;
   - a transaction, receipt, package, batch, e-recording submission or envelope id shared
     by documents recorded together;
   - every party with its role (all borrowers, not only the first);
   - the recording time (to the second, the minute, or date only), the submitter or
     return-to name, the legal description and any property address.
3. **Write the inventory** in the county's notes: field, example value, route, fill rate
   on a sample day, kept or dropped. Extend the harvester to keep every field on it,
   raw, next to the normalized fields.

Stay inside the access rules: accept a disclaimer only with the operator's yes (once per
site), never touch a CAPTCHA or challenge, never open document images to find metadata,
stop on HTTP 403/429.

## 2. Transaction ids and deed types per county

| County | Transaction id | Deed types to harvest |
|---|---|---|
| Duval FL (Acclaim) | Grid `TransactionId` | 87 DEED, 88 DEED DOC STAMP, 83 CERTDEED, 68 A/CDEED, with `TransactionId`, `BookPage`, parties |
| Hillsborough FL (open API) | Receipt number, only in the legacy KeywordSearch row `Name` string (`… Recpt # - 7093048`; deeds print `Recpt #: 7093270`). `POST /ORIPublicAccess/api/CustomQuery/KeywordSearch` `{"QueryID":316,"QueryLimit":5000,"Keywords":[record date ≥ day start, ≤ day end (keyword 1634)]}`, one call a day (split by time if it reaches 5,000); keep instrument, receipt, doc label, time | `(D) DEED` from the Search API |
| Tarrant, Bexar, Collin, Dallas, Denton TX (publicsearch.us) | None (`rsId` is a running number) | Tarrant `D`, `MD`; Bexar `DEED`; Collin `DEED`; Dallas `WD`, `DE`, `QCD`, `GD`, `SD`; Denton `WD`, `DE`, `QCD`, `GD`, `CORRTN WAR DEED` |
| Harris TX (RP.aspx) | None; no recording time | `W/D`, `DEED`; keep `outlot` |
| Mecklenburg NC (Aumentum) | None; date only | All parties from the detail page |
| Maricopa AZ (public API) | None (the API's `transactionId` fields are payments) | Borrower names (`/documents/{n}`, one call per mortgage) |

Re-check this table with section 1 on every county: portals change, and a field nobody found
yet may appear (Hillsborough's receipt number turned up in a legacy endpoint after the first
harvest had missed it).

Instrument quirks: Denton `instrumentNumber` has no year (use `documentNumber`,
`2025-66420`); Maricopa recording numbers are `YY` + sequence; Harris days are gap-free
sequences (`RP-2026-439821`…); Mecklenburg and Wake order by book/page. Holidays differ
by county (Juneteenth 2025: four Texas counties recorded nothing, Collin did).

Maricopa's API answers HTTP 403 `"Document is blocked"` for some single restricted
documents. Treat it as a stop until the operator decides whether a single blocked
document may be skipped.

## 3. Flow per county

1. **Harvest the closing.** Pull the clerk's metadata for the mortgage and for every
   document the clerk ties to the same transaction id, and the deeds of section 2. Keep
   **every field on the county's inventory** (section 1), raw, next to the normalized
   fields. Do not drop ids the current normalizers drop (publicsearch `rsId`, `createdAt`,
   party types, `returnAddress`; Mecklenburg's extra parties; Harris `outlot`).
2. **Group each mortgage's closing** by the clerk's transaction id. Record the transaction
   id and every document that shares it. Where the clerk publishes no transaction id, the
   `transaction` section says `"method": "none"` and lists no documents.
3. **Check the document store** for `documents/<ST>/<county>/<year>/<instrument>/`:
   - **Present:** do not download. Back up the current `index.json` once to
     `index-backups/<ST>/<county>/<year>/<instrument>/index.json` (the bucket has no
     versioning), then enrich it: add the `clerk` and `transaction` sections, keep every
     original key (`sha256` too, so the downloader's skip logic still works), and stamp a
     `parserVersion` so the job is resumable.
   - **Absent:** download the document as before and write the same full `index.json`.
4. **Transform** the enriched `index.json` files into lexicon records, linking each
   mortgage from clerk metadata only. How to build that script:
   [`mortgage-transform.md`](mortgage-transform.md).

Run clerk calls where the clerk answers (Duval and Hillsborough time out from outside the
US: use a US EC2 worker with instance-initiated terminate; publicsearch.us needs the real
browser per `real-browser-session`). Pace at 1.5–2 s, save each date window to S3 as soon
as it is fetched, resume by skipping saved windows, and stop on HTTP 403/429 or any
challenge page.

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
    "method": "transactionId | none",
    "transactionId": 5267601,
    "documents": [
      {"instrument": "2025129662", "bookPage": "21312/1519", "docType": "DEED",
       "recordDateTime": "...", "grantors": ["..."], "grantees": ["..."],
       "legal": "...", "parcelNumber": "..."}
    ]
  }
}
```

The file holds the clerk's record only. **No parcel id from linking goes into it**: the
parcel link is the transform's output.

Enrichment already done (2026-12-03): Hillsborough 283,393 of 283,398 (`clerk` only);
Duval 245,034 in progress (`clerk` from the detail page and grid); Tarrant 2,391 of
about 44,000. Duval deeds 2020–26 harvested (266,772 rows).
