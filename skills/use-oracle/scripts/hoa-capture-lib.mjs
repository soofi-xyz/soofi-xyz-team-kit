// Shared pieces of the cheap HOA capture scripts (hoa-serper-run.mjs, hoa-serper-pass2.mjs):
// provider calls, budgets, the search/page cache, the run lock, and the summary.
// Serper does every search; Firecrawl is used only for /scrape. Prints no credentials.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

// The rules live next to the scripts in the team kit; ORACLE_ENRICHMENT_DIR overrides it.
const DEFAULT_ENRICHMENT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "../runtime/src/enrichment");

export const SKIP_HOSTS = /(facebook|instagram|youtube|tiktok|twitter|x|pinterest|wikipedia|reddit|linkedin)\.(com|org)$/;
export const squash = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
export const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Whether a result's URL names the home: its house number followed by the first word of its street. */
export function urlHasAddress(url, address) {
  if (!address?.usable || !address.house || !address.core?.length) return false;
  let text;
  try {
    const u = new URL(url);
    text = (u.pathname + u.search).toLowerCase();
  } catch {
    return false;
  }
  const tokens = text.split(/[^a-z0-9]+/).filter(Boolean);
  const house = address.house.toLowerCase();
  const street = squash(address.core[0]);
  const at = tokens.indexOf(house);
  // The street word must follow the house number within a few tokens (a direction may sit between them).
  return at >= 0 && tokens.slice(at + 1, at + 4).some((token) => token === street || squash(token).startsWith(street));
}

/** Whether a URL names a unit other than the home's (a condo building has one URL per unit). */
export function urlNamesOtherUnit(url, address) {
  const unit = address.unit ? squash(address.unit) : null;
  if (!unit) return false;
  let decoded = url;
  try {
    decoded = decodeURIComponent(url);
  } catch {}
  const named = /(?:unit|apt|ste|#)[-_ ]?([a-z0-9]+)/i.exec(decoded);
  return Boolean(named && squash(named[1]) !== unit);
}

/**
 * The result pages to read, in search order: address in the URL, no social or wiki hosts, no other unit,
 * one page per host. `skipHosts` and `skipUrls` drop hosts and URLs already read.
 */
export function pagesToRead(results, address, siteOf, maxPages, { skipHosts = new Set(), skipUrls = new Set(), onlyHost = null } = {}) {
  const picked = [];
  const hosts = new Set();
  for (const result of results) {
    if (!result.url || skipUrls.has(result.url)) continue;
    const host = siteOf(result.url);
    if (SKIP_HOSTS.test(host) || skipHosts.has(host) || hosts.has(host)) continue;
    if (onlyHost && host !== onlyHost && !host.endsWith(`.${onlyHost}`)) continue;
    if (!urlHasAddress(result.url, address) || urlNamesOtherUnit(result.url, address)) continue;
    hosts.add(host);
    picked.push(result);
    if (picked.length >= maxPages) break;
  }
  return picked;
}

/** Put the cohort row's state in a query the shared rules wrote for Florida. */
export function withState(query, county) {
  const state = county.slice(0, 2).toUpperCase();
  return state === "FL" ? query : query.replace(/\bFL\b/g, state);
}

export function option(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
}
export const flag = (name) => process.argv.includes(`--${name}`);

function keyFrom(envVar, name) {
  if (process.env[name]) return process.env[name];
  const file = (process.env[envVar] ?? "").replace(/^~/, process.env.HOME);
  if (!file) throw new Error(`set ${envVar} to a mode-600 file holding ${name}=...`);
  const line = fs.readFileSync(file, "utf8").split("\n").find((l) => new RegExp(`^\\s*(export\\s+)?${name}=`).test(l));
  if (!line) throw new Error(`${name} not found in ${envVar}`);
  return line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, "");
}

export async function loadRules() {
  const dir = process.env.ORACLE_ENRICHMENT_DIR || DEFAULT_ENRICHMENT_DIR;
  return {
    A: await import(path.join(dir, "hoa-web-address.mjs")),
    F: await import(path.join(dir, "hoa-web-fees.mjs")),
    T: await import(path.join(dir, "hoa-web-text.mjs")),
    R: await import(path.join(dir, "hoa-web-run.mjs")),
  };
}

export function readCohort(file, limit = Infinity) {
  const text = fs.readFileSync(file, "utf8");
  const rows = file.endsWith(".jsonl") ? text.split("\n").filter(Boolean).map((l) => JSON.parse(l)) : JSON.parse(text);
  return rows.slice(0, limit);
}

/**
 * Providers for one run folder. Every search and page is cached under <runDir>/cache by hash; `readCaches`
 * are other run folders' caches read first (for example pass 1's), so nothing already paid for is paid twice.
 */
export function createProviders({ R, runDir, offline, searchBudget, pageBudget, readCaches = [] }) {
  const SERPER = process.env.SERPER_API_URL ?? "https://google.serper.dev";
  const FIRECRAWL = process.env.FIRECRAWL_API_URL ?? "https://api.firecrawl.dev/v2";
  const serperKey = offline ? "" : keyFrom("SERPER_ENV_FILE", "SERPER_API_KEY");
  const firecrawlKey = offline ? "" : keyFrom("FIRECRAWL_ENV_FILE", "FIRECRAWL_API_KEY");
  // Serper sets its rate per pack (50 a second on the smallest); Firecrawl's plan allows 50 at once.
  const searchLimiter = new R.AdaptiveLimiter({ start: Number(option("search-start", 10)), cap: Number(option("search-cap", 40)) });
  const pageLimiter = new R.AdaptiveLimiter({ start: Number(option("page-start", 20)), cap: Number(option("page-cap", 50)) });
  const counts = { searches: 0, pages: 0, searchCacheHits: 0, pageCacheHits: 0 };
  for (const d of ["cache/serper", "cache/page"]) fs.mkdirSync(path.join(runDir, d), { recursive: true });

  async function call(limiter, url, init) {
    for (let attempt = 1, transport = 0; attempt <= 5; attempt++) {
      await limiter.acquire();
      let res;
      try {
        res = await fetch(url, { ...init, signal: AbortSignal.timeout(70000) });
      } catch (e) {
        limiter.release(0);
        if (++transport >= 2) return { ok: false, error: `transport: ${e.name}` };
        await sleep(1500);
        continue;
      }
      limiter.release(res.status);
      if (R.RETRYABLE_STATUSES.has(res.status) && attempt < 5) {
        await sleep((res.status === 429 ? 3000 : 1500) * attempt + Math.random() * 500);
        continue;
      }
      const json = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, json, error: res.ok ? undefined : `http ${res.status}` };
    }
  }

  async function cached(kind, id, budgetLeft, run) {
    const name = sha(id) + ".json";
    const file = path.join(runDir, "cache", kind, name);
    for (const dir of [path.join(runDir, "cache"), ...readCaches.map((c) => path.join(c, "cache"))]) {
      const hit = path.join(dir, kind, name);
      if (fs.existsSync(hit)) {
        counts[kind === "page" ? "pageCacheHits" : "searchCacheHits"] += 1;
        return JSON.parse(fs.readFileSync(hit, "utf8"));
      }
    }
    if (offline) return { failed: "not cached", skipped: true };
    if (!budgetLeft()) return { failed: "budget reached", skipped: true };
    const res = await run();
    if (!res.failed) fs.writeFileSync(file, JSON.stringify(res));
    return res;
  }

  /** Cached search results only (no call, no spend), or null. */
  function cachedSearch(q) {
    for (const dir of [runDir, ...readCaches]) {
      const hit = path.join(dir, "cache", "serper", sha(q) + ".json");
      if (fs.existsSync(hit)) return JSON.parse(fs.readFileSync(hit, "utf8"));
    }
    return null;
  }

  const search = (q) =>
    cached("serper", q, () => counts.searches < searchBudget && ++counts.searches, async () => {
      const res = await call(searchLimiter, `${SERPER}/search`, {
        method: "POST",
        headers: { "X-API-KEY": serperKey, "Content-Type": "application/json" },
        body: JSON.stringify({ q, num: 10, gl: "us", hl: "en" }),
      });
      if (!res.ok) return { failed: res.error };
      return { results: (res.json.organic ?? []).map((r) => ({ url: r.link, title: r.title ?? "", position: r.position })) };
    });

  const scrape = (url) =>
    cached("page", url, () => counts.pages < pageBudget && ++counts.pages, async () => {
      const res = await call(pageLimiter, `${FIRECRAWL}/scrape`, {
        method: "POST",
        headers: { Authorization: `Bearer ${firecrawlKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true, timeout: 40000 }),
      });
      if (!res.ok || !res.json.success) return { failed: res.json?.error ?? res.error ?? "scrape failed" };
      return res.json; // the same shape the pilot cached, so its page cache can be reused
    });

  const balances = async () => ({
    firecrawl: offline ? null : ((await call(pageLimiter, `${FIRECRAWL}/team/credit-usage`, { headers: { Authorization: `Bearer ${firecrawlKey}` } }))?.json?.data?.remainingCredits ?? null),
    serper: offline ? null : ((await call(searchLimiter, `${SERPER}/account`, { headers: { "X-API-KEY": serperKey } }))?.json?.balance ?? null),
  });

  return { search, scrape, cachedSearch, balances, counts, searchLimiter, pageLimiter };
}

/** Read one page with Firecrawl and judge it: evidence tier and the recurring-fee claims on it. */
export async function readPage({ A, F, T }, providers, row, result) {
  const res = await providers.scrape(result.url);
  const page = { position: result.position, url: result.url, host: T.siteOf(result.url) };
  if (res.failed) return { ...page, error: res.failed, skipped: res.skipped };
  const markdown = res.data?.markdown ?? "";
  const title = res.data?.metadata?.title ?? result.title ?? "";
  const { tier, reason } = A.pageEvidenceTier(row, { url: result.url, title, markdown });
  const all = F.extractPageClaims(result.url, markdown, title).claims;
  const claims = all.filter((c) => c.frequency && c.frequency !== "One-Time" && c.amount > 0);
  // A fee counts only from the home's own page (tier 2: address, unit and city or ZIP agree).
  const fee = tier === 2 && claims[0] ? { amount: claims[0].amount, frequency: claims[0].frequency, kind: claims[0].kind, quote: claims[0].quote } : null;
  // An amount with no period on the home's own page: the period matrix may find the period.
  const amountNoPeriod = tier === 2 && !fee && all.some((c) => c.amount > 0 && !c.frequency);
  return { ...page, chars: markdown.length, blocked: T.pageBlocked(markdown, title), tier, reason, fee, claims: claims.length, amountNoPeriod };
}

/** Run `work` over the cohort with a run lock, a resumable checkpoint, balances, and summary.json. */
export async function runCohort({ runDir, rows, parserVersion, providers, workers, work, budgets, extraSummary = () => ({}) }) {
  const { R } = await loadRules();
  const lock = path.join(runDir, "lock");
  try {
    fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
  } catch {
    throw new Error(`another run holds ${lock} (remove it only if no run is going)`);
  }
  try {
    const before = await providers.balances();
    if (before.firecrawl === null && !flag("offline")) throw new Error("could not read the Firecrawl credit balance: check the key");
    const checkpoint = path.join(runDir, "homes.jsonl");
    const records = fs.existsSync(checkpoint) ? R.parseCheckpointLines(fs.readFileSync(checkpoint, "utf8")) : [];
    const finished = new Set(records.filter((h) => h.parserVersion === parserVersion && !h.skipped && !h.error).map((h) => h.property_cid));
    const queue = rows.filter((row) => !finished.has(row.property_cid));
    console.log(`${rows.length} homes in scope, ${queue.length} to do; budgets: ${budgets.searches} searches, ${budgets.pages} pages`);
    console.log(`balances before: Firecrawl ${before.firecrawl}, Serper ${before.serper}`);

    const { counts } = providers;
    const started = Date.now();
    let done = 0;
    await Promise.all(
      Array.from({ length: workers }, async () => {
        for (let row; (row = queue.shift()); ) {
          const result = await work(row).catch((e) => ({ property_cid: row.property_cid, county: row.county, parserVersion, pages: [], outcome: "error", error: String(e.message ?? e) }));
          fs.appendFileSync(checkpoint, JSON.stringify(result) + "\n");
          if (++done % 500 === 0) console.log(`${done} homes, ${counts.searches} searches, ${counts.pages} pages, ${Math.round((Date.now() - started) / 1000)} s`);
        }
      }),
    );

    // The summary counts each home once: its newest record.
    const latest = new Map();
    for (const h of R.parseCheckpointLines(fs.readFileSync(checkpoint, "utf8"))) latest.set(h.property_cid, h);
    const homes = rows.map((row) => latest.get(row.property_cid)).filter(Boolean);
    const outcomes = {};
    for (const h of homes) outcomes[h.outcome] = (outcomes[h.outcome] ?? 0) + 1;
    const pagesRead = homes.reduce((n, h) => n + h.pages.filter((p) => !p.error).length, 0);
    const seconds = (Date.now() - started) / 1000;
    const after = await providers.balances();
    const summary = {
      at: new Date().toISOString(),
      parserVersion,
      homes: homes.length,
      outcomes,
      pagesRead,
      pagesPerHome: homes.length ? Math.round((pagesRead / homes.length) * 100) / 100 : 0,
      ...extraSummary(homes),
      thisRun: { homes: done, seconds: Math.round(seconds), homesPerMinute: seconds ? Math.round((done / seconds) * 600) / 10 : 0, ...counts },
      credits: {
        firecrawl: before.firecrawl === null || after.firecrawl === null ? null : before.firecrawl - after.firecrawl,
        serper: before.serper === null || after.serper === null ? null : before.serper - after.serper,
      },
      limiters: {
        search: { limit: providers.searchLimiter.limit, count429: providers.searchLimiter.count429 },
        page: { limit: providers.pageLimiter.limit, count429: providers.pageLimiter.count429 },
      },
    };
    fs.writeFileSync(path.join(runDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
    console.log(JSON.stringify(summary, null, 2));
    return summary;
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

export const isMain = (metaUrl) => Boolean(process.argv[1]) && fileURLToPath(metaUrl) === path.resolve(process.argv[1]);
