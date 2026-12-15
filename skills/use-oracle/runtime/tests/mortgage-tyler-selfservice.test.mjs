import { describe, expect, it } from "vitest";
import { parseTylerResults, tylerSelfServiceFetcher } from "../src/mortgage/tyler-selfservice.mjs";

const page = `
<div>Description (1)</div><ul><li><a>DEED OF TRUST <span>2</span></a><span>, 2 results</span></li></ul>
<div>Grantor (2)</div>
<ul>
<li class="ss-search-row" data-href="/web/document/DOC1S1" id="searchRowDOC1S1" data-documentid="DOC1S1">
 <h1> 20263350792 &nbsp;&#149;&nbsp; DEED OF TRUST </h1>
 <ul><li>Recording Date </li><li class="selfServiceSearchResultCollapsed"><b>12/01/2026 04:43 PM</b></li></ul>
 <ul><li>Grantor </li><li><b>ASTORGA JUSTINE</b></li></ul>
 <ul><li>Grantee (2)</li><li><b>SWIFT MORTGAGE LLC</b></li><li class="selfServiceSearchFullResult"><b>MORTGAGE ELECTRONIC REGISTRATION SYSTEMS INC</b></li></ul>
</li>
<li class="ss-search-row" data-href="/web/document/DOC2S1" id="searchRowDOC2S1" data-documentid="DOC2S1">
 <h1> 20263350793 &nbsp;&#149;&nbsp; DEED OF TRUST </h1>
 <ul><li>Recording Date </li><li><b>12/01/2026 09:05 AM</b></li></ul>
 <ul><li>Grantor </li><li><b>SMITH EMILY</b></li></ul>
 <ul><li>Grantee </li><li><b>FIRST BANK</b></li></ul>
</li>
</ul>`;

const profile = { county: "pima-az", state: "AZ", requestIdentifierPrefix: "pima-az-rec" };
const reply = (text) => ({ status: 200, text: async () => text });

describe("Tyler Self-Service", () => {
  it("reads the site's count from the Description filter, and each row", () => {
    const r = parseTylerResults(page);
    expect(r.total).toBe(2);
    expect(r.rows[0]).toEqual({
      documentId: "DOC1S1",
      docNumber: "20263350792",
      docType: "DEED OF TRUST",
      recordDate: "2026-12-01",
      recordedAt: "2026-12-01T16:43",
      grantors: ["ASTORGA JUSTINE"],
      grantees: ["SWIFT MORTGAGE LLC", "MORTGAGE ELECTRONIC REGISTRATION SYSTEMS INC"],
      legal: "",
    });
    expect(r.rows[1].recordedAt).toBe("2026-12-01T09:05");
  });

  it("completes a window only when every counted document arrived", async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push([url, init?.body ?? ""]);
      return String(url).includes("searchPost") ? reply('{"validationMessages":{},"totalPages":1}') : reply(page);
    };
    const fetchWindow = tylerSelfServiceFetcher({
      baseUrl: "https://example.test/web",
      searchId: "DOCSEARCH55S8",
      docTypes: [["DOT", "DEED OF TRUST"]],
      profile,
      fetchImpl,
      pageDelayMs: 0,
      now: () => new Date("2026-12-15T00:00:00Z"),
    });
    const r = await fetchWindow("20261201", "20261201");
    expect(r.complete).toBe(true);
    expect(r.expected).toBe(2);
    expect(r.records[0].requestIdentifier).toBe("pima-az-rec:20263350792");
    expect(calls[0][1]).toContain("field_selfservice_documentTypes-holderInput=DOT");
    expect(calls[0][1]).toContain("field_RecordingDateID_DOT_StartDate=12%2F01%2F2026");

    const short = page.replace(/<li class="ss-search-row"[\s\S]*?<\/li>\s*<\/ul>\s*<\/li>/, "");
    const partial = tylerSelfServiceFetcher({
      baseUrl: "https://example.test/web",
      searchId: "X",
      docTypes: [["DOT", "DEED OF TRUST"]],
      profile,
      pageDelayMs: 0,
      fetchImpl: async (url) =>
        String(url).includes("searchPost") ? reply('{"validationMessages":{},"totalPages":1}') : reply(short),
    });
    expect((await partial("20261201", "20261201")).complete).toBe(false);
  });

  it("refuses to run with no document types", () => {
    expect(() => tylerSelfServiceFetcher({ baseUrl: "x", searchId: "x", docTypes: [], profile, fetchImpl: fetch })).toThrow();
  });
});
