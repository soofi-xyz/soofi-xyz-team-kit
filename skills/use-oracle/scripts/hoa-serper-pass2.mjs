// HOA fee capture, pass 2 (cheap design): gap homes only. For each home pass 1 left without a fee it tries, in
// order, stopping at the first fee on the home's own page (tier 2):
//
//   1. links pass 1's search already found but never read (the search is free: it comes from pass 1's cache);
//   2. host-targeted Serper queries with address variants, in measured fee-yield order, skipping hosts that
//      already gave the home's own page;
//   3. the four-query period matrix, only when the home's own page showed an amount with no period. When that is
//      already known (from pass 1 or step 1), it runs before step 2, since the amount is there and only the
//      period is missing.
//
// Every search goes through Serper and every page through Firecrawl /scrape. Per home at most --max-searches
// searches and --max-pages pages (default 4 and 4; the playbook allows up to 8 and 8). Pass 1's cache is read first, so nothing is paid twice.
// Names, Sunbiz and adjudication are not done here; they follow the Oracle HOA playbook.
//
//   SERPER_ENV_FILE=~/.config/oracle/serper.env FIRECRAWL_ENV_FILE=~/.config/oracle/firecrawl.env \
//   node hoa-serper-pass2.mjs <cohort file> <pass-1 run dir> <pass-2 run dir> --search-budget N --page-budget N
//
// Resumable: run the identical command again. Prints no credentials.
import fs from "node:fs";
import path from "node:path";
import { createProviders, flag, isMain, loadRules, option, pagesToRead, readCohort, readPage, runCohort, withState } from "./hoa-capture-lib.mjs";

export const PARSER_VERSION = "serper-pass2-1";
// Pass-1 outcomes pass 2 works on. search_error and budget-skipped homes go back to pass 1 first.
export const GAP_OUTCOMES = new Set(["no_fee_on_page", "no_result_with_address", "page_error"]);

async function main() {
  const rules = await loadRules();
  const { A, T, R } = rules;
  const [cohortFile, pass1Dir, runDir] = process.argv.slice(2);
  if (!cohortFile || !pass1Dir || !runDir || [cohortFile, pass1Dir, runDir].some((a) => a.startsWith("--")))
    throw new Error("usage: node hoa-serper-pass2.mjs <cohort file> <pass-1 run dir> <pass-2 run dir> [options]");
  if (path.resolve(pass1Dir) === path.resolve(runDir)) throw new Error("use a new run folder for pass 2; pass 1's folder is read-only here");
  const pass1File = path.join(pass1Dir, "homes.jsonl");
  if (!fs.existsSync(pass1File)) throw new Error(`no pass-1 results at ${pass1File}`);

  const MAX_SEARCHES = Number(option("max-searches", 4));
  const MAX_PAGES = Number(option("max-pages", 4));
  const UNREAD_LINKS = Number(option("unread-links", 3));
  const PER_QUERY = Number(option("pages-per-query", 2));
  const hostList = option("hosts", null);
  const hosts = hostList
    ? hostList.split(",").map((h) => A.DEFAULT_FEE_HOSTS.find((d) => (d.host ?? "general") === h.trim()) ?? { host: h.trim(), street: "short", unit: "unit", locality: "city-zip" })
    : A.DEFAULT_FEE_HOSTS;
  const budgets = { searches: Number(option("search-budget", 0)), pages: Number(option("page-budget", 0)) };
  const providers = createProviders({ R, runDir, offline: flag("offline"), searchBudget: budgets.searches, pageBudget: budgets.pages, readCaches: [pass1Dir] });

  // The newest pass-1 record of each home decides whether it is a gap.
  const pass1 = new Map();
  for (const h of R.parseCheckpointLines(fs.readFileSync(pass1File, "utf8"))) pass1.set(h.property_cid, h);
  const cohort = readCohort(cohortFile, Number(option("limit", Infinity)));
  const notCaptured = cohort.filter((row) => {
    const h = pass1.get(row.property_cid);
    return !h || h.skipped || h.outcome === "search_error" || h.outcome === "error";
  }).length;
  const rows = cohort.filter((row) => {
    const h = pass1.get(row.property_cid);
    return h && !h.skipped && GAP_OUTCOMES.has(h.outcome);
  });
  if (notCaptured) console.log(`${notCaptured} homes have no finished pass-1 result: rerun pass 1 for them first`);

  async function home(row) {
    const first = pass1.get(row.property_cid);
    const out = { property_cid: row.property_cid, county: row.county, parserVersion: PARSER_VERSION, pass1Outcome: first.outcome, steps: [], pages: [] };
    const address = A.parseAddress(row.full_address);
    const readUrls = new Set(first.pages.map((p) => p.url));
    const ownHosts = new Set(first.pages.filter((p) => p.tier === 2).map((p) => p.host));
    let amountNoPeriod = first.pages.some((p) => p.amountNoPeriod);
    let searches = 0;
    let skipped = false;

    const done = (step) => ({ ...out, outcome: "fee_found", foundBy: step, searches, skipped: undefined });

    async function read(step, picked) {
      for (const result of picked) {
        if (out.pages.length >= MAX_PAGES) return false;
        readUrls.add(result.url);
        const page = { ...(await readPage(rules, providers, row, result)), step };
        out.pages.push(page);
        if (page.skipped) skipped = true;
        if (page.tier === 2) ownHosts.add(page.host);
        if (page.amountNoPeriod) amountNoPeriod = true;
        if (page.fee) return true;
      }
      return false;
    }

    async function searchThenRead(step, query, onlyHost) {
      if (searches >= MAX_SEARCHES || out.pages.length >= MAX_PAGES) return false;
      searches += 1;
      const found = await providers.search(query);
      out.steps.push({ step, query, host: onlyHost ?? "general", results: found.results?.length ?? null, error: found.failed });
      if (found.failed) {
        if (found.skipped) skipped = true;
        return false;
      }
      const picked = pagesToRead(found.results, address, T.siteOf, PER_QUERY, { skipUrls: readUrls, onlyHost });
      return read(step, picked);
    }

    // 1. Links pass 1 found but never read. The search is already paid for and cached.
    const earlier = first.query ? providers.cachedSearch(first.query) : null;
    if (earlier?.results) {
      const picked = pagesToRead(earlier.results, address, T.siteOf, UNREAD_LINKS, { skipUrls: readUrls });
      out.steps.push({ step: "unread_links", candidates: picked.length });
      if (await read("unread_links", picked)) return done("unread_links");
    }

    // 3. Period matrix, only when the home's own page showed an amount without a period. Runs at most once.
    let matrixRan = false;
    async function periodMatrix() {
      if (matrixRan || !amountNoPeriod) return false;
      matrixRan = true;
      for (const query of A.periodMatrixQueries(address)) {
        if (await searchThenRead("period_matrix", withState(query, row.county), null)) return true;
      }
      return false;
    }
    if (await periodMatrix()) return done("period_matrix");

    // 2. Host-targeted queries with address variants, skipping hosts that already gave the home's own page.
    for (const { host, query } of A.hostTargetedQueries(address, hosts)) {
      if (host !== "general" && ownHosts.has(host)) continue;
      if (await searchThenRead("host_targeted", withState(query, row.county), host === "general" ? null : host)) return done("host_targeted");
      // A page just showed an amount with no period: look for the period before more hosts.
      if (amountNoPeriod && !matrixRan && (await periodMatrix())) return done("period_matrix");
    }
    if (await periodMatrix()) return done("period_matrix");

    const result = { ...out, searches };
    if (skipped) return { ...result, outcome: "incomplete", skipped: true };
    if (out.steps.some((s) => s.error)) return { ...result, outcome: "search_error", error: out.steps.find((s) => s.error).error };
    return { ...result, outcome: out.pages.some((p) => p.tier === 2) ? "no_fee_on_page" : "no_page_for_home" };
  }

  await runCohort({
    runDir,
    rows,
    parserVersion: PARSER_VERSION,
    providers,
    workers: Number(option("workers", 60)),
    work: home,
    budgets,
    extraSummary: (homes) => {
      const foundBy = {};
      for (const h of homes) if (h.foundBy) foundBy[h.foundBy] = (foundBy[h.foundBy] ?? 0) + 1;
      const searches = homes.reduce((n, h) => n + (h.searches ?? 0), 0);
      return {
        cohort: cohort.length,
        gapHomes: rows.length,
        notCapturedInPass1: notCaptured,
        foundBy,
        searchesPerHome: homes.length ? Math.round((searches / homes.length) * 100) / 100 : 0,
      };
    },
  });
}

if (isMain(import.meta.url)) await main();
