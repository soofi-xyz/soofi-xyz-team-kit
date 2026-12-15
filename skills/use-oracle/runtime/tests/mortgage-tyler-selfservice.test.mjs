import { describe, expect, it } from "vitest";
import { parseTylerResults, tylerHttpSession, tylerSelfServiceFetcher } from "../src/mortgage/tyler-selfservice.mjs";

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

  it("reads the 'number • book • date' layout with the type in a column and the header total", () => {
    const html = `<div class="selfServiceSearchResultHeaderLeft">Showing page 1 of 1 for 1 Total Results</div>
<li class="ss-search-row" data-documentid="DOC1"><h1> 2026194615 &nbsp;&#149;&nbsp; BT: OPR B: 10666 P: 439 &nbsp;&#149;&nbsp; 12/01/2026 04:44 PM</h1>
<ul class="c"><li>Document Type </li><li><b>DEED OF TRUST</b></li></ul>
<ul class="c"><li>Grantor/Party 1 (1)</li><li><b>SMITH JOHN</b></li></ul>
<ul class="c"><li>Grantee/Party 2 (1)</li><li><b>BANK NA</b></li></ul></li>`;
    const r = parseTylerResults(html);
    expect(r.total).toBe(1);
    expect(r.rows[0]).toMatchObject({ docNumber: "2026194615", docType: "DEED OF TRUST", recordDate: "2026-12-01", recordedAt: "2026-12-01T16:44", grantors: ["SMITH JOHN"], grantees: ["BANK NA"] });
  });

  it("plain-HTTP session posts the disclaimer accept and keeps the cookie; refuses a real reCAPTCHA", async () => {
    const seen = [];
    const fake = async (url, init = {}) => {
      seen.push(`${init.method ?? "GET"} ${url} ${new Headers(init.headers).get("cookie") ?? ""}`);
      if ((init.method ?? "GET") === "POST") return new Response("{}", { headers: { "set-cookie": "disclaimerAccepted=true" } });
      return new Response("<script>$('.g-recaptcha').each(()=>{})</script>", { headers: { "set-cookie": "JSESSIONID=abc" } });
    };
    const call = await tylerHttpSession({ baseUrl: "https://x.test/web", userAgent: "ua", fetchImpl: fake });
    await call("https://x.test/web/search/DOCSEARCH1");
    expect(seen[1]).toBe("POST https://x.test/web/user/disclaimer JSESSIONID=abc");
    expect(seen[2]).toContain("JSESSIONID=abc; disclaimerAccepted=true");
    const captcha = async () => new Response('<div class="g-recaptcha" data-sitekey="k"></div>');
    await expect(tylerHttpSession({ baseUrl: "https://x.test/web", userAgent: "ua", fetchImpl: captcha })).rejects.toThrow(/human check/);
    const waf = async () => new Response('<title>Human Verification</title><script src="https://a.captcha.awswaf.com/x/captcha.js"></script>');
    await expect(tylerHttpSession({ baseUrl: "https://x.test/web", userAgent: "ua", fetchImpl: waf })).rejects.toThrow(/human check/);
  });
});
