---
name: real-browser-session
description: "Harvest public records from portals whose bot checks reject headless or fresh browsers (invisible Turnstile, invisible reCAPTCHA, Cloudflare managed challenge) or that need a human tick per search, by driving the operator's own headed browser with their real everyday profile (history, cookies, logins) over CDP, with the operator solving any visible challenge by hand. Covers one-tab-per-portal discipline, human-in-the-loop CAPTCHA waits, measured pacing, US egress through a SOCKS proxy for operators outside the US, and a US team machine over Tailscale for Prism employees. Use when a source passes in a normal browser but fails under Playwright/headless, when a permit, recorder or registry portal shows a challenge, or when an operator outside the US is geo-blocked."
---

# Real browser session

Some public portals judge the **browser**, not the request. A fresh Playwright or headless
Chrome on a good US IP gets a visible "Verify you are human" box, an "identity could not be
verified" error, or a search that sits on "Searching…" forever. The same portal, on the
same IP, passes invisibly in the operator's real browser with their real profile: months
of history, cookies, logins and local storage.

This skill runs harvests through the operator's own browser and profile. Automation attaches to it over the
Chrome DevTools Protocol (CDP), drives one tab per portal, and **waits for a human** whenever
a portal asks for one. It never clicks, solves or bypasses a challenge.

Read [`../use-oracle/reference/source-access.md`](../use-oracle/reference/source-access.md)
first. Use this skill only after its classification says the block is a challenge (rows 3–4
of its table), not a firewall refusal or a geo-block. An egress problem needs an egress
fix ([`reference/us-egress-proxy.md`](./reference/us-egress-proxy.md)), not a browser.

## Measured evidence (Cobb County GA, 2026-11-27)

Same egress for every row: one US residential line.

| Portal (vendor, check) | Fresh Playwright Chrome, headed | Headless Chrome | Operator's real browser and profile, CDP |
|---|---|---|---|
| Austell, Smyrna (OpenGov, Cloudflare Turnstile) | visible "Verify you are human" box | search stuck on "Searching…" | passed invisibly, 15k records harvested, 0 challenges |
| Kennesaw `/601` (iWorQ, invisible reCAPTCHA) | "identity could not be verified" | — | passed |
| Clark NV recorder (Harris Acclaim, invisible reCAPTCHA) | — | `curl` timed out | passed; 523 results |
| Accela Citizen Access (Cloudflare) | — | — | passed; HTTP 429 when paced below 40 s |
| Marietta (SagesGov, reCAPTCHA v2 checkbox) | checkbox | checkbox | checkbox on every search: needs a human tick |
| Wake NC recorder (Tyler Self-Service, reCAPTCHA v2 on the disclaimer) | checkbox | checkbox | checkbox: needs a human tick |

Two things follow. Changing the IP does not fix a browser-judged check. And the real
browser does not remove an explicit checkbox; it only stops invisible checks from
escalating to one.

## Hard rules

- **Never solve a challenge with automation.** Do not click a CAPTCHA, Turnstile or
  reCAPTCHA widget, a "Verify you are human" box or an image puzzle from code. Do not use
  solver services, token farms or audio-challenge transcription. A visible challenge is a
  stop-and-wait for the operator (section 5).
- **The operator's real profile, never a fresh one.** Attach to the browser the operator
  already uses (section 1). A new, empty or Playwright-launched profile is the thing these
  checks reject.
- **No fingerprint spoofing.** Use a stock browser build. Do not inject stealth scripts,
  patch `navigator` properties, spoof canvas/WebGL, or use anti-detect browsers. The point
  of a real profile is that nothing needs hiding.
- **Keep portal limits across network changes.** Manual and automated runs may change
  networks or IP addresses. Preserve the portal's request budget, cooldowns and pauses.
  Never use a network change to bypass a challenge or access denial.
- **Measured, conservative pacing.** Measure with the ladder in `source-access.md` §5, set a
  floor and never go below it (section 6). A rate-limit or block response raises the floor;
  it is never retried faster.
- **Only public data, or an account the operator holds legitimately.** Respect login terms.
  Do not create accounts, accept paid terms or buy documents without the operator's
  explicit approval. A plain "I accept these terms" disclaimer button that every public
  visitor clicks is fine to accept; report that you did.
- **Do not walk hidden ids.** Enumerate through the portal's own search or list API.
  Requesting ids the portal hides from anonymous users (403s) can drop the session's
  clearance and flag the profile.
- **Never print secrets.** Keep portal credentials in a `0600` file outside Git, read only by
  the harvester. Never paste them into prompts, logs or PRs.
- **Respect the person at the keyboard.** The browser is a human's window. Never close,
  reload or navigate a tab another process or the operator is using (section 4).

## 1. Use the operator's real profile

**Use the real browser profile of the person running the harvest**: the one they browse
with every day, with its months of history, cookies, saved logins and local storage. That
history is what the bot checks score. A new or "dedicated" empty profile starts at zero
trust and gets the same visible challenges as a fresh Playwright browser. Do not create a
new profile for harvesting, and do not let Playwright launch one.

- **Browser:** the operator's own Chromium-based browser (Google Chrome, Chromium, Helium,
  Brave), stock, headed, on a desktop the operator can see so they can tick a challenge.
  No anti-detect builds.
- **Consent and scope:** automation attached to that profile can technically reach
  everything in it: mail, banking, saved passwords. Get the operator's explicit OK, and
  touch only the portal's own tab. Never read, export or log cookies, passwords, other tabs
  or history.
- **Sign in as the operator.** If a portal needs an account, the operator signs in by hand
  in that profile, once; the session then lives in the profile like any of their logins.
- **Keep using it.** The operator keeps browsing normally in that profile; the harvest just
  shares it. Never copy the profile to another machine or another OS user.

### Opening the real profile to automation

The browser must start with a DevTools (CDP) port. How depends on the build:

- **Chromium, Helium and other Chromium builds:** quit the browser, then start it again
  from the command line with the CDP flags (section 2). It opens the operator's usual
  profile, with every tab and login.
- **Google Chrome 136 and later** ignore `--remote-debugging-port` on the default profile
  directory, as protection against cookie-stealing malware. Copy the operator's real profile
  once into a second directory on the same machine and OS user, and start Chrome from that
  copy. The copy keeps the history, cookies and logins (same keychain, so they still
  decrypt). From then on the operator does their portal browsing in that copy too, so it
  stays a real, lived-in profile:

  ```bash
  # macOS; quit Chrome first
  rsync -a "$HOME/Library/Application Support/Google/Chrome/" \
           "$HOME/Library/Application Support/Google/Chrome-harvest/"
  # Linux
  rsync -a ~/.config/google-chrome/ ~/.config/google-chrome-harvest/
  ```

  Copying also helps when the harvest needs a US proxy (section 9): the proxy flag then
  applies only to the copy, and the operator's everyday browser stays on their normal
  connection.

Check that the profile is the real one before harvesting: the operator's bookmarks and
history are there, and they are still signed in to their usual sites.

## 2. Launch with CDP on loopback

Linux (a systemd user unit, so it survives logouts with `loginctl enable-linger`; use the
real profile directory, or the copy for Google Chrome 136+):

```ini
# ~/.config/systemd/user/harvest-browser.service
[Unit]
Description=Operator's browser with CDP on loopback

[Service]
Environment=TZ=America/New_York
ExecStart=/usr/bin/chromium \
  --user-data-dir=%h/.config/chromium \
  --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port=9333
Restart=on-failure

[Install]
WantedBy=default.target
```

macOS (quit the browser first):

```bash
open -na "Google Chrome" --args \
  --user-data-dir="$HOME/Library/Application Support/Google/Chrome-harvest" \
  --remote-debugging-address=127.0.0.1 --remote-debugging-port=9333
```

- Bind CDP to `127.0.0.1` only. CDP gives full control of the browser and every cookie in
  the operator's profile; never expose the port on a LAN, the tailnet or the internet. To
  drive it from another machine, forward it over SSH (`ssh -L 9333:127.0.0.1:9333 host`).
- Add `--proxy-server=…` only when the egress needs it
  ([`reference/us-egress-proxy.md`](./reference/us-egress-proxy.md)).
- Set `TZ` to the egress's time zone so the browser's clock and its IP agree.
- Check it: `curl -s http://127.0.0.1:9333/json/version`.

## 3. Attach, don't launch

Use `playwright-core` (no bundled browser) or raw CDP:

```js
import { chromium } from "playwright-core";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const context = browser.contexts()[0];          // the real profile: its cookies and storage
const page = await pickPortalTab(context, "austellga.portal.opengov.com");
```

- Use `browser.contexts()[0]`: that is the operator's real profile. **Never** call
  `browser.newContext()` or `chromium.launch()` / `launchPersistentContext()`: they create an
  empty browser without the profile's history and cookies, and the portal sees a fresh
  visitor.
- Do not pass Playwright launch options, user agents, viewport overrides or init scripts.
  The browser already is what it is.
- On exit, let the process end or disconnect. Do not close pages, contexts or the browser.

## 4. One tab per portal

Code: [`reference/code-samples.md`](./reference/code-samples.md) §1.

Tabs pile up fast when every restart, retry or batch opens a new page. Keep exactly one tab
per portal, reused across restarts:

```js
const PORTAL_HOSTS = { austell: ["austellga.portal.opengov.com"], marietta: ["www.sagesgov.com"] };

async function pickPortalTab(context, host) {
  const mine = context.pages().filter((p) => {
    try { return new URL(p.url()).host === host; } catch { return false; }
  });
  if (mine.length) return mine[0];               // reuse, never close the others silently
  return context.newPage();                      // only when none exists
}
```

- Run one search at a time per portal. Batch parallelism means more tabs and a burst the
  portal notices.
- On shutdown, leave the tab open. The next run reuses it, warm, with its clearance.
- When a request lands on a login page (anonymous access refused), navigate the **same**
  tab back to the portal. Never open a new tab to retry.
- Other harvesters may share the browser. Touch only your portal's tab. Count tabs before
  and after a change and report the numbers.

## 5. Human-in-the-loop challenges

Code: [`reference/code-samples.md`](./reference/code-samples.md) §2 and §5.

Detect a visible challenge before every action and after every navigation:

| Marker | Meaning |
|---|---|
| `iframe[src*="challenges.cloudflare.com"]` visible, "Verify you are human" | Turnstile asking for interaction |
| `iframe[src*="recaptcha/api2/anchor"]` with an unchecked box | reCAPTCHA v2 checkbox |
| `iframe[src*="recaptcha/api2/bframe"]` visible | reCAPTCHA image puzzle |
| `Just a moment…`, `cf-chl` in the page | Cloudflare managed challenge still running; wait, don't reload |
| `hcaptcha.com` frame | hCaptcha |

When one shows:

1. Stop issuing requests for that portal.
2. Bring the tab to the front (`page.bringToFront()`) and notify the operator:
   `notify-send` on Linux, `osascript -e 'display notification …'` on macOS, or a message
   in the operator's chat.
3. Wait with a long timeout (hours, not seconds), polling the DOM every few seconds without
   reloading. **Do not reload or refill a form while it waits**: that throws away a tick
   the operator may be about to give.
4. When the challenge clears, continue. If it does not clear in the timeout, record the
   window as not done (a `redo` list), never as "0 results".

### Per-search checkbox portals (reCAPTCHA v2)

Some portals (SagesGov, Tyler Self-Service disclaimers) demand a tick on every search
submit; the token is valid for one submit. Paging through results needs no tick.

- Prefill the search form completely, then wait for the operator's tick, then submit and
  page through everything.
- Minimize ticks: search the widest window that does not hit the portal's result cap,
  double it after a clean search, and size it from the observed records per day after a
  "too many results" answer.
- Know when history starts (the vendor's go-live date) and stop there, rather than walking
  empty years.
- Treat an error page after a tick (`ErrorCode=CRIT`, "please specify the criteria") as a
  lost form state. Refill and wait for a new tick. Do not record the window as empty.
- If the checkbox gate is too costly in operator time, route an open-records request for a
  bulk export instead.

## 6. Pacing and back-off

Code: [`reference/code-samples.md`](./reference/code-samples.md) §3.

- Start from a measurement, not a guess (`source-access.md` §5). Typical floors that
  held in practice:

  | Vendor | Floor between requests | Notes |
  |---|---|---|
  | Accela Citizen Access (logged in) | 40 s + 0–5 s jitter | 14–16 s: a Cloudflare block every ~75 min; 25 s: five 429s in 2 h; 40 s: clean |
  | OpenGov `api-east.viewpointcloud.com` | 20–30 s per portal | portals may run concurrently |
  | SagesGov | human-paced | one search per tick |

- Measure the gap from when the previous request **completed**, plus random jitter.
- On 403, 429, 5xx or a timeout: pause 15 minutes, reset the gap to a slower value, then
  speed up slowly (for example 1 s per 25 clean requests), never below the floor.
- Auto-pause after 3 hard blocks in a row and tell the operator. Resume only after a
  cool-down and with a higher floor.
- Probes and debugging count against the same budget as the harvest.
- Store the pacing state in the checkpoint, and raise a saved gap to the floor on load.

## 7. Use the page's own API from inside the page

Code: [`reference/code-samples.md`](./reference/code-samples.md) §4.

Many portals are single-page apps that call a JSON API with a clearance token the browser
holds (OpenGov's Turnstile clearance, Acclaim's `GetSearchResults`). Find that call in the
network log, then make it **from the page**, so it carries the page's own cookies and
headers:

```js
const rows = await page.evaluate(async (url) => {
  const r = await fetch(url, { credentials: "include" });
  return { status: r.status, body: await r.json() };
}, apiUrl);
```

- Do not copy tokens or cookies out of the browser into `curl` or another client.
- Record the exact API request (method, URL, body) as the record's `source_http_request`.
- Check paging behaviour on a known total. Some APIs return an empty page 2 for anonymous
  users and report the filtered count; a single large `page[size]` can be the correct route.

## 8. Run it as a service

Code: [`reference/code-samples.md`](./reference/code-samples.md) §6.

- Run each harvester as a supervised service (systemd user unit, launchd agent) with a
  checkpoint that resumes exactly where it stopped.
- Give the unit a stop timeout longer than the longest page load (for example 180 s), and
  stop it gracefully. A forced kill loses in-memory pacing state and can resume too fast.
- Write snapshots (records, linked, unlinked, summary, manifest) on a timer and on exit.
- Run only one harvester per portal across all machines. Two machines on the same portal
  double the load and corrupt checkpoints.

## 9. Egress

- **Inside the US, on a residential or business line:** run the browser directly.
- **Outside the US, or on a cloud VM whose IP is refused:** route only the browser through
  an approved US connection using the [proxy guide](./reference/us-egress-proxy.md).
- **Prism employees:** use a US team machine on the company tailnet as that egress, or run
  the browser on it:
  [`reference/prism-tailscale-us-machine.md`](./reference/prism-tailscale-us-machine.md).

Datacenter IPs (cloud VMs, CI runners) are often refused outright by county firewalls and
score badly with Cloudflare. A home or office line is the better egress.

## 10. Hand-back

Report per portal:

- the challenge type seen, and whether the real browser passed it;
- records harvested, the date range and whether that is the portal's full history;
- the pacing floor in force, and blocks or rate limits in the last 24 h;
- tabs before and after (one per portal);
- operator actions needed (ticks, a login, a records request), each with a reason.

## References

- [`reference/code-samples.md`](./reference/code-samples.md): runnable building blocks
  (attach and pick the tab, challenge detection and the human wait, pacer with floor and
  back-off, JSON capture from the page, the per-search checkbox flow, checkpointed loop
  with graceful shutdown).
- [`reference/us-egress-proxy.md`](./reference/us-egress-proxy.md): US egress through an SSH
  SOCKS5 proxy for operators outside the US.
- [`reference/prism-tailscale-us-machine.md`](./reference/prism-tailscale-us-machine.md): a
  US team machine over Tailscale for Prism employees.
- [`reference/vendor-notes.md`](./reference/vendor-notes.md): dated vendor findings. Add to
  it when a run teaches something new.
