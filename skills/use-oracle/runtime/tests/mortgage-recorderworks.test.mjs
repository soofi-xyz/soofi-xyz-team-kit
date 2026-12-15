import { describe, expect, it } from "vitest";
import { parseRecorderWorksResults, recorderWorksFetcher } from "../src/mortgage/recorderworks.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = { county: "contra-costa-ca", state: "CA", requestIdentifierPrefix: "contra-costa-ca-rec" };
const types = [["7", "DEED OF TRUST"], ["25", "MORTGAGE"]];

const row = (n, docId, docNumber, date = "11/10/2026", type = "DEED OF TRUST ") => `<tr id="row${n}" class="searchResultRow">
 <td><input class="docnumCheckBoxes" value="${docId}" /></td>
 <td id="tdDocNum"><span id="EntityTitleDocNum_docNumber" style="font-size:12px" class="enableHighlight">${docNumber}</span>
 <input name="EntityTitleDocNum$docId" type="hidden" id="EntityTitleDocNum_docId" class="EntityTitleDocId" value="${docId}" /></td>
 <td id="docTypeGrtGrtee" colspan="4"><div class='docTypeGrtGrteeContainer'><div class='GrtContainer combinedResulItem' style='padding-left: 25px;'><p class='enableHighlight' >DENTINO CYNTHIA</p><p class='enableHighlight' >DENTINO GREGORY</p></div><div class='GrteeContainer combinedResulItem' style='padding-left: 25px;'><p class='enableHighlight'>PULTE MORTGAGE LLC</p></div><div class='DocTypeContainer combinedResulItem'><p class='enableHighlight'>${type}</p></div></div></td>
 <td id="recDate" style="width: 10%;" class="enableHighlight">${date}</td>
 <td id="numOfPages" style="width: 7%;text-align: center;">22</td>
</tr>`;
const answer = (total, rows) =>
  `EndMessage:<div><span id="SearchResultsTitle1_resultCount" style="font-weight: bold;">${total}</span> Result(s)</div><table>${rows.join("")}</table>`;

const fakeFetch = (pages) => {
  const calls = [];
  const impl = async (url, init = {}) => {
    const body = init.body ? new URLSearchParams(init.body) : null;
    calls.push({ url: String(url), body });
    const page = Number(body?.get("PageNum") ?? 1);
    return { ok: true, status: 200, headers: new Headers(), text: async () => (body ? pages[page - 1] : "<html></html>") };
  };
  impl.calls = calls;
  return impl;
};

describe("RecorderWorks", () => {
  it("parses the count and rows", () => {
    const { total, rows } = parseRecorderWorksResults(answer(1, [row(0, "21398584", "2026-0127846")]));
    expect(total).toBe(1);
    expect(rows).toEqual([
      {
        docId: "21398584",
        docNumber: "2026-0127846",
        grantors: ["DENTINO CYNTHIA", "DENTINO GREGORY"],
        grantees: ["PULTE MORTGAGE LLC"],
        docType: "DEED OF TRUST",
        date: "2026-11-10",
        pages: 22,
      },
    ]);
  });

  it("reads every page and checks the site's count", async () => {
    const first = Array.from({ length: 20 }, (_, i) => row(i, String(100 + i), `2026-${i}`));
    const fetchImpl = fakeFetch([answer(21, first), answer(21, [row(0, "999", "2026-99", "11/10/2026", "MORTGAGE")])]);
    const fetcher = recorderWorksFetcher({ baseUrl: "https://crsecurepayment.com/RW/", docTypes: types, profile, fetchImpl, pageDelayMs: 0 });
    const result = await fetcher("20261110", "20261110");
    expect(result).toMatchObject({ complete: true, expected: 21 });
    expect(result.records).toHaveLength(21);
    const posts = fetchImpl.calls.filter((c) => c.body);
    expect(posts[0].body.get("IsNewSearch")).toBe("true");
    expect(posts[0].body.get("DocumentTypes")).toBe("7,25");
    expect(posts[0].body.get("FromDate")).toBe("11/10/2026");
    expect(posts[1].body.get("PageNum")).toBe("2");
  });

  it("answers zero for a day with no documents", async () => {
    const fetcher = recorderWorksFetcher({
      baseUrl: "https://crsecurepayment.com/RW",
      docTypes: types,
      profile,
      fetchImpl: fakeFetch([answer(0, [])]),
      pageDelayMs: 0,
    });
    expect(await fetcher("20261108", "20261108")).toEqual({ records: [], complete: true, expected: 0 });
  });

  it("fails a window whose rows do not reach the count", async () => {
    const fetcher = recorderWorksFetcher({
      baseUrl: "https://crsecurepayment.com/RW",
      docTypes: types,
      profile,
      fetchImpl: fakeFetch([answer(2, [row(0, "1", "2026-1")])]),
      pageDelayMs: 0,
    });
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("splits a window with too many pages", async () => {
    const fetcher = recorderWorksFetcher({
      baseUrl: "https://crsecurepayment.com/RW",
      docTypes: types,
      profile,
      fetchImpl: fakeFetch([answer(5000, [])]),
      pageDelayMs: 0,
      maxPages: 10,
    });
    expect(await fetcher("20261001", "20261130")).toEqual({ records: [], complete: false, expected: null });
  });

  it("has the proven Contra Costa profile", () => {
    const rw = Object.values(MORTGAGE_PROFILES).filter((p) => p.vendor === "recorderworks");
    expect(rw.map((p) => p.county)).toEqual(["contra-costa-ca"]);
    expect(rw[0].recorderWorksTypes.map(([id]) => id)).toEqual(["7", "101", "25"]);
  });
});
