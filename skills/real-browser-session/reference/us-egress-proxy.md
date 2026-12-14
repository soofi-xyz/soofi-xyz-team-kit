# US egress for operators outside the US

Many US county portals geo-block non-US visitors or score them as high risk. If you are
outside the US, route **only the harvest browser** through a US connection you are allowed to
use: a team machine, a colleague's home server with their consent, or an office line. Your
own system traffic, chat and personal browsing stay on your normal connection.

Use operator-approved connections and record them in the county's `<county>-sources.yaml`.
Manual and automated harvests can change connections. Keep the site's pacing, cooldowns
and access restrictions in effect across changes.

## 1. Requirements

- A US machine you can SSH into (any OS with an SSH server), on a residential or business
  line. A cloud VM also works, but county firewalls often refuse datacenter IPs and
  Cloudflare scores them worse.
- SSH key or Tailscale SSH access to it. The machine needs no software beyond `sshd`.

## 2. Open a SOCKS5 tunnel

```bash
ssh -N -D 127.0.0.1:1080 \
  -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes \
  <user>@<us-host>
```

`-D` makes SSH a SOCKS5 proxy on your loopback port 1080. Everything the browser sends
through it leaves from the US machine's IP.

Keep it up as a service.

Linux (systemd user unit):

```ini
# ~/.config/systemd/user/us-socks.service
[Unit]
Description=SOCKS5 tunnel to the US egress
After=network-online.target

[Service]
ExecStart=/usr/bin/ssh -N -D 127.0.0.1:1080 \
  -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes \
  -o BatchMode=yes <user>@<us-host>
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload && systemctl --user enable --now us-socks
```

On macOS use a launchd agent with the same command and `KeepAlive`.

## 3. Point the browser at it

Add these flags to the browser launch from [`../SKILL.md`](../SKILL.md) §2:

```text
--proxy-server=socks5://127.0.0.1:1080
--host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"
```

- `socks5://` makes Chrome resolve host names through the proxy, so DNS also leaves from the
  US.
- `--host-resolver-rules` stops Chrome's own DNS prefetching from leaking lookups to your
  local resolver. `EXCLUDE 127.0.0.1` keeps the CDP endpoint reachable.
- Set `TZ` to the egress's time zone (for example `America/New_York` or
  `America/Los_Angeles`) so the browser's clock matches its IP.
- WebRTC can reveal your real local address. In the proxied browser, set the WebRTC IP
  handling policy to `disable_non_proxied_udp` (Chrome policy `WebRtcIPHandling`).

The proxy flag applies to the whole browser process, so every site you open in it leaves
through the US machine. To keep your everyday browsing on your own connection, run the
harvest from the copy of your real profile (`../SKILL.md` §1, the Google Chrome 136+ copy)
with these flags, and your usual browser without them. The copy still carries your
history, cookies and logins; never start from an empty profile.

## 4. Verify before harvesting

1. The tunnel: `curl -s --socks5-hostname 127.0.0.1:1080 https://ipinfo.io/json`. Check
   `country` is `US`, and that `org` is the ISP you expect, not a hosting company.
2. Open `https://ipinfo.io/json` in the proxied browser and confirm it uses an approved
   connection. See [the browser check](./code-samples.md) in section 1.
3. The portal: load it by hand in that browser and run one search.

Record the connection used in the run notes. An IP address change alone does not
require stopping a run.

## 5. When it breaks

| Symptom | Likely cause | Fix |
|---|---|---|
| Browser shows `ERR_PROXY_CONNECTION_FAILED` | Tunnel down | `systemctl --user status us-socks`; check SSH auth (`BatchMode=yes` fails fast instead of prompting) |
| Pages load from your own country | Browser started without `--proxy-server` | Restart that profile with the flags |
| Fast refusal on a county host, while others load | The egress IP is refused (often a datacenter range) | Use a residential/business egress |
| Visible challenge on every search | Browser-judged check, not egress | Follow the real-browser rules in `../SKILL.md`; the IP alone will not fix it |
| Very slow pages | Long path or relay | Prefer a direct connection to the US host; see the Tailscale note on DERP relays |
