# Source cookbooks

One recipe per **vendor platform**, not per county: a recipe serves every county on that
platform. Read the matching recipe before probing a source, and update it when a run teaches
something new (dated, with the county and the measurement).

| Vendor | Recognize it by | Recipe |
|---|---|---|
| Schneider Geospatial qPublic | `qpublic.schneidercorp.com/Application.aspx?AppID=…` | [`qpublic.md`](./qpublic.md) |
| Accela Citizen Access (bulk by case-number prefix) | `aca-prod.accela.com/<AGENCY>/Cap/CapHome.aspx?module=…` | [`accela-case-prefix.md`](./accela-case-prefix.md) |

Each recipe states: URL patterns and how to find the county's IDs, identifier format,
access (egress, challenge, session rule), readiness condition, the **data container**
(the selector of the element to keep as transform input, with full vs trimmed size),
record inventory, measured capture and transform throughput, CLI support, and known
pitfalls. Trimming and parsing rules for every HTML source:
[`../../../build-county-transform/reference/html-capture-and-parsing.md`](../../../build-county-transform/reference/html-capture-and-parsing.md). General rules live in
[`../source-access.md`](../source-access.md).

Every page, file or response a recipe captures goes to the prepare archive
`s3://elephant-oracle-prepare` with `npm run archive -- upload`, one folder per parcel
(`--each`) or one bulk download (`--kind bulk`):
[`../prepare-archive.md`](../prepare-archive.md).

Short, dated findings for permit and recorder portals harvested through a real browser
(Accela, OpenGov, SagesGov, iWorQ, Acclaim, Tyler Self-Service, Landmark) are in
[`../../../real-browser-session/reference/vendor-notes.md`](../../../real-browser-session/reference/vendor-notes.md).

Working county code for each vendor is listed in `VENDORS.md` of
`elephant-xyz/Counties-trasform-scripts`
([`../county-code-collection.md`](../county-code-collection.md)); start from it before
writing a new fetcher.

Add a recipe when a second county on the same vendor is likely (Accela Citizen Access,
Cloudpermit, iWorQ, OpenGov, SagesGov, Tyler EnerGov are the next candidates).
