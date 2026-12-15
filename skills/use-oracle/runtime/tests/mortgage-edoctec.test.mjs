import { describe, expect, it } from "vitest";
import { edoctecDocTypes, edoctecFetcher, edoctecRows, edoctecTotals, normalizeEdoctec } from "../src/mortgage/edoctec.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = MORTGAGE_PROFILES["comanche-tx"];

const formHtml = `<form action="/ComanchePublicRecords/Search/AdvanceSearch" method="post">
<input name="__RequestVerificationToken" type="hidden" value="tok123" />
<select class="form-control" id="InstrumentTypeID" name="InstrumentTypeID"><option value="">-- All --</option>
<option value="155">DEED OF TRUST</option><option value="62">HOME EQUITY DEED/TRUST</option><option value="1">RELEASE OF LIEN</option>
<option value="181">HOMESTEAD LIEN CONTRACT &amp; D/T</option></select></form>`;

const tr = (inst, date, party, name, type) => `<tr>
<td>${inst}</td><td>${date}</td><td>566</td><td>332</td><td>${party}</td><td>${name} </td><td>${type}</td>
<td>
WRIGHTS ADDITION COMANCHE   <br />
0.413 ACRES   </td><td>27</td>
<td><a href="/ComanchePublicRecords/Home/ViewDetails?instrumentNo=${inst}" class="btn"></a></td></tr>`;

const resultHtml = (docs, rows, page, pages, body) => `<span class="badge">${docs} Documents</span>
<span class="badge">${rows} Total Records</span><span class="badge">Page ${page} of ${pages}</span>
<table><tr><th>Instrument No</th></tr>${body}</table>`;

const day = [
  tr("26-3120", "12/01/2026", "Grantor", "BROOKS, CHERYL", "DEED OF TRUST"),
  tr("26-3120", "12/01/2026", "Grantee", "FREEDOM MORTGAGE CORPORATION", "DEED OF TRUST"),
  tr("26-3121", "12/01/2026", "Grantor", "SMITH, JO", "RELEASE OF LIEN"),
];

/** A fake site: serves the form, then the result pages in order. */
const site = (pages) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body });
    const text = /AdvanceSearch$/.test(url) && init.method === "GET" ? formHtml : pages.shift();
    return { status: 200, url, headers: { getSetCookie: () => ["ASP.NET_SessionId=abc; path=/"] }, text: async () => text };
  };
  return { calls, fetchImpl };
};

describe("eDocTec page parsing", () => {
  it("reads the Document Type list, totals and party rows", () => {
    expect(edoctecDocTypes(formHtml).get("181")).toBe("HOMESTEAD LIEN CONTRACT & D/T");
    expect(edoctecTotals(resultHtml("1,016", "4,070", 2, 3, ""))).toEqual({ documents: 1016, rows: 4070, page: 2, pages: 3 });
    const rows = edoctecRows(resultHtml(2, 3, 1, 1, day.join("")));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ instrument: "26-3120", filed: "12/01/2026", book: "566", partyType: "Grantor", docType: "DEED OF TRUST", legal: ["WRIGHTS ADDITION COMANCHE", "0.413 ACRES"] });
  });

  it("groups party rows into one record per instrument", () => {
    const rows = edoctecRows(day.slice(0, 2).join(""));
    const rec = normalizeEdoctec(rows, profile, "base", "2026-12-15T00:00:00Z");
    expect(rec).toMatchObject({
      requestIdentifier: "comanche-tx-rec:26-3120",
      recordDate: "2026-12-01",
      grantors: ["BROOKS, CHERYL"],
      grantees: ["FREEDOM MORTGAGE CORPORATION"],
      legalDescriptions: ["WRIGHTS ADDITION COMANCHE", "0.413 ACRES"],
    });
  });
});

describe("edoctecFetcher", () => {
  const opts = (fetchImpl) => ({ baseUrl: profile.baseUrl, docTypeIds: ["155", "62"], profile, fetchImpl, pageDelayMs: 0 });

  it("reads the whole day, checks the totals and keeps the mortgage types", async () => {
    const s = site([resultHtml(2, 3, 1, 1, day.join(""))]);
    const out = await edoctecFetcher(opts(s.fetchImpl))("20261201", "20261201");
    expect(out.complete).toBe(true);
    expect(out.records.map((r) => r.instrumentNumber)).toEqual(["26-3120"]);
    const post = new URLSearchParams(s.calls[1].body);
    expect(post.get("DateFrom")).toBe("2026-12-01");
    expect(post.get("DateTo")).toBe("2026-12-02");
    expect(post.get("InstrumentTypeID")).toBe("");
    expect(post.get("__RequestVerificationToken")).toBe("tok123");
  });

  it("follows the page links", async () => {
    const s = site([resultHtml(2, 3, 1, 2, day.slice(0, 2).join("")), resultHtml(2, 3, 2, 2, day[2])]);
    const out = await edoctecFetcher(opts(s.fetchImpl))("20261201", "20261201");
    expect(out.complete).toBe(true);
    expect(s.calls[2].url).toMatch(/AdvancePagedSearch\?page=2$/);
  });

  it("is incomplete when rows or documents do not match the site's totals", async () => {
    let s = site([resultHtml(2, 4, 1, 1, day.join(""))]);
    expect((await edoctecFetcher(opts(s.fetchImpl))("20261201", "20261201")).complete).toBe(false);
    s = site([resultHtml(3, 3, 1, 1, day.join(""))]);
    expect((await edoctecFetcher(opts(s.fetchImpl))("20261201", "20261201")).complete).toBe(false);
  });

  it("is incomplete when a row is outside the window", async () => {
    const s = site([resultHtml(2, 3, 1, 1, day.join("").replace(/12\/01\/2026/, "12/02/2026"))]);
    expect((await edoctecFetcher(opts(s.fetchImpl))("20261201", "20261201")).complete).toBe(false);
  });

  it("counts an empty day as complete", async () => {
    const s = site([resultHtml(0, 0, 1, 1, "") + '<div class="alert">No results found.</div>']);
    expect(await edoctecFetcher(opts(s.fetchImpl))("20261129", "20261129")).toEqual({ records: [], complete: true, expected: 0 });
  });

  it("stops on a human check and on an unknown type id", async () => {
    const s = site(['<div class="g-recaptcha"></div>']);
    await expect(edoctecFetcher(opts(s.fetchImpl))("20261201", "20261201")).rejects.toThrow(/human check/);
    const t = site([]);
    await expect(edoctecFetcher({ ...opts(t.fetchImpl), docTypeIds: ["999"] })("20261201", "20261201")).rejects.toThrow(/not on the site's list/);
  });
});
