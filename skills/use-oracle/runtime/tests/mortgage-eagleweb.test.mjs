import { describe, expect, it } from "vitest";
import { eagleWebFetcher, parseEagleWebResults } from "../src/mortgage/eagleweb.mjs";

const row = (node, num, date) => `<tr class="odd">
<td><strong><a href='../eagleweb/viewDoc.jsp?node=${node}'>Deed Of Trust<br/>
${num}</a></strong></td>
<td><a href='../eagleweb/viewDoc.jsp?node=${node}'>${date} 08:06:47 AM  <br>Grantor: <b>DOE, JANE </b><br>Grantee: <b>BANK, N A</b></a></td>
<td></td></tr>`;
const page = (total, rows) => `<div>${total} items found, displaying 1 to ${rows.length}.</div><table>${rows.join("")}</table>`;

describe("EagleWeb results", () => {
  it("parses the total and each row", () => {
    const p = parseEagleWebResults(page(2, [row("DOC1", "7529446", "12/01/2026"), row("DOC2", "7529450", "12/01/2026")]));
    expect(p.total).toBe(2);
    expect(p.rows[0]).toMatchObject({ node: "DOC1", docType: "Deed Of Trust", docNumber: "7529446", recordDate: "2026-12-01", grantor: "DOE, JANE", grantee: "BANK, N A" });
  });

  const fakeFetch = (pages) => async (url, init) => {
    const u = String(url);
    const headers = (loc) => ({ get: (n) => (n === "location" ? loc ?? null : null), getSetCookie: () => [] });
    if (u.endsWith("loginPOST.jsp")) return { status: 200, headers: headers(), text: async () => "" };
    if (u.endsWith("docSearch.jsp")) return { status: 200, headers: headers(), text: async () => '<form name="docSearch">' };
    if (u.endsWith("docSearchPOST.jsp")) return { status: 302, headers: headers("/recorder/eagleweb/docSearchResults.jsp?searchId=0") };
    const n = Number(/page=(\d+)/.exec(u)?.[1] ?? 1);
    return { status: 200, headers: headers(), text: async () => pages[n - 1] ?? page(0, []) };
  };
  const profile = { county: "spokane-wa", state: "WA", requestIdentifierPrefix: "spokane-wa-rec" };

  it("reads every page and reports complete", async () => {
    const pages = [page(2, [row("DOC1", "1", "12/01/2026")]), page(2, [row("DOC2", "2", "12/01/2026")])];
    const f = eagleWebFetcher({ baseUrl: "https://x.test/recorder", docTypes: ["DT"], profile, fetchImpl: fakeFetch(pages), pageDelayMs: 0 });
    const r = await f("20261201", "20261201");
    expect(r).toMatchObject({ complete: true, expected: 2 });
    expect(r.records.map((x) => x.requestIdentifier)).toEqual(["spokane-wa-rec:1", "spokane-wa-rec:2"]);
  });

  it("is not complete when rows are missing", async () => {
    const f = eagleWebFetcher({ baseUrl: "https://x.test/recorder", docTypes: ["DT"], profile, fetchImpl: fakeFetch([page(3, [row("DOC1", "1", "12/01/2026")])]), pageDelayMs: 0 });
    expect((await f("20261201", "20261201")).complete).toBe(false);
  });

  it("is not complete when a row is outside the window", async () => {
    const f = eagleWebFetcher({ baseUrl: "https://x.test/recorder", docTypes: ["DT"], profile, fetchImpl: fakeFetch([page(1, [row("DOC1", "1", "11/30/2026")])]), pageDelayMs: 0 });
    expect((await f("20261201", "20261201")).complete).toBe(false);
  });
});

describe("EagleWeb site differences", () => {
  it("reads 'One item found.' and the nested-table row layout", async () => {
    const { parseEagleWebResults } = await import("../src/mortgage/eagleweb.mjs");
    const html = `<span class="pagebanner">One item found.</span><table id="searchResultsTable"><tbody><tr class="odd">
<td><strong>Deed Of Trust<br/>
320709</strong></td>
<td><a href='../eagleweb/viewDoc.jsp?node=DOC948S6'><b> Rec. Date: </b>12/01/2026 10:24:46 AM <table><tr><td width="50%" valign="top"><b>Grantor:</b> SELIO ANA</td></tr><tr><td valign="top"><b>Grantee:</b> POINT TITLING TRUST</td></tr></table></a></td>
<td></td></tr></tbody></table>`;
    const r = parseEagleWebResults(html);
    expect(r.total).toBe(1);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ node: "DOC948S6", docType: "Deed Of Trust", docNumber: "320709", recordDate: "2026-12-01", grantor: "SELIO ANA", grantee: "POINT TITLING TRUST" });
  });
  it("finds each site's record-date field names", async () => {
    const { readSearchForm } = await import("../src/mortgage/eagleweb.mjs");
    expect(readSearchForm('<input name="RecordingDateIDStart">').start).toBe("RecordingDateIDStart");
    expect(readSearchForm('<input name="recordingDateIDStart">').end).toBe("recordingDateIDEnd");
    expect(readSearchForm('<input name="FilingDateStart">').end).toBe("FilingDateEnd");
    expect(readSearchForm('<input type="hidden" name="docTypeTotal" value="130">').hidden).toEqual([["docTypeTotal", "130"]]);
  });
  it("reads Java-style dates (Tue Dec 01 07:43:48 CST 2026)", async () => {
    const { parseEagleWebResults } = await import("../src/mortgage/eagleweb.mjs");
    const html = `<span class="pagebanner">One item found.</span><tr class="odd"><td><strong>Deed of Trust<br/>2026044358</strong></td><td><a href='../eagleweb/viewDoc.jsp?node=DOC859S180'><b>Tue Dec 01 07:43:48 CST 2026</b><table><tr><td><b>Grantor:</b> BRAUER JOSHUA K</td><td><b>Grantee:</b> U S BANK</td></tr></table></a></td></tr>`;
    expect(parseEagleWebResults(html).rows[0]).toMatchObject({ recordDate: "2026-12-01", grantor: "BRAUER JOSHUA K", grantee: "U S BANK" });
  });
});
