# Source access: classify the block, pick the route, prove the capture

Use this before you call any appraiser, permit, GIS or registry source blocked, and before
you size a harvest. Check [`cookbooks/`](./cookbooks/README.md) first: a known vendor
(qPublic, Accela, Cloudpermit, …) already has a measured recipe.

## 1. Classify what you see

Probe once with `curl -sS -o /dev/null -w '%{http_code} %{time_total}\n'` and once with the
approved browser profile (section 3). Then read the symptom, not the guess:

| Symptom | Meaning | Next step |
|---|---|---|
| `Failed to connect … Couldn't connect to server` within ~100 ms, on 443 and 80, while the county's main website loads | The county firewall refuses this egress, usually because it is a hosting/datacenter ASN | Retry through an alternate egress (section 2). Do not record "down" or "firewalled" without that retry |
| Timeout after many seconds | Source slow, overloaded, or silently dropping | Retry later and once through an alternate egress before calling it down |
| 403 with `Just a moment…` / `Performing security verification` / `cf-ray` | Cloudflare managed challenge | Approved browser profile (section 3). A plain `curl` 403 here proves nothing about the data |
| Visible CAPTCHA, Turnstile widget, reCAPTCHA checkbox | Interactive challenge | Retry once in the operator's own headed browser with their real profile ([`real-browser-session`](../../real-browser-session/SKILL.md)); invisible checks often pass there. If a checkbox remains, the operator ticks it by hand and automation waits; never solve it from code. Otherwise record it as blocked and leave it out. No records request, access agreement, or purchase |
| Login wall | The records sit behind an account | If a free, self-serve account works at once and shows everyone's records (not only your own applications), the operator creates it and signs in, then harvest. If access needs someone to approve an application, API app, or key first, record `request-only` and leave it out; never apply and wait |
| Visible challenge or endless "Searching…" only under Playwright/headless, while a normal browser on the same IP works | The portal judges the browser, not the IP | [`real-browser-session`](../../real-browser-session/SKILL.md). Changing egress will not fix it |
| 403 / "Access Denied" / blank page only from a non-US egress | Geo-block | US egress. Check with `curl -s https://ipinfo.io/json` (look at `country` **and** `org`) |
| 403 from every egress and every browser, no challenge page | Deliberate block or terms restriction | Stop. Record it as blocked (`request-only` or `paid` when that is the only way in) and leave it out |

A US IP does not rule out the first row. Cloud VMs and CI runners egress from hosting
providers, and county firewalls often refuse those ranges outright. A fast connection
refusal is that, not geography.

Always check the redirect target before giving up on a host. A county permit host can
refuse you only because it redirects to a vendor host that does not (Cobb's
`cobbca.cobbcounty.org` → `aca-prod.accela.com/COBBCO` loads from a hosting IP).

## 2. Alternate egress

Use only with operator approval, and record which route each source needs in
`<county>-sources.yaml`. Setup and safety rules are in
[`operating-in-vm.md`](./operating-in-vm.md).

1. **Cloudflare WARP in proxy mode**: a local SOCKS5 port, the VM routing is untouched.
   Try it first for firewall refusals.
2. **A US machine over SSH SOCKS5** (`ssh -D`), for an operator outside the US or a
   datacenter IP that is refused. Route only browser traffic through an approved
   residential or business connection. Setup: [`real-browser-session/reference/us-egress-proxy.md`](../../real-browser-session/reference/us-egress-proxy.md);
   Prism team machines over Tailscale:
   [`prism-tailscale-us-machine.md`](../../real-browser-session/reference/prism-tailscale-us-machine.md).
3. **Mullvad CLI**: a full tunnel. Use the connect → run → disconnect script with a
   failsafe. It reached Cobb County's ArcGIS server when the VM IP was refused.
4. **Proxy rotation** (`PROXY_FILE` on the fetcher, `--proxy` on the CLI) requires written
   operator approval. Preserve the site's request budget, cooldowns and pauses across
   network changes, including in automated runs.

An alternate egress does not get past a Cloudflare challenge on its own: on qPublic, WARP
and Mullvad behaved exactly like the VM IP. Egress fixes refusals; the browser profile fixes
challenges.

## 3. Approved browser profile

This is the profile `elephant-cli prepare` itself launches
(`src/lib/common.ts#createBrowserPage` in `elephant-xyz/elephant-cli`). Use it as is for
public appraiser and permit pages that show a **non-interactive** challenge:

- real Chromium in headless-shell mode (Playwright `chromium_headless_shell`, or
  `@sparticuz/chromium` with `headless: 'shell'`);
- user agent `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36`
  (no `HeadlessChrome`);
- `navigator.webdriver` undefined (init script);
- `Accept-Language: en-US,en;q=0.9`;
- images, stylesheets, fonts, media and websockets aborted;
- args `--no-sandbox --disable-web-security --disable-features=site-per-process --hide-scrollbars`.

Let the challenge clear inside that session, then start a fresh browser context when the
source re-challenges (qPublic: every 2 parcels). Never add more than this profile: no
CAPTCHA/Turnstile solving, no solver services, no fingerprint-spoofing browsers, no
residential-proxy rotation without written approval. Stop when the challenge needs
interaction or never clears.

What does **not** pass a Cloudflare managed challenge (measured 2026-11-25 on qPublic):

- Playwright's default launch (user agent says `HeadlessChrome`);
- browsers with their own JavaScript engine: Obscura (with or without `--stealth`,
  with the profile's user agent, driven over CDP) and Lightpanda (it stops with
  `BotChallenge`);
- `elephant-cli prepare --use-browser`, both 1.x and Elephant CLI 2: the challenge's first
  response is HTTP 403 and both CLIs throw on any first-navigation status ≥ 400 before the
  challenge can clear. `--ignore-captcha` does not skip that check. A
  `--browser-flow-file` skips it, but with 1.x's bundled `@sparticuz/chromium` 138 the
  challenge still had not cleared after 60 s.

When this profile fails, but a normal browser on the same egress passes (OpenGov
Turnstile, iWorQ and Acclaim invisible reCAPTCHA, measured 2026-11-27), use
[`real-browser-session`](../../real-browser-session/SKILL.md): the operator's own headed
browser with their real everyday profile, attached over CDP. It adds no spoofing; it is the same rule set.

Until the CLI waits out a non-interactive challenge, capture such sources with a dedicated
runner that uses this profile, and keep the CLI for `transform`, `validate`, `hash` and
publication.

## 4. Prove the page is ready

Decide "captured" from content, never from the title or one selector:

1. Pick a readiness condition from the vendor recipe: the source's own identifier in the
   page **and** a section that every real record has (qPublic: title `Report: <PIN>` and
   the text `Assessed Values`).
2. Prove it on saved pages before scaling: the condition must hold on every complete
   capture and on no partial one. After a challenge clears, the title often switches
   before the body arrives; a title-only check saved 98 KB shells instead of 150–180 KB
   reports.
3. Do not rely on a CSS class found on one sample (qPublic's `.sectionTitle` is absent on
   many reports). Playwright `waitForSelector` also waits for *visible* by default; pass
   `state: 'attached'` when you only need presence.
4. Count complete captures by the readiness condition plus a size floor, not by HTTP status
   (a cleared challenge still reports 403 as the first status).
5. Once the page is ready, store only the element that holds the data, plus `<title>`, as
   the transform input. Keep the full page gzipped beside it, with its sha256 in the
   capture receipt. A missing or empty container is a retryable failure. Prove it safe with
   byte-identical transform output before adopting it. Method and checks:
   [`../../build-county-transform/reference/html-capture-and-parsing.md`](../../build-county-transform/reference/html-capture-and-parsing.md).

## 5. Measure throughput

Never invent delays. Measure, then scale:

1. 1 record, verify content.
2. 20 records back to back with 1 worker, using the vendor's session rule.
3. The same 20 with 4 workers (one browser per worker, shared queue).
4. A sustained run of a few thousand at the best worker count, watching re-challenge and
   error rates.

Record per step: complete/total, retries, re-challenges, wall time, s/record and
records/hour. Use the numbers in the feasibility gate of `county-ingest-run`. A run that
fails every record in the same way is a runner bug until a known-good probe on the same
record also fails.

## 6. Before you report a source blocked

Report blocked only after all of these, and name them in the hand-back:

- [ ] Vendor recipe in `cookbooks/` checked.
- [ ] Symptom classified with the table in section 1 (state which row).
- [ ] Redirect target checked.
- [ ] Approved browser profile tried (not Playwright's default).
- [ ] For a challenge: the operator's own browser with their real profile tried
      ([`real-browser-session`](../../real-browser-session/SKILL.md)).
- [ ] Alternate egress tried, or the operator asked for approval to try it.
- [ ] Remaining technical options named for the operator: alternate egress, proxy
      rotation. Never offer an access agreement, records request, or purchase: Oracle
      mines only free, public data that does not have to be requested.
- [ ] `blocked_reason` recorded (`paid`, `request-only`, `captcha`, `login`,
      `terms-forbid`, `unreachable`, `not-published`, or `adapter-pending` (free public source, scraper not finished)).
