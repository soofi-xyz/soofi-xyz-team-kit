# Vendor notes for real-browser harvests

Dated findings, per vendor platform. Add to this file when a run teaches something new, with
the county and the measurement. Full appraiser recipes stay in
[`../../use-oracle/reference/cookbooks/`](../../use-oracle/reference/cookbooks/README.md).

## Accela Citizen Access (permits)

*Cobb County GA, `aca-prod.accela.com/COBBCO`, 2026-11-27 to 2026-11-29.*

- **Challenge:** Cloudflare in front, passed by the real profile. Searching Building
  records needs a registered (free) account.
- **Paging:** 10 rows per page, fixed. Large searches show "100+" but keep paging; no result
  cap seen (one week paged to 267 rows).
- **No bulk export:** Cobb's results show no "Download results" link in any module.
- **Pacing:** 14–16 s brought a Cloudflare block about every 75 minutes; 25 s brought five
  HTTP 429s in two hours and an auto-pause; 40 s plus 0–5 s jitter ran clean.
- **Details:** one request per record. The inspections tab loads through the page's own
  postback after the detail page; wait for it to get inspections at no extra request.
  Processing status, fees and related records each cost one more request.
- **History:** Cobb's Building module starts 2005-01-03.

## OpenGov Permitting & Licensing (permits)

*Austell and Smyrna GA, `<slug>.portal.opengov.com`, API `api-east.viewpointcloud.com/v2/<slug>/`,
2026-11-27.*

- **Challenge:** Cloudflare Turnstile. One-time token, then an `X-Turnstile-Clearance` valid
  about 12 h (local storage `cf_turnstile_clearance`), then a per-request proof. The real
  profile passed invisibly; a fresh Chrome got the visible box and headless hung on
  "Searching…".
- **Listing:** `/record_types` is public. `/records?recordTypeID=<id>` returns rows including
  `mbl` (the county parcel id). For anonymous users page 2 and later come back empty and the
  total reports only the filtered page. Use one page-1 call with a large `page[size]` sized
  from the default call's `links.last`; the server honoured 10,000. Split a type over 10,000
  by sorting oldest-first in a second call.
- **Per record:** `/docs?recordID=` (issued documents: issue date, contractor, cost, scope,
  final inspection) is public. `form_field_entries` is public in Austell and redirects to
  login in Smyrna. Inspections, workflow steps and multi-entry sections need a login.
- **Do not** walk `/records/<id>`. 403s on hidden ids drop the clearance.
- **Pacing:** one call every 20–30 s per portal, both portals at once, ran clean for days.

## SagesGov (permits)

*Marietta GA, `www.sagesgov.com/marietta-ga/portal/`, 2026-11-27.*

- **Challenge:** reCAPTCHA v2 checkbox on every search submit. Paging needs no tick.
- `ErrorCode=CRIT` or "please specify the criteria" after a tick means the form state was
  lost. Refill and wait for a new tick.
- Permitting went live 2020-01-02, so history starts there.

## iWorQ (permits)

*Kennesaw GA, `kennesaw.portal.iworq.net`, 2026-11-27.*

- Module numbers are separate registers. `/601` was the Planning & Zoning register;
  `/600` building permits needed a contractor access code.
- Invisible reCAPTCHA on search, passed by the real profile. The search has no date fields.

## Harris Recording Solutions Acclaim (recorder)

*Clark County NV, `recorderecomm.clarkcountynv.gov/AcclaimWeb/`, 2026-11-28.*

- Invisible reCAPTCHA on Search, passed by the real profile; plain `curl` timed out.
- Search by document type and record date works. Results come as JSON from
  `POST /AcclaimWeb/Search/GetSearchResults` (`{Data, Total}`), up to 500 rows per page, and
  an "Export to CSV" button exists.
- Index fields: parties, instrument number, document type, record date, parcel. Deeds of
  trust show no loan amount. Document images are paid ($1 per page).

## Tyler Technologies Self-Service (recorder)

*Wake County NC, `rodrecords.wake.gov/web/`, 2026-11-28.*

- A disclaimer with a reCAPTCHA v2 checkbox gates the whole app, enforced by the server
  (direct search URLs redirect back to it). Needs a human tick; session lifetime not
  measured.

## Landmark Web (recorder)

*Cobb County GA Superior Court Clerk, 2026-11-28.*

- The application returned ASP.NET 500 errors to every client during a holiday closure.
  Retry before classifying. Georgia's statewide real-estate index (GSCCCA) is the
  subscription alternative.
