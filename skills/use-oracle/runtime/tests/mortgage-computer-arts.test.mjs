import { describe, expect, it } from "vitest";
import {
  COMPUTER_ARTS_ROW_CAP,
  computerArtsFetcher,
  parseComputerArtsDetails,
  parseComputerArtsList,
} from "../src/mortgage/computer-arts.mjs";
import { MORTGAGE_PROFILES } from "../src/counties/mortgage-profiles.mjs";

const profile = { county: "payette-id", state: "ID", requestIdentifierPrefix: "payette-id-rec" };
const base = "https://documentsearch.payettecounty.org:444/Recording_New";

const tr = (inst, date, type, desc = "") => `<tr>
  <td><a href="/Recording_New/Home/InstDetails/${inst}">${inst}</a></td>
  <td>
${date}                            </td>
  <td> 13 </td>
  <td> Pioneer Title Company </td>
  <td> </td>
  <td> ${type}     </td>
  <td> ${desc} </td>
</tr>`;
const list = (rows) => `<table><thead><tr><th>Instrument#</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
const details = `<div class="col-sm-2"><b>Description:</b></div>
<div class="col-sm-10"><textarea class="form-control" id="INDES1" name="INDES1" readonly="readonly">
DEBORD 2ND ADDN BLK 4 LOT 4            </textarea></div>
<table><tr><th>Name</th><th>Type</th></tr>
<tr><td>WILSON, J SHERWIN - TRUSTEE</td><td>R - Grantor</td></tr>
<tr><td>MORTGAGE ELECTRONIC REGISTRATION SYSTEMS INC</td><td>E - Grantee</td></tr></table>`;

const fakeFetch = (listHtml) => {
  const calls = [];
  const impl = async (url) => {
    const u = new URL(String(url));
    calls.push(u);
    const text = u.pathname.includes("/Home/InstDetails/") ? details : listHtml;
    return { ok: true, status: 200, text: async () => text };
  };
  impl.calls = calls;
  return impl;
};

describe("Computer Arts Recorded Documents", () => {
  it("parses the list", () => {
    expect(parseComputerArtsList(list([tr("469270", "11/10/2026", "DEED OF TRUST - MTGS")]))).toEqual([
      {
        instrument: "469270",
        date: "2026-11-10",
        pages: 13,
        receivedFrom: "Pioneer Title Company",
        docType: "DEED OF TRUST - MTGS",
        description: "",
      },
    ]);
  });

  it("parses parties and legal description from the details page", () => {
    expect(parseComputerArtsDetails(details)).toEqual({
      grantors: ["WILSON, J SHERWIN - TRUSTEE"],
      grantees: ["MORTGAGE ELECTRONIC REGISTRATION SYSTEMS INC"],
      legal: "DEBORD 2ND ADDN BLK 4 LOT 4",
    });
  });

  it("searches the group by date and keeps only new-loan types", async () => {
    const fetchImpl = fakeFetch(
      list([
        tr("1", "11/10/2026", "DEED OF TRUST - MTGS"),
        tr("2", "11/10/2026", "DEED OF RECONVEYANCE - MTGS"),
        tr("3", "11/10/2026", "MORTGAGE - MTGS"),
      ]),
    );
    const fetcher = computerArtsFetcher({
      baseUrl: base,
      group: "MORTGAGES",
      keepDocTypes: ["DEED OF TRUST - MTGS", "MORTGAGE - MTGS"],
      profile,
      fetchImpl,
      callDelayMs: 0,
    });
    const result = await fetcher("20261110", "20261110");
    expect(result).toMatchObject({ complete: true, expected: 2 });
    expect(result.records.map((r) => r.instrumentNumber)).toEqual(["1", "3"]);
    expect(result.records[0]).toMatchObject({
      grantors: ["WILSON, J SHERWIN - TRUSTEE"],
      legalDescriptions: ["DEBORD 2ND ADDN BLK 4 LOT 4"],
      source: { vendor: "computer-arts", detailUrl: `${base}/Home/InstDetails/1` },
    });
    const search = fetchImpl.calls[0];
    expect(search.searchParams.get("GCODE")).toBe("MORTGAGES      ");
    expect(search.searchParams.get("FromDate")).toBe("2026-11-10");
    expect(fetchImpl.calls).toHaveLength(3);
  });

  it("splits a window that reaches the silent row cap", async () => {
    const rows = Array.from({ length: COMPUTER_ARTS_ROW_CAP }, (_, i) => tr(String(i + 1), "11/10/2026", "MORTGAGE"));
    const fetcher = computerArtsFetcher({
      baseUrl: base,
      group: "MORTGAGES",
      keepDocTypes: ["MORTGAGE"],
      profile,
      fetchImpl: fakeFetch(list(rows)),
      callDelayMs: 0,
    });
    expect(await fetcher("20261101", "20261130")).toEqual({ records: [], complete: false, expected: null });
  });

  it("fails a window with a row outside it", async () => {
    const fetcher = computerArtsFetcher({
      baseUrl: base,
      group: "MORTGAGES",
      keepDocTypes: ["MORTGAGE"],
      profile,
      fetchImpl: fakeFetch(list([tr("1", "11/09/2026", "MORTGAGE")])),
      callDelayMs: 0,
    });
    expect((await fetcher("20261110", "20261110")).complete).toBe(false);
  });

  it("has the two proven Idaho profiles", () => {
    const ca = Object.values(MORTGAGE_PROFILES).filter((p) => p.vendor === "computer-arts");
    expect(ca.map((p) => p.county).sort()).toEqual(["payette-id", "washington-id"]);
  });
});
