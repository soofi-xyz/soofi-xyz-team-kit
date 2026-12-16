import { describe, expect, it } from "vitest";
import { pressFetcher, pressFormFields, pressPager, pressRows } from "../src/mortgage/press.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = MORTGAGE_PROFILES["burlington-nj"];
const P = "ctl00$ContentPlaceHolder1$";
const form = `<input type="hidden" name="__EVENTTARGET" id="__EVENTTARGET" value="" /><input type="hidden" name="__VIEWSTATE" value="v&amp;1" />
<select name="${P}ddlMunTab2"><option value="">x</option><option value="COUNTY WIDE">COUNTY WIDE</option></select>
<select name="${P}ddlDocTypeTab2"><option value="">Select</option><option value="MTG">MORTGAGE</option></select>
<input name="${P}txtFromTab2" type="text" /><input name="${P}txtToTab2" type="text" />
<select name="${P}ddlShowRecTab2"><option selected="selected" value="20">20</option></select><input type="submit" name="${P}btnSearchTab2" value="Search" />`;
const row = (inst, direct, date = "12/1/2026") =>
  `<tr class="itemstyle"><td>MORTGAGE</td><td> ${direct} </td><td> NAVY FED CR UNION </td><td> <span>${inst}</span> </td><td> ${date} </td><td> DELRAN TWP </td><td>90</td><td>17</td><td>&nbsp;</td><td>OR-13843</td><td>1211</td><td><input type="image" name="v" /></td></tr>`;
const results = (rows, current, pages) =>
  `${form}<table>${rows.join("")}<tr class="footer"><td>${Array.from({ length: pages }, (_, i) =>
    i + 1 === current ? `<span>${i + 1}</span>` : `<a href="javascript:__doPostBack(&#39;${P}dgdDeedMort$ctl104$ctl0${i}&#39;,&#39;&#39;)">${i + 1}</a>`,
  ).join("&nbsp;")}</td></tr></table>`;
const site = (answers) => {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, init) => {
      calls.push(init);
      return { status: 200, headers: { getSetCookie: () => [] }, text: async () => (init.method === "GET" ? form : answers.shift()) };
    },
  };
};
const opts = (fetchImpl) => ({ baseUrl: profile.baseUrl, docTypes: ["MTG"], profile, fetchImpl, pageDelayMs: 0 });

describe("PRESS clerk search", () => {
  it("reads form fields, rows and the pager", () => {
    const f = Object.fromEntries(pressFormFields(form));
    expect(f).toMatchObject({ __VIEWSTATE: "v&1", [`${P}ddlShowRecTab2`]: "20", [`${P}ddlDocTypeTab2`]: "" });
    expect(f[`${P}btnSearchTab2`]).toBeUndefined();
    expect(pressRows(results([row("6052099", "HERRMANN JEFFREY")], 1, 1))[0]).toMatchObject({
      instrument: "6052099", recordDate: "2026-12-01", direct: "HERRMANN JEFFREY", town: "DELRAN TWP", block: "90", lot: "17", book: "OR-13843", page: "1211",
    });
    const pager = pressPager(results([], 1, 2));
    expect(pager.current).toBe(1);
    expect(pager.links.get(2)).toBe(`${P}dgdDeedMort$ctl104$ctl01`);
  });

  it("searches county-wide by type, follows the pager and groups party rows by instrument", async () => {
    const s = site([results([row("1", "A"), row("1", "B")], 1, 2), results([row("2", "C")], 2, 2)]);
    const out = await pressFetcher(opts(s.fetchImpl))("20261201", "20261201");
    expect(out.complete).toBe(true);
    expect(out.records.map((r) => [r.instrumentNumber, r.grantors])).toEqual([["1", ["A", "B"]], ["2", ["C"]]]);
    const search = new URLSearchParams(s.calls[1].body);
    expect(search.get(`${P}ddlMunTab2`)).toBe("COUNTY WIDE");
    expect(search.get(`${P}ddlDocTypeTab2`)).toBe("MTG");
    expect(search.get(`${P}ddlTotalRecTab2`)).toBe(null);
    expect(new URLSearchParams(s.calls[2].body).get("__EVENTTARGET")).toBe(`${P}dgdDeedMort$ctl104$ctl01`);
  });

  it("is incomplete when a row leaves the window or a page does not advance", async () => {
    let s = site([results([row("1", "A", "12/2/2026")], 1, 1)]);
    expect((await pressFetcher(opts(s.fetchImpl))("20261201", "20261201")).complete).toBe(false);
    s = site([results([row("1", "A")], 1, 2), results([row("1", "A")], 1, 2)]);
    expect((await pressFetcher(opts(s.fetchImpl))("20261201", "20261201")).complete).toBe(false);
  });
});
