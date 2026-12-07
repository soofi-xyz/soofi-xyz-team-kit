// HOA fee capture, pass 1 (cheap design): one Serper search per home, then read with Firecrawl only the result
// pages whose URL contains the home's address (at most --max-pages, stopping at the first page that shows a fee).
// Adjudication, pass 2 (hoa-serper-pass2.mjs) and publication follow the Oracle HOA playbook.
//
//   SERPER_ENV_FILE=~/.config/oracle/serper.env FIRECRAWL_ENV_FILE=~/.config/oracle/firecrawl.env \
//   node hoa-serper-run.mjs <cohort.json|cohort.jsonl> <run dir> --search-budget 1100 --page-budget 1500 [--limit 1000]
//
// Resumable: run the identical command again. Finished homes are skipped and every search and page is cached.
// Prints no credentials.
import { createProviders, flag, isMain, loadRules, option, pagesToRead, readCohort, readPage, runCohort } from "./hoa-capture-lib.mjs";

export { pagesToRead, urlHasAddress } from "./hoa-capture-lib.mjs";
export const PARSER_VERSION = "serper-url-address-1";

async function main() {
  const rules = await loadRules();
  const { A, T, R } = rules;
  const [cohortFile, runDir] = process.argv.slice(2);
  if (!cohortFile || !runDir || cohortFile.startsWith("--")) throw new Error("usage: node hoa-serper-run.mjs <cohort file> <run dir> [options]");
  const MAX_PAGES = Number(option("max-pages", 2));
  const budgets = { searches: Number(option("search-budget", 0)), pages: Number(option("page-budget", 0)) };
  const providers = createProviders({ R, runDir, offline: flag("offline"), searchBudget: budgets.searches, pageBudget: budgets.pages });

  async function home(row) {
    const out = { property_cid: row.property_cid, county: row.county, parserVersion: PARSER_VERSION, pages: [] };
    const address = A.parseAddress(row.full_address);
    if (!address.usable) return { ...out, outcome: "input_no_address" };
    // Unchanged from the pilot so cached searches keep matching: "<street>" ... <County> County <ST> HOA association fee.
    out.query = A.exactAddressQuery(address, row.county.slice(3)).replace(
      / FL HOA association fee$/,
      ` County ${row.county.slice(0, 2).toUpperCase()} HOA association fee`,
    );
    const found = await providers.search(out.query);
    if (found.failed) return { ...out, outcome: "search_error", error: found.failed, skipped: found.skipped };
    out.results = found.results.length;
    const picked = pagesToRead(found.results, address, T.siteOf, MAX_PAGES);
    if (picked.length === 0) return { ...out, outcome: "no_result_with_address" };
    for (const result of picked) {
      const page = await readPage(rules, providers, row, result);
      out.pages.push(page);
      if (page.fee) return { ...out, outcome: "fee_found" };
    }
    if (out.pages.some((p) => p.skipped)) return { ...out, outcome: "page_error", skipped: true };
    return { ...out, outcome: out.pages.every((p) => p.error) ? "page_error" : "no_fee_on_page" };
  }

  await runCohort({
    runDir,
    rows: readCohort(cohortFile, Number(option("limit", Infinity))),
    parserVersion: PARSER_VERSION,
    providers,
    workers: Number(option("workers", 60)),
    work: home,
    budgets,
  });
}

if (isMain(import.meta.url)) await main();
