import { describe, expect, it } from "vitest";
import { formState, nebraskaDeedsFetcher, parseNdoResults, readInstrumentTypes } from "../src/mortgage/nebraska-deeds.mjs";

const row = (i, inst, date, type = "MTG") =>
  `<tr><td style="white-space:nowrap;"><a href="javascript:__doPostBack(&#39;gvResults&#39;,&#39;Link$${i}&#39;)"><a href=document.aspx?TOKEN${i}=>${inst}</a><br />${date}</a></td><td>LOT ${i} SOMEWHERE<br /></td><td>DOE JANE ETAL<br />DOE JOHN ETAL<br /></td><td>FIRST BANK TR ETAL<br />FIRST BANK BF ETAL<br /></td><td style="white-space:nowrap;">${type}</td></tr>`;
const pager = (pages) =>
  pages.length
    ? `<tr><td colspan="5"><table border="0"><tr>${pages
        .map((p) => `<td><a href="javascript:__doPostBack(&#39;gvResults&#39;,&#39;Page$${p}&#39;)">${p}</a></td>`)
        .join("")}</tr></table></td></tr>`
    : "";
const results = (total, rows, pages = []) =>
  `<form action="./results.aspx?X"><input type="hidden" name="__VIEWSTATE" value="vs" /><div><table class="datagrid" id="gvResults"><tr class="datagrid-header"><th>Instrument</th></tr>${rows.join("")}${pager(pages)}</table>\n</div><div class="align-center text-heading">${total} Records Found</div></form>`;

const searchPage =
  '<input type="hidden" name="__VIEWSTATE" value="a&amp;b" /><input name="txtGrantor" type="text" value="" /><input name="chkDeed" type="checkbox" checked="checked" />' +
  '<select name="cmbMonth1"><option selected="selected" value="01">January</option><option value="02">February</option></select>' +
  '<select name="cmbType1"><option value=""></option><option value="MTG">MORTGAGE</option><option value="DOT">DEED OF TRUST</option></select>';

describe("Nebraska Deeds Online", () => {
  it("reads the form state and the type list", () => {
    const state = formState(searchPage);
    expect(state.get("__VIEWSTATE")).toBe("a&b");
    expect(state.get("chkDeed")).toBe("on");
    expect(state.get("cmbMonth1")).toBe("01");
    expect(readInstrumentTypes(searchPage)).toEqual([
      ["MTG", "MORTGAGE"],
      ["DOT", "DEED OF TRUST"],
    ]);
  });

  it("parses rows, the count and the pager", () => {
    const p = parseNdoResults(results(21, [row(0, "2026-04022", "12/01/2026")], [2]));
    expect(p.total).toBe(21);
    expect(p.pages).toEqual([2]);
    expect(p.rows[0]).toEqual({
      instrument: "2026-04022",
      recordDate: "2026-12-01",
      documentPath: "document.aspx?TOKEN0=",
      legals: ["LOT 0 SOMEWHERE"],
      grantors: ["DOE JANE ETAL", "DOE JOHN ETAL"],
      grantees: ["FIRST BANK TR ETAL", "FIRST BANK BF ETAL"],
      type: "MTG",
    });
  });

  const fakeFetch = (pages) => {
    const calls = [];
    const impl = async (url, init) => {
      calls.push({ url: String(url), body: init.body ? new URLSearchParams(init.body) : null });
      const headers = (loc) => ({ get: (n) => (n === "location" ? (loc ?? null) : null), getSetCookie: () => [] });
      const body = calls.at(-1).body;
      if (String(url).includes("search.aspx")) {
        if (body?.get("btnSubmit1")) return { status: 302, headers: headers("/results.aspx?X") };
        return { status: 200, headers: headers(), text: async () => searchPage };
      }
      const page = Number(/Page\$(\d+)/.exec(body?.get("__EVENTARGUMENT") ?? "")?.[1] ?? 1);
      return { status: 200, headers: headers(), text: async () => pages[page - 1] };
    };
    return { impl, calls };
  };
  const profile = { county: "adams-ne", state: "NE", requestIdentifierPrefix: "adams-ne-rec" };

  it("reads every page and reports the site's count", async () => {
    const rows1 = Array.from({ length: 20 }, (_, i) => row(i, `2026-${String(i).padStart(5, "0")}`, "12/01/2026"));
    const pages = [results(21, rows1, [2]), results(21, [row(0, "2026-99999", "12/01/2026")], [1])];
    const { impl, calls } = fakeFetch(pages);
    const f = nebraskaDeedsFetcher({ countyId: 14, typeCodes: ["MTG"], profile, fetchImpl: impl, requestDelayMs: 0 });
    const r = await f("20261201", "20261201");
    expect(r).toMatchObject({ complete: true, expected: 21 });
    expect(r.records).toHaveLength(21);
    expect(r.records[0]).toMatchObject({ requestIdentifier: "adams-ne-rec:2026-00000", recordDate: "2026-12-01", docType: "MTG" });
    const search = calls.find((c) => c.body?.get("btnSubmit1"));
    expect(search.body.get("cmbType1")).toBe("MTG");
    expect(search.body.get("cmbDay1")).toBe("01");
    expect(search.body.get("cmbYear2")).toBe("2026");
  });

  it("is not complete when the site lists fewer rows than it counts", async () => {
    const { impl } = fakeFetch([results(2, [row(0, "1", "12/01/2026")])]);
    const f = nebraskaDeedsFetcher({ countyId: 14, typeCodes: ["MTG"], profile, fetchImpl: impl, requestDelayMs: 0 });
    expect((await f("20261201", "20261201")).complete).toBe(false);
  });

  it("refuses types the site does not offer", async () => {
    const { impl } = fakeFetch([results(0, [])]);
    const f = nebraskaDeedsFetcher({ countyId: 14, typeCodes: ["TD"], profile, fetchImpl: impl, requestDelayMs: 0 });
    await expect(f("20261201", "20261201")).rejects.toThrow(/not offered/);
  });
});
