# Code samples

Building blocks for a harvester that drives the operator's own browser, with their real
profile, over CDP. They are plain ES modules for Node 20+ and `playwright-core`
(`npm i playwright-core`; it ships no browser, so it can only attach). Copy what you need
into the harvester and adapt the selectors to the vendor.

Every sample keeps the rules of [`../SKILL.md`](../SKILL.md): attach to the real profile,
one tab per portal, never solve a challenge from code, and pace with a floor.

## 1. Attach to the real profile and pick the portal's tab

```js
// browser.mjs
import { chromium } from "playwright-core";

export const CDP_URL = process.env.CDP_URL ?? "http://127.0.0.1:9333";

/** Attach to the operator's running browser. Never launch one. */
export async function attach() {
  const browser = await chromium.connectOverCDP(CDP_URL);
  const [context] = browser.contexts(); // the operator's real profile
  if (!context) throw new Error("no browser context: is the operator's browser running with CDP?");
  return { browser, context };
}

const hostOf = (page) => {
  try { return new URL(page.url()).host; } catch { return ""; }
};

/**
 * One tab per portal: reuse the first tab already on one of the portal's hosts,
 * open a tab only when none exists, and never close tabs that belong to others.
 */
export async function pickPortalTab(context, hosts, startUrl) {
  const mine = context.pages().filter((p) => hosts.includes(hostOf(p)));
  if (mine.length > 1) console.warn(`${hosts[0]}: ${mine.length} tabs open, reusing the first`);
  if (mine.length) return mine[0];
  const page = await context.newPage();
  await page.goto(startUrl, { waitUntil: "domcontentloaded", timeout: 90_000 });
  return page;
}

/** Tab count per host, for the before/after line in the hand-back. */
export function tabCensus(context) {
  const counts = {};
  for (const p of context.pages()) counts[hostOf(p) || "(blank)"] = (counts[hostOf(p) || "(blank)"] ?? 0) + 1;
  return counts;
}

/** Exit IP as the portal tab sees it (api.ipify.org allows cross-origin reads). */
export async function exitIp(page) {
  return page.evaluate(async () => (await (await fetch("https://api.ipify.org?format=json")).json()).ip);
}
```

Usage:

```js
import { attach, pickPortalTab, tabCensus, exitIp } from "./browser.mjs";

const { context } = await attach();
console.log("tabs before", tabCensus(context));
const page = await pickPortalTab(context, ["austellga.portal.opengov.com"],
  "https://austellga.portal.opengov.com/search");
console.log("exit IP", await exitIp(page));
// … work …
// On exit: do not close the page, the context or the browser. Just let the process end.
```

## 2. Detect a challenge and wait for the operator

```js
// challenge.mjs
import { execFile } from "node:child_process";

/** Returns a short label when the page shows a visible challenge, else null. */
export async function visibleChallenge(page) {
  return page.evaluate(() => {
    const shown = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    const frame = (re) => [...document.querySelectorAll("iframe")].find((f) => re.test(f.src) && shown(f));
    const text = document.body?.innerText ?? "";
    if (/Verify you are human/i.test(text) || frame(/challenges\.cloudflare\.com/)) return "turnstile";
    if (frame(/recaptcha\/api2\/bframe/)) return "recaptcha-images";
    const anchor = frame(/recaptcha\/api2\/anchor/);
    const token = document.querySelector("#g-recaptcha-response, textarea[name='g-recaptcha-response']");
    if (anchor && !(token && token.value)) return "recaptcha-checkbox";
    if (frame(/hcaptcha\.com/)) return "hcaptcha";
    if (/Just a moment|cf-chl/i.test(document.title + document.documentElement.innerHTML.slice(0, 5000))) return "cloudflare-wait";
    return null;
  }).catch(() => null);
}

/** Desktop notification on the operator's machine. Best effort. */
export function notifyOperator(title, body) {
  const cmd = process.platform === "darwin"
    ? ["osascript", ["-e", `display notification ${JSON.stringify(body)} with title ${JSON.stringify(title)}`]]
    : ["notify-send", ["-u", "critical", title, body]];
  execFile(cmd[0], cmd[1], () => {});
}

/**
 * Stop and wait for a human. Never clicks the challenge, never reloads the page.
 * Resolves true when it clears, false on timeout (record the window as "redo", not empty).
 */
export async function waitForHuman(page, portal, { timeoutMs = 6 * 3600_000, pollMs = 5_000 } = {}) {
  const kind = await visibleChallenge(page);
  if (!kind) return true;
  if (kind === "cloudflare-wait") {
    // Non-interactive: let it finish on its own.
    await page.waitForTimeout(15_000);
    if (!(await visibleChallenge(page))) return true;
  }
  await page.bringToFront().catch(() => {});
  notifyOperator(`${portal}: action needed`, `${kind} in the ${portal} tab. Please complete it; the harvest is waiting.`);
  console.log(`[${new Date().toISOString()}] ${portal}: waiting for operator (${kind})`);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(pollMs);
    if (!(await visibleChallenge(page))) {
      console.log(`[${new Date().toISOString()}] ${portal}: challenge cleared`);
      return true;
    }
  }
  return false;
}
```

## 3. Pacer with a floor, jitter, back-off and auto-pause

```js
// pacer.mjs
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Pacer {
  /**
   * floorMs: never wait less than this between requests (measured per vendor).
   * jitterMs: random extra on top of the gap.
   * afterBlockMs: gap right after a block; it then speeds up slowly, never below the floor.
   */
  constructor({ floorMs, jitterMs = 5_000, startMs, afterBlockMs, cooldownMs = 15 * 60_000,
                speedUpEvery = 25, speedUpByMs = 1_000, maxHardBlocks = 3, state = {} }) {
    Object.assign(this, { floorMs, jitterMs, afterBlockMs: afterBlockMs ?? floorMs + 10_000,
      cooldownMs, speedUpEvery, speedUpByMs, maxHardBlocks });
    this.gapMs = Math.max(state.gapMs ?? startMs ?? floorMs + 5_000, floorMs); // a saved faster gap is raised
    this.clean = state.clean ?? 0;
    this.hardBlocks = state.hardBlocks ?? 0;
    this.paused = state.paused ?? false;
    this.lastDoneAt = 0;
  }

  /** Call before every request. Gap counts from when the previous request completed. */
  async wait() {
    if (this.paused) throw new Error("pacer paused after repeated blocks: operator must resume");
    const due = this.lastDoneAt + this.gapMs + Math.random() * this.jitterMs;
    if (Date.now() < due) await sleep(due - Date.now());
  }

  /** Call after every request with its HTTP status (or 0 for a timeout / navigation failure). */
  async done(status) {
    this.lastDoneAt = Date.now();
    const hard = status === 0 || status === 403 || status === 429 || status >= 500;
    if (!hard) {
      this.hardBlocks = 0;
      if (++this.clean % this.speedUpEvery === 0) this.gapMs = Math.max(this.floorMs, this.gapMs - this.speedUpByMs);
      return;
    }
    this.clean = 0;
    this.hardBlocks += 1;
    this.gapMs = Math.max(this.gapMs, this.afterBlockMs);
    if (this.hardBlocks >= this.maxHardBlocks) { this.paused = true; return; }
    console.log(`[${new Date().toISOString()}] status ${status}: cooling down ${this.cooldownMs / 60_000} min`);
    await sleep(this.cooldownMs);
  }

  toState() {
    return { gapMs: this.gapMs, clean: this.clean, hardBlocks: this.hardBlocks, paused: this.paused };
  }
}
```

Usage, with the floor measured for the vendor (Accela Citizen Access held at 40 s):

```js
const pacer = new Pacer({ floorMs: 40_000, startMs: 45_000, afterBlockMs: 50_000, state: saved.pacer });
await pacer.wait();
const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90_000 }).catch(() => null);
await pacer.done(resp ? resp.status() : 0);
```

A page that clears a Cloudflare check can report 403 as the first status. Decide "blocked"
from the page content (section 2 and the vendor's readiness condition), and pass the status
you conclude to `done()`.

## 4. Read the portal's own JSON

### 4a. Capture the responses the app itself fetches

The safest route for single-page apps that attach their own clearance headers (OpenGov's
Turnstile proof, for example): drive the app's UI and keep the JSON it receives.

```js
// capture.mjs
/** Run `action`, and collect JSON responses whose URL matches `pattern` until `settleMs` of quiet. */
export async function captureJson(page, pattern, action, { settleMs = 3_000, timeoutMs = 60_000 } = {}) {
  const hits = [];
  let last = Date.now();
  const onResponse = async (resp) => {
    if (!pattern.test(resp.url())) return;
    last = Date.now();
    const req = resp.request();
    let body = null;
    try { body = await resp.json(); } catch { return; }
    hits.push({ status: resp.status(), request: { method: req.method(), url: req.url(), body: req.postData() ?? null }, body });
  };
  page.on("response", onResponse);
  try {
    await action();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && (hits.length === 0 || Date.now() - last < settleMs)) await page.waitForTimeout(250);
  } finally {
    page.off("response", onResponse);
  }
  return hits; // each hit's `request` is the record's exact source_http_request
}
```

```js
const hits = await captureJson(page, /viewpointcloud\.com\/v2\/[^/]+\/records\?/, async () => {
  const box = page.getByPlaceholder(/Search for an address/i).first();
  await box.fill("");
  await box.pressSequentially("Main", { delay: 120 });
  await box.press("Enter");
});
```

### 4b. Call the API from inside the page

When the API needs only the page's cookies (Harris Acclaim's `GetSearchResults` after a
search, for example), call it with `fetch` inside the page so it carries the session:

```js
export async function pageFetchJson(page, url, init = {}) {
  return page.evaluate(async ({ url, init }) => {
    const r = await fetch(url, { credentials: "include", ...init });
    const text = await r.text();
    let body = null;
    try { body = JSON.parse(text); } catch {}
    return { status: r.status, url: r.url, body, bytes: text.length };
  }, { url, init });
}

const res = await pageFetchJson(page, "/AcclaimWeb/Search/GetSearchResults", {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
  body: new URLSearchParams({ page: "1", size: "500" }).toString(),
});
```

Never copy cookies or tokens out of the browser into another HTTP client.

## 5. A portal that needs a tick on every search

Prefill everything, let the operator tick, then submit and page without further ticks.

```js
// checkbox-search.mjs
import { waitForHuman } from "./challenge.mjs";

const tokenPresent = (page) => page.evaluate(() => {
  const t = document.querySelector("#g-recaptcha-response, textarea[name='g-recaptcha-response']");
  return Boolean(t && t.value);
});

/** One date window: fill, wait for the human tick, submit, return the first results page. */
export async function searchWindow(page, portal, { from, to }, fill, submitSelector) {
  await fill(page, { from, to });                          // vendor-specific form filling
  if (!(await tokenPresent(page))) {
    const ok = await waitForHuman(page, portal);           // brings the tab up and notifies
    if (!ok) return { outcome: "redo", from, to };         // never record a lost window as empty
  }
  await page.click(submitSelector);                        // the search button, not the CAPTCHA
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(2_000);                        // postback pages re-render after load
  const text = await page.evaluate(() => document.body.innerText);
  if (/ErrorCode=CRIT|please specify the criteria/i.test(text + page.url())) {
    return { outcome: "redo", reason: "form state lost", from, to }; // refill, wait for a new tick
  }
  if (/too many (records|results)/i.test(text)) return { outcome: "too-wide", from, to };
  return { outcome: "results", from, to };
}

/** Next window size: double after a clean search, shrink from the observed rate after "too wide". */
export function nextWindowDays(prevDays, outcome, { perDay, cap, maxDays = 730, minDays = 7 }) {
  if (outcome === "too-wide") return Math.max(minDays, Math.floor((cap * 0.8) / Math.max(perDay, 1)));
  if (outcome === "results") return Math.min(maxDays, prevDays * 2);
  return prevDays;
}
```

Clicking the portal's own search button is fine; that is what the operator would do after
ticking. The tick itself is always the operator's.

## 6. Checkpointed loop with a graceful stop

```js
// harvest.mjs
import { readFile, writeFile, rename } from "node:fs/promises";
import { attach, pickPortalTab } from "./browser.mjs";
import { waitForHuman } from "./challenge.mjs";
import { Pacer } from "./pacer.mjs";

const STATE = process.env.STATE_FILE ?? "state.json";
const load = async () => JSON.parse(await readFile(STATE, "utf8").catch(() => "{}"));
const save = async (s) => { await writeFile(`${STATE}.tmp`, JSON.stringify(s, null, 2)); await rename(`${STATE}.tmp`, STATE); };

let stopping = false;
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { stopping = true; });

const state = await load();
const { context } = await attach();
const page = await pickPortalTab(context, ["portal.example.gov"], "https://portal.example.gov/search");
const pacer = new Pacer({ floorMs: 30_000, state: state.pacer });

state.cursor ??= new Date().toISOString().slice(0, 10);
while (!stopping && !pacer.paused && state.cursor > (process.env.BACK_LIMIT ?? "2005-01-01")) {
  if (!(await waitForHuman(page, "portal"))) break;
  await pacer.wait();
  const result = await harvestOneWindow(page, state.cursor);   // vendor-specific; returns { status, nextCursor, rows }
  await pacer.done(result.status);
  if (result.status === 200) {
    await appendRows(result.rows);                              // write rows before moving the cursor
    state.cursor = result.nextCursor;
  }
  state.pacer = pacer.toState();
  await save(state);
}
state.pacer = pacer.toState();
await save(state);
console.log(stopping ? "stopped cleanly" : pacer.paused ? "paused after repeated blocks" : "done");
// Leave the tab open for the next run.
```

Run it as a service with a stop timeout longer than the longest page load:

```ini
# ~/.config/systemd/user/portal-harvest.service
[Unit]
Description=Portal harvest (attaches to the operator's browser)
After=harvest-browser.service

[Service]
WorkingDirectory=%h/oracle-harvest
ExecStart=/usr/bin/node harvest.mjs
Restart=on-failure
RestartSec=60
TimeoutStopSec=180
KillSignal=SIGTERM

[Install]
WantedBy=default.target
```
