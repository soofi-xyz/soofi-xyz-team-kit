# Raising a county's link rate: compare the clerk with the county's own records

Use this when a county's mortgages link below about 90% with the basic rules
([`mortgage-transform.md`](mortgage-transform.md) §3–4). Most of what is left are
refinances: there is no deed in their closing, and the clerk prints only a short legal
description (often a subdivision name the parcel data spells differently, an acreage, or
"see document"). The fix is to compare the **clerk website** with the **county's own
property records**, and to follow each refinance back to the borrower's earlier mortgage.

## 1. Public sources only

Every piece of linking evidence must come from a source an outside miner could reach
without our accounts or context:

- **The clerk's website:** the mortgage, the deeds, the borrower's other recordings, the
  detail page (all parties, recording time).
- **The county's own public property records:** the appraiser or assessor property
  search and its public downloads, and the county GIS layers (parcels, sales, subdivision
  boundaries).
- **Atlas**, which is published on IPFS.

Never use our private copies: harvest working files, S3 handover folders, Persist, or data
another miner gathered that is not published. Download a dated copy of each county layer
you use, record its URL and date in the findings doc, and let the transform read that
copy, never the live service.

## 2. What to take from the county's records

Look for these, the same way `transaction-harvest.md` §2 inventories the clerk:

| Layer | Gives | Mecklenburg NC | Harris TX |
|---|---|---|---|
| Parcels | Parcel id, legal (lot, block, plat), owners, situs address, acreage, condo flag | `meckgis.mecklenburgcountync.gov/server/rest/services` → `TaxParcel_camadata` | HCAD `download.hcad.org/data/CAMA/<year>/Real_acct_owner.zip` |
| Sales or deeds | Every sale of a parcel: deed book/page or clerk number, buyer, seller, date | `TaxParcelSales` (`legalreference` = book-page) | `deeds.txt` in the same zip; `www.gis.hctx.net/arcgis/rest/services/HCAD/Parcels/MapServer/0` (`clerk_id`) |
| Subdivision boundaries | Subdivision name → area on the map | `Subdivisions` | not found |

Note how fresh each layer is: it decides which recent mortgages can link. Mecklenburg's
2026 sales had blank buyer names (Dec 2026). Harris `clerk_id` stopped near Sept 2026 and
`deeds.txt` at Dec 2025.

## 3. Methods, in the order to try them

Measure each on a sample against an independent answer (the closing deed, or a refinance
whose earlier mortgage is already linked), and adopt it only at 96% agreement or better
(`transaction-harvest.md` §3). The Mecklenburg figures below are the result to beat.

| # | Method | How | Mecklenburg agreement |
|---|---|---|---|
| 1 | **Closing deed → parcel through the county's sales list** | When the closing deed is not in Atlas (too new), look its book/page or clerk number up in the county's sales/deed layer | Same rule as the closing deed (96.7–100% across counties) |
| 2 | **Subdivision → plat table from all years** | Learn which plat each subdivision name is on from every past deed whose clerk legal and county parcel are both known; then lot (+block) on that plat | 99.2% |
| 3 | **Lot inside the subdivision boundary** | Parcels inside the boundary named like the mortgage's subdivision, with the same lot and block. Alone, it needs a name confirmation | 98.7% |
| 4 | **Earlier purchase by the borrower** | The borrower is a past buyer (county sales) or the current owner of a parcel **and** its lot/block match **and** its subdivision is consistent (on the subdivision's plats or inside its boundary) | 98.1% |
| 5 | **Condo name → unit file** | Learn condo name → the county's unit-ownership file from past condo deeds; then the unit number | 98.8% |
| 6 | **Earlier mortgage (refinances)** | See section 4 | 97.3% |
| 7 | **Address in the legal = county situs address** | The clerk's legal is a street address. Accept a house-number range ("3013-3015") and any street-type spelling (BOULEVARD = BV = BLVD, ROAD = RD, …); drop the unit and city. Link only when one parcel has that street and a number in the range **and** a borrower owns or bought it. Example: "3013-3015 WILKINSON BOULEVARD", Wilkinson Steel Yard LLC → parcel 11701118 (3015 Wilkinson Bv) | With the owner check 99.6% (purchases), 100% (refinances); the address alone 98.0%; 88.6% when only land owned before the mortgage counts, so always keep the owner check |
| 8 | **Exact acreage** | The clerk's legal is only "<n> ACRES" → the parcel whose county **legal acres** equals n **exactly** and whose owner or past buyer is a borrower; exactly one parcel. Example: "1.148 ACRES", borrower Napoli Farms → parcel 13704246, legal acres 1.148, owned by Napoli Farms | 99.5% on refinances, 99.6% on purchases; 94.1% when only land owned before the mortgage counts, so treat round sizes (10.00 acres) with care |
| 9 | **Misspelled or shortened subdivision name** | The clerk typed the name with a typo ("HUNTINGTONTOWNE" for Huntingtowne Farms) or left words off ("Bordeaux at Vineyard" for Bordeaux at Vineyard Point). Link only when one parcel has the same lot (and block), a borrower as owner or past buyer, and lies inside a county subdivision outline whose name is close (spelling ratio 0.85+, or the clerk's name is the start of it). A near name on its own is never enough | 99.9% overall; 99.93% (purchases) and 100% (2,054 refinances) where the name was not exact; 98.5% when only land owned before the mortgage counts |

Combine them: link only when the methods that answer do not disagree. A method that does
not use names (2, 3, 5), when it is the only one answering, needs the borrower's surname
among the parcel's owners or buyers, or a second method agreeing; otherwise hold it.

**Rejected after measurement, never use:**
- similar subdivision names on their own (74%; Telge Ranch West is not Telge Ranch, Larchmont is not Marchmont); a near name is only safe with the lot, the borrower and the outline of method 9;
- method 4 without the subdivision check (63%: builders own the same lot number in many subdivisions);
- acreage + borrower with a loose size match (41%); only the exact legal-acres match of method 8 is safe;
- "see document" + borrower (44%);
- a borrower name on its own.

## 4. Find the original mortgage of a refinance

A refinance pays off an earlier mortgage on the same house, by the same borrower. Follow
it back:

1. Search the clerk index by the borrower's name (every borrower, from the detail page)
   for earlier mortgages, recorded before this one.
2. Keep those whose legal description is **identical** after normalization (same lot,
   block, subdivision, section; same acreage, unit or reserve text).
3. If exactly one parcel is already linked to those earlier mortgages (for example the
   purchase mortgage, through its closing deed), link the refinance to that parcel.
4. If they point to two or more parcels, leave it unlinked (`ambiguous`).

In Mecklenburg this placed 224 more mortgages at 97.3% agreement. Most were the hardest
cases: acreage-only (74), condo units (41) and "see document" (18).

## 5. Use every borrower

Many indexes keep only the first borrower, but most mortgages have two or more. The
clerk's detail page lists every party, and in Mecklenburg also the recording time to the
second and the returnee. Harvest all borrowers and use every one of them in each name
comparison: buyer = borrower, name confirmation, and the earlier-mortgage search.

## 6. Measured result, Mecklenburg NC (Dec 2026)

Out of 21,326 mortgages:

| | Linked | Rate |
|---|---|---|
| Basic rules (clerk + Atlas) | 16,712 | 78.4% |
| + county records, methods 1–5 and 7 | +2,471 | 90.0% |
| + earlier mortgage, method 6 | +224 | 91.0% |
| + exact acreage, method 8 | +130 | 91.6% |
| + misspelled or shortened name, method 9 | +189 | 92.5% |
| + address ranges and abbreviations, method 7 | +19 | **92.6%** |
| Same, using the county's records without Atlas | 19,103 | 89.6% |

Before methods 8 and 9: **1,919 left (9.0%)**. Method 8 linked 130 acreage-only mortgages and method 9 linked 189 with a misspelled or shortened subdivision name, leaving 1,600; the wider address rule (method 7) then linked 19 more, leaving **1,581 (7.4%)**.
- **801 give nothing to match on:** acreage only, "see document", blank, no lot, or an
  address the county does not have.
- **1,118 have a lot but no single safe answer:** a subdivision never seen in a sale, a lot
  not on the known plats, a condo without a match, several parcels fitting, or an owner who
  is not the borrower.

114 of those were held back for lack of a name confirmation.

Harris TX is being measured the same way; record its result here when it is final.
