import { describe, expect, it } from "vitest";
import { aspHidden, skagitFetcher, skagitRows, skagitTotals } from "../src/mortgage/skagit.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = MORTGAGE_PROFILES["skagit-wa"];
const form = `<input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="abc&amp;d" /><input type="hidden" name="__PREVIOUSPAGE" id="__PREVIOUSPAGE" value="p" />`;
const row = (n, date = "12/1/2026") => `<tr><td class="smallColumn"><a href="/Search/Property/?rt=details&amp;id=P76088">a</a></td><td class="smallColumn"></td>
<td class="smallColumn"><a href="x.pdf">d</a></td><td class="centercell">20261201005${n}<br />${date}<br />DEED OF TRUST</td>
<td class="centercell">OWENS DONALD J, OWENS LINDA R</td><td class="centercell">TRUSTED MORTGAGE CAPITAL INC, CHICAGO TITLE COMPANY</td>
<td class="centercell">LIBERTY TITLE &amp; ESCROW CO</td><td class="centercell">-</td><td>(0.2000 AC) PTN BLOCK 71</td><td>P76088<br/>350001</td></tr>`;
const page = (total, p, of, rows) =>
  `${form}<span>The search returned ${total} records. Currently displaying page ${p} of ${of}; Records 1 through 2.</span><table>${rows.join("")}</table>`;
const none = `${form}<span id="content_lblError" class="blue">"((Document = 'Mortgage'))" returned no results.</span>`;

const site = (answers) => {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, init) => {
      calls.push([url, init]);
      const body = init.method === "GET" ? form : answers.shift();
      return { status: 200, headers: { getSetCookie: () => [] }, text: async () => body };
    },
  };
};
const opts = (fetchImpl, docTypes = ["Deed Of Trust", "Mortgage"]) => ({ baseUrl: profile.baseUrl, docTypes, profile, fetchImpl, pageDelayMs: 0 });

describe("Skagit recording search", () => {
  it("parses hidden fields, totals and rows", () => {
    expect(aspHidden(form)).toEqual([["__VIEWSTATE", "abc&d"], ["__PREVIOUSPAGE", "p"]]);
    expect(skagitTotals(page(13, 1, 1, []))).toEqual({ total: 13, page: 1, pages: 1 });
    expect(skagitTotals(none)).toEqual({ total: 0, page: 1, pages: 1 });
    expect(skagitRows(page(1, 1, 1, [row(4)]))[0]).toEqual({
      fileNumber: "202612010054",
      recordDate: "2026-12-01",
      docType: "DEED OF TRUST",
      grantors: ["OWENS DONALD J", "OWENS LINDA R"],
      grantees: ["TRUSTED MORTGAGE CAPITAL INC", "CHICAGO TITLE COMPANY"],
      filer: "LIBERTY TITLE & ESCROW CO",
      legal: "(0.2000 AC) PTN BLOCK 71",
      parcels: ["P76088"],
    });
  });

  it("searches each type with the search page as referer, follows Next pages and treats no results as 0", async () => {
    const s = site([page(2, 1, 2, [row(1)]), page(2, 2, 2, [row(2)]), none]);
    const out = await skagitFetcher(opts(s.fetchImpl))("20261201", "20261201");
    expect(out).toMatchObject({ complete: true, expected: 2 });
    const posts = s.calls.filter(([, i]) => i.method === "POST");
    expect(posts[0][1].headers.referer).toBe(profile.baseUrl);
    expect(new URLSearchParams(posts[1][1].body).get("ctl00$content$btnNext")).toBe("Next >>");
    expect(new URLSearchParams(posts[2][1].body).get("ctl00$content$ddlDocumentType")).toBe("Mortgage");
  });

  it("is incomplete when rows fall short of the total or leave the window", async () => {
    let s = site([page(3, 1, 1, [row(1), row(2)])]);
    expect((await skagitFetcher(opts(s.fetchImpl, ["Deed Of Trust"]))("20261201", "20261201")).complete).toBe(false);
    s = site([page(1, 1, 1, [row(1, "12/2/2026")])]);
    expect((await skagitFetcher(opts(s.fetchImpl, ["Deed Of Trust"]))("20261201", "20261201")).complete).toBe(false);
  });
});
