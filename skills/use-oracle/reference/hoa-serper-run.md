# HOA fee capture with Serper search

Run pass-1 HOA fee capture with
[`scripts/hoa-serper-run.mjs`](../scripts/hoa-serper-run.mjs): one Serper search per home,
then Firecrawl reads only the result pages whose URL contains the home's address (at most 2,
stopping at the first page that shows a fee). The script uses the rules in
[`runtime/src/enrichment/`](../runtime/src/enrichment/) (`hoa-web-address`, `hoa-web-fees`,
`hoa-web-text`, `hoa-web-run`).

## What it covers

- It is the capture step of pass 1 in [`hoa-web-ingestion.md`](./hoa-web-ingestion.md):
  search, read pages, and record per home whether its own page shows a fee.
- It does not adjudicate, run pass 2, look up HOA names, or publish. Those stages follow the
  playbook, reading this run's `homes.jsonl` and page cache.
- A fee counts only from the home's own page (tier 2: address, unit, and city or ZIP agree),
  never from a search snippet.

## What has been checked

- Checked offline on the 105-home pilot's saved searches and pages: 1.03 pages read per home
  (108 pages instead of 395), and the same 27 homes with a fee on their own page as reading
  every result.
- Not checked: a live Serper call. The request format (`POST /search` with `X-API-KEY`,
  results in `organic[].link`) and the balance call (`GET /account`) come from Serper's
  documentation. The smoke test (step 3) is the check.
- Not measured: Serper's result quality against Firecrawl's search (the pilot searched with
  Firecrawl). The confirmation run (step 4) measures it.

## 1. Before the first run

1. **Node 20 or newer** (`node --version`).
2. **Serper key.** Sign up at [serper.dev](https://serper.dev) (new accounts get free searches,
   enough for steps 3 and 4). Store the key in a file only you can read:

   ```sh
   mkdir -p ~/.config/oracle
   printf 'SERPER_API_KEY=%s\n' 'PASTE_KEY_HERE' > ~/.config/oracle/serper.env
   chmod 600 ~/.config/oracle/serper.env
   ```

3. **Firecrawl key** in `~/.config/oracle/firecrawl.env` as `FIRECRAWL_API_KEY=...`, mode 600.
4. **Shell variables**, once per shell (`ORACLE_ENRICHMENT_DIR` is optional; the script finds
   the rules next to it):

   ```sh
   export SERPER_ENV_FILE=~/.config/oracle/serper.env
   export FIRECRAWL_ENV_FILE=~/.config/oracle/firecrawl.env
   export HOA_RUN="<team kit>/skills/use-oracle/scripts/hoa-serper-run.mjs"
   ```

5. **Working folder.** Run from a folder outside Git. The story attachment
   `hoa-serper-run-with-replay.zip` holds `sample.json` (105 homes, 7 in each of 15 counties)
   and `runs/pilot-replay/` (the pilot's cached searches and pages). Never commit cohorts,
   run folders, caches, or real addresses.
6. **Cohort file**: a JSON array, or JSON Lines when the name ends in `.jsonl`. One row per
   home:

   | Field | Example |
   | --- | --- |
   | `property_cid` | `baguqeera…` (the key a finished home is skipped by) |
   | `county` | `fl-duval` (state, dash, county) |
   | `full_address` | `100 EXAMPLE DR, ORLANDO, FL 32826` |
   | `property_type` | `Condominium` |
   | `legal_description`, `subdivision` | may be null |

   Freeze the cohort before the run (row count and file digest), as the playbook requires.
   Use one file and one run folder per county for the full run: the script loads the whole
   file into memory.

Never put either key in a command line, a log, or Git.

## 2. Free check: replay the pilot (no key, no spend)

In the unzipped folder:

```sh
rm runs/pilot-replay/homes.jsonl
node "$HOA_RUN" sample.json runs/pilot-replay --offline
```

Expect `homes: 105`, `fee_found: 27`, `pagesPerHome: 1.03`. `--offline` reads only the cache
and calls no provider. On any run folder it recomputes outcomes from saved pages at no cost; a
home whose search is not cached ends as `search_error`.

## 3. Smoke test: 10 homes (10 searches, at most 20 pages)

```sh
node "$HOA_RUN" sample.json runs/smoke --limit 10 --search-budget 10 --page-budget 20
```

Check in the output:

- `balances before` shows a number for both providers. If Serper shows `null`, the balance call
  is wrong; the run still works, but watch the balance on Serper's dashboard.
- `outcomes` has no `search_error`. If every home is `search_error`, read the `error` of one
  line in `runs/smoke/homes.jsonl` (`http 401`/`403` is the key; `http 400` is the request
  format).
- `runs/smoke/cache/serper/` holds 10 files with a `results` list of URLs.

## 4. Confirmation run: 1,000 homes

Use a 1,000-home cohort spread over the counties, not the first 1,000 of one county.

```sh
node "$HOA_RUN" cohorts/confirm-1000.json runs/confirm-1000 --search-budget 1100 --page-budget 2200
```

Cost: 1,000 Serper searches and about 1,000–2,000 Firecrawl credits; under an hour.

Read `runs/confirm-1000/summary.json`:

| Field | What it tells you | Pilot value |
| --- | --- | --- |
| `pagesPerHome` | Firecrawl credits per home; drives the price | 1.03 |
| `outcomes.fee_found` ÷ `homes` | share of homes with a fee on their own page | 26% (27 of 105) |
| `outcomes.no_result_with_address` ÷ `homes` | homes where search returned no page for the address | 32% with Firecrawl's search |
| `thisRun.homesPerMinute` | real speed; multiply out for the full run | not measured |
| `credits.firecrawl`, `credits.serper` | real spend, from the balances | |
| `limiters.*.count429` | how often a provider said "too fast" | |

Go ahead only if `fee_found` is not clearly below the pilot's share and `pagesPerHome` is near
1. If `no_result_with_address` is much higher than 32%, Serper's results are worse for this
query and the saving is not real. Then inspect 20–30 `fee_found` lines of `homes.jsonl` by hand
(`quote` and `url`), as the playbook's pilot step requires.

## 5. Full run, one county at a time

```sh
node "$HOA_RUN" cohorts/fl-duval.jsonl runs/fl-duval --search-budget 450000 --page-budget 480000
```

- **Budgets** are hard stops per command: searches (Serper credits) and pages (Firecrawl
  credits). Set each a little above the county's home count. When a budget is reached, the
  remaining homes end as skipped and the next run with a higher budget picks them up.
- **Total credits** (estimate at writing): about 9.27M Serper searches and about 9.5M
  Firecrawl credits. Check both balances and buy what is missing before starting.
- **Speed.** Searches start at 10 at once and rise to 40; pages start at 20 and rise to 50,
  backing off on HTTP 429. Firecrawl's plan (50 at once, 500 requests a minute) is the limit:
  at 500 pages a minute, 9.27M homes take about 13 days. On a larger Firecrawl plan raise
  `--page-cap`; with a large Serper pack raise `--search-cap` (for example 200).
- Run counties one after another, not in parallel: they share provider limits.
- Run on a machine that stays on for days. Progress prints every 500 homes.

Other options: `--max-pages` (default 2), `--workers` (60), `--search-start`, `--page-start`.

## 6. Stopping, resuming, errors

- **Stop**: Ctrl-C. Homes already written stay in `homes.jsonl`. Then delete the `lock` file in
  the run folder (the script removes it on a normal end or an error, not when killed).
- **Resume**: rerun the identical command. Finished homes are skipped; paid searches and pages
  come from the cache. Homes that errored or were skipped by a budget are retried.
- **"another run holds … lock"**: a run is going in that folder, or one was killed. Remove the
  file only when you are sure no run is going.
- **Changed rules**: when `runtime/src/enrichment/` changes, rerun with `--offline` to recompute
  outcomes from the cache at no cost. When the script's own logic changes, bump
  `PARSER_VERSION` in the script so every home is recomputed.

## 7. What a run folder holds

| Path | Content |
| --- | --- |
| `homes.jsonl` | one line per home: query, outcome, pages read with tier, fee, and quote. The newest line of a home wins |
| `summary.json` | counts, pages per home, speed, and credits of the last command |
| `cache/serper/` | each search's results, by hash of the query |
| `cache/page/` | each page as Firecrawl returned it, by hash of the URL. Keep it: adjudication and pass 2 read it |

Outcomes: `fee_found`, `no_fee_on_page`, `no_result_with_address`, `input_no_address`,
`search_error`, `page_error`.

## 8. Pass 2: gap homes only

After adjudicating pass 1 (see the playbook), run
[`scripts/hoa-serper-pass2.mjs`](../scripts/hoa-serper-pass2.mjs) on the same cohort. It reads
pass 1's `homes.jsonl` and cache and writes to a new run folder:

```sh
export HOA_PASS2="<team kit>/skills/use-oracle/scripts/hoa-serper-pass2.mjs"
node "$HOA_PASS2" cohorts/fl-duval.jsonl runs/fl-duval runs/fl-duval-pass2 --search-budget <N> --page-budget <N>
```

It works only on homes whose pass-1 outcome was `no_fee_on_page`, `no_result_with_address`, or
`page_error`. Homes with `search_error` or skipped by a budget are counted as
`notCapturedInPass1`: rerun pass 1 for them first. Per home it tries, stopping at the first
fee on the home's own page (tier 2):

1. **Unread links** — results pass 1's search found but never read (up to `--unread-links`,
   default 3). The search is free: it comes from pass 1's cache.
2. **Period matrix** — the four period queries, only when the home's own page showed an
   amount with no period. It runs before step 3 when that is known, and after any host query
   that reveals it.
3. **Host-targeted queries** — address variants with `site:` in measured fee-yield order
   (homes.com, compass.com, zillow.com, trulia.com, …), skipping hosts that already gave the
   home's own page. Only results whose URL names the home are read. Override the order with
   `--hosts homes.com,zillow.com,…`.

Bounds keep it cheap: at most `--max-searches` (default 4) Serper searches and `--max-pages`
(default 4) Firecrawl pages per home; the playbook allows up to 8 and 8. Budgets and resuming
work as in pass 1; a home stopped by a budget ends as `incomplete` and is retried on the next
run. Pass 2 does not look up names, Sunbiz, or neighbour listings.

Size the budgets from the gap count: at most 4 searches and 4 pages per gap home, usually
far fewer because it stops at the first fee and only reads pages whose URL names the home.
Smoke-test first with `--limit 10 --search-budget 40 --page-budget 40`.

`summary.json` adds `gapHomes`, `notCapturedInPass1`, `foundBy` (fees per step), and
`searchesPerHome`. Outcomes: `fee_found` (with `foundBy`), `no_fee_on_page` (own page read, no
fee), `no_page_for_home`, `incomplete`, `search_error`.

Checked offline on the pilot: the unread links added no fee (reading all 395 pilot pages found
the same 27 fees as pass 1). Steps 2 and 3 were checked only against a local mock of the
providers; their real yield is measured on the first live run.

## 9. After capture

Continue in [`hoa-web-ingestion.md`](./hoa-web-ingestion.md): re-adjudicate pass 1 + pass 2
evidence, verify, write a new versioned output, then publish the county's HOA archive
through Atlas (stages 1–4). NetSuite scoring is optional diagnostics.
