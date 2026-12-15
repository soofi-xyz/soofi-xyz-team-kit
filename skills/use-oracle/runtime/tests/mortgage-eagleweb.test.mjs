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
