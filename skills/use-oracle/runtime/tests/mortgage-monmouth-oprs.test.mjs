import { describe, expect, it } from "vitest";
import {
  groupMonmouthRows,
  monmouthHiddenFields,
  monmouthOprsFetcher,
  parseMonmouthResults,
} from "../src/mortgage/monmouth-oprs.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = { county: "monmouth-nj", state: "NJ", requestIdentifierPrefix: "monmouth-nj-clerk" };
const BASE = "https://oprs.co.monmouth.nj.us/oprs/clerk/ClerkHome.aspx?op=basic";

const pager = (current, last) => {
  const links = [];
  for (let n = 1; n <= last; n += 1) {
    links.push(
      n === current
        ? `<span>${n}</span>`
        : `<a href="javascript:__doPostBack(&#39;ctl00$ContentPlaceHolder1$dgdDeedMort$ctl01$ctl${String(n).padStart(2, "0")}&#39;,&#39;&#39;)">${n}</a>`,
    );
  }
  return `<tr class="DataGridPagingBg" align="right"><td colspan="11">${links.join("&nbsp;")}</td></tr>`;
};
const row = (mortgagor, mortgagee, instrument, date = "11/10/2026") =>
  `<tr><td>MORTGAGE</td><td>${mortgagor}</td><td>${mortgagee}</td><td>${instrument}</td><td>${date}</td><td>MANALAPAN</td><td>3004</td><td>105</td><td>OR-9821</td><td>1818</td><td><a>View</a></td></tr>`;
const page = (rows, current = 1, last = 1) =>
  `<form><input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="vs&amp;${current}" /><select name="ctl00$ContentPlaceHolder1$ddlDocTypeTab2"></select>
  <table id="ctl00_ContentPlaceHolder1_dgdDeedMort">${last > 1 ? pager(current, last) : ""}<tr class="HeaderText"><td>Type</td></tr>${rows.join("")}</table></form>`;
const home = `<form><input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="home" /><select name="ctl00$ContentPlaceHolder1$ddlDocTypeTab2"></select></form>`;

const fakeFetch = (pages) => {
  const calls = [];
  const impl = async (url, init = {}) => {
    const body = init.body ? new URLSearchParams(init.body) : null;
    calls.push({ url: String(url), body });
    let text = home;
    if (body) {
      const target = body.get("__EVENTTARGET");
      text = target ? pages[Number(/ctl(\d+)$/.exec(target)[1]) - 1] : pages[0];
    }
    return { ok: true, status: 200, headers: new Headers(), text: async () => text };
  };
  impl.calls = calls;
  return impl;
};

describe("Monmouth OPRS", () => {
  it("reads hidden fields and the per-party rows", () => {
    expect(monmouthHiddenFields(page([], 1))).toEqual({ __VIEWSTATE: "vs&1" });
    const parsed = parseMonmouthResults(page([row("SMITH A", "LENNAR MORTGAGE LLC", "2026091214")], 1, 3));
    expect(parsed.hasGrid).toBe(true);
    expect(parsed.nextTarget).toBe("ctl00$ContentPlaceHolder1$dgdDeedMort$ctl01$ctl02");
    expect(parsed.rows[0]).toEqual({
      docType: "MORTGAGE",
      grantor: "SMITH A",
      grantee: "LENNAR MORTGAGE LLC",
      instrument: "2026091214",
      date: "2026-11-10",
      town: "MANALAPAN",
      block: "3004",
      lot: "105",
      book: "OR-9821",
      page: "1818",
    });
  });

  it("finds no next page on the last page", () => {
    expect(parseMonmouthResults(page([], 3, 3)).nextTarget).toBeNull();
  });

  it("groups party rows into one document", () => {
    const docs = groupMonmouthRows(
      parseMonmouthResults(
        page([row("SMITH A", "LENDER", "2026000009"), row("SMITH A", "MERS", "2026000009"), row("SMITH B", "LENDER", "2026000009")]),
      ).rows,
    );
    expect(docs).toHaveLength(1);
    expect(docs[0].grantors).toEqual(["SMITH A", "SMITH B"]);
    expect(docs[0].grantees).toEqual(["LENDER", "MERS"]);
    expect(docs[0].legal).toEqual(["MANALAPAN BLOCK 3004 LOT 105"]);
  });

  it("pages through postbacks and returns one record per instrument", async () => {
    const pages = [
      page([row("A", "L", "2026000001"), row("A", "MERS", "2026000001")], 1, 2),
      page([row("B", "L", "2026000002")], 2, 2),
    ];
    const fetchImpl = fakeFetch(pages);
    const fetcher = monmouthOprsFetcher({ baseUrl: BASE, docTypes: ["MTG"], profile, fetchImpl, callDelayMs: 0 });
    const result = await fetcher("20261110", "20261110");
    expect(result.complete).toBe(true);
    expect(result.expected).toBe(2);
    expect(result.records.map((r) => r.instrumentNumber)).toEqual(["2026000001", "2026000002"]);
    expect(result.records[0]).toMatchObject({ book: "9821", page: "1818", bookType: "OR", grantees: ["L", "MERS"] });
    const search = fetchImpl.calls[1].body;
    expect(search.get("ctl00$ContentPlaceHolder1$ddlMunTab2")).toBe("COUNTY WIDE");
    expect(search.get("ctl00$ContentPlaceHolder1$ddlDocTypeTab2")).toBe("MTG");
    expect(search.get("ctl00$ContentPlaceHolder1$txtFromTab2")).toBe("11/10/2026");
    expect(fetchImpl.calls[2].body.get("__VIEWSTATE")).toBe("vs&1");
  });

  it("treats a search form without a grid as an empty day", async () => {
    const fetcher = monmouthOprsFetcher({ baseUrl: BASE, docTypes: ["MTG"], profile, fetchImpl: fakeFetch([home]), callDelayMs: 0 });
    expect(await fetcher("20261108", "20261108")).toEqual({ records: [], complete: true, expected: 0 });
  });

  it("splits a window with a row outside it", async () => {
    const fetcher = monmouthOprsFetcher({
      baseUrl: BASE,
      docTypes: ["MTG"],
      profile,
      fetchImpl: fakeFetch([page([row("A", "L", "2026000009", "11/11/2026")])]),
      callDelayMs: 0,
    });
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("refuses an answer that is neither a grid nor the form", async () => {
    const fetcher = monmouthOprsFetcher({ baseUrl: BASE, docTypes: ["MTG"], profile, fetchImpl: fakeFetch(["<html>error</html>"]), callDelayMs: 0 });
    await expect(fetcher("20261110", "20261110")).rejects.toThrow(/without a result grid/);
  });

  it("has a Monmouth profile with only new-loan mortgages", () => {
    const p = MORTGAGE_PROFILES["monmouth-nj"];
    expect(p.vendor).toBe("monmouth-oprs");
    expect(p.mortgageDocTypeCodes).toEqual(["MTG"]);
  });
});
