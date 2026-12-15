import { describe, expect, it } from "vitest";
import { BIS_ROW_CAP, bisFormToken, bisLookupFetcher, bisRecords, parseBisResults } from "../src/mortgage/bis-lookup.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = { county: "mcdowell-nc", state: "NC", requestIdentifierPrefix: "mcdowell-nc-rod" };

const tr = (id, ymd, type, partyType, party, other, key = "91517c19af") => `
<tr id="${id}" class="">
  <td><font class="invisibleText" style="visibility:hidden">${ymd}</font><br/>
    <a href="javascript: loadDetailsScreen('${id}');">${ymd.slice(4, 6)}/${ymd.slice(6, 8)}/${ymd.slice(0, 4)}&nbsp;</a></td>
  <td class="summary" id="${id}">CRP 1557  651  &nbsp; </td>
  <td class="summary" id="${id}">${type}&nbsp;</td>
  <td class="summary" id="${id}">
     RIDGE WALK LT:30 &amp; 33
     &nbsp;</td>
  <td class="summary" id="${id}">   ${partyType}&nbsp;</td>
  <td class="summary" id="${id}"> ${party}&nbsp; </td>
  <td class="summary" id="${id}">${other}&nbsp; </td>
  <td></td>
  <td><a href='view_image.php?key=${key}&type=pdf'>PDF</a></td>
</tr>`;

const page = (rows, count = rows.length) => `<table id="results"><tbody>${rows.join("")}</tbody></table>
<script>var totalRecords = ${count} $('#rec_total_index').append('- Record Count: ${count}');</script>`;

const searchPage = `<form method="post" target="content_frame" action="content.php?5246487" id="it_form" name="it_form">
<input type="hidden" name="random" value="5246487"/></form>`;

/** Answers the site's pages; `results(form)` answers each content.php search. */
const fakeFetch = (results) => {
  const calls = [];
  const impl = async (url, init = {}) => {
    const u = new URL(String(url));
    const body = init.body ? new URLSearchParams(init.body) : null;
    calls.push({ path: u.pathname + u.search, body });
    const text = u.pathname === "/index.php" ? searchPage : u.pathname === "/content.php" ? results(body) : "<html>Disclaimer</html>";
    return {
      ok: true,
      status: 200,
      headers: new Headers({ "set-cookie": "PHPSESSID=abc; path=/" }),
      text: async () => text,
    };
  };
  impl.calls = calls;
  return impl;
};

describe("BIS The Lookup", () => {
  it("reads the form token", () => {
    expect(bisFormToken(searchPage)).toBe("5246487");
  });

  it("parses rows and the site's own count", () => {
    const { count, rows } = parseBisResults(
      page([tr("2026005669", "20261110", "D/T", "GRANTOR", "WILLIAMS ERNEST IV", "AGSOUTH FARM CREDIT, ACA")]),
    );
    expect(count).toBe(1);
    expect(rows[0]).toMatchObject({
      id: "2026005669",
      date: "2026-11-10",
      book: "CRP 1557 651",
      docType: "D/T",
      legal: "RIDGE WALK LT:30 & 33",
      partyType: "GRANTOR",
      party: "WILLIAMS ERNEST IV",
      otherParty: "AGSOUTH FARM CREDIT, ACA",
      imageKey: "91517c19af",
    });
  });

  it("joins a document's party rows into one record", () => {
    const { rows } = parseBisResults(
      page([
        tr("1", "20261110", "D/T", "GRANTOR", "SMITH JANE", "FIRST BANK"),
        tr("1", "20261110", "D/T", "GRANTOR", "SMITH JOHN", "FIRST BANK"),
        tr("1", "20261110", "D/T", "GRANTEE", "FIRST BANK", "SMITH JANE"),
      ]),
    );
    const docs = bisRecords(rows, profile, "https://search.mcdowelldeeds.com", "2026-12-15T00:00:00Z");
    expect(docs.size).toBe(1);
    expect(docs.get("1")).toMatchObject({
      requestIdentifier: "mcdowell-nc-rod:1",
      book: "1557",
      page: "651",
      bookType: "CRP",
      grantors: ["SMITH JANE", "SMITH JOHN"],
      grantees: ["FIRST BANK"],
      source: { vendor: "bis-lookup", globalId: "1" },
    });
  });

  it("posts the Instrument Types search with every code and returns one record per document", async () => {
    const fetchImpl = fakeFetch(() =>
      page([
        tr("1", "20261110", "D/T", "GRANTOR", "SMITH JANE", "FIRST BANK"),
        tr("1", "20261110", "D/T", "GRANTEE", "FIRST BANK", "SMITH JANE"),
        tr("2", "20261110", "D/T & ASGMT", "GRANTOR", "DOE JO", "CREDIT UNION"),
      ]),
    );
    const fetcher = bisLookupFetcher({
      baseUrl: "https://search.mcdowelldeeds.com/",
      docTypes: ["D/T", "D/T & ASGMT"],
      profile,
      fetchImpl,
      callDelayMs: 0,
    });
    const result = await fetcher("20261110", "20261110");
    expect(result).toMatchObject({ complete: true, expected: 2 });
    expect(result.records).toHaveLength(2);
    const search = fetchImpl.calls.find((c) => c.path === "/content.php?5246487");
    expect(search.body.get("searchType")).toBe("it");
    expect(search.body.get("start_date")).toBe("11/10/2026");
    expect(search.body.get("instType[InstCodes][D/T & ASGMT]")).toBe("D/T & ASGMT");
    expect(fetchImpl.calls.find((c) => c.path === "/index.php").body.get("Accept")).toBe("Accept");
  });

  it("splits a window that reaches the row cap", async () => {
    const fetcher = bisLookupFetcher({
      baseUrl: "https://search.yanceydeeds.com",
      docTypes: ["DT"],
      profile,
      fetchImpl: fakeFetch(() => page([], BIS_ROW_CAP)),
      callDelayMs: 0,
    });
    expect(await fetcher("20261101", "20261130")).toEqual({ records: [], complete: false, expected: null });
  });

  it("fails a window whose rows do not match the site's count", async () => {
    const fetcher = bisLookupFetcher({
      baseUrl: "https://search.yanceydeeds.com",
      docTypes: ["DT"],
      profile,
      fetchImpl: fakeFetch(() => page([tr("1", "20261110", "DT", "GRANTOR", "A", "B")], 2)),
      callDelayMs: 0,
    });
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("fails a window with a row outside it", async () => {
    const fetcher = bisLookupFetcher({
      baseUrl: "https://search.yanceydeeds.com",
      docTypes: ["DT"],
      profile,
      fetchImpl: fakeFetch(() => page([tr("1", "20261109", "DT", "GRANTOR", "A", "B")])),
      callDelayMs: 0,
    });
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("stops on a type it did not ask for", async () => {
    const fetcher = bisLookupFetcher({
      baseUrl: "https://search.yanceydeeds.com",
      docTypes: ["DT"],
      profile,
      fetchImpl: fakeFetch(() => page([tr("1", "20261110", "AS", "GRANTOR", "A", "B")])),
      callDelayMs: 0,
    });
    await expect(fetcher("20261110", "20261110")).rejects.toThrow(/returned type AS/);
  });

  it("has the three proven North Carolina profiles", () => {
    const bis = Object.values(MORTGAGE_PROFILES).filter((p) => p.vendor === "bis-lookup");
    expect(bis.map((p) => p.county).sort()).toEqual(["mcdowell-nc", "transylvania-nc", "yancey-nc"]);
    for (const p of bis) expect(p.mortgageDocTypeCodes.length).toBeGreaterThan(0);
  });
});
