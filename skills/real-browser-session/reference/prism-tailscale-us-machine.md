# Prism employees: a US team machine over Tailscale

Prism team members outside the US can use a US machine on the company tailnet as their
harvest egress, or run the harvest browser on it. Tailscale gives each device a private
`100.x.y.z` address and authenticated SSH, so nothing needs a public port.

## 0. Before you start

- Ask the machine's owner. A team machine is often someone's working computer. Agree which
  directory you may use (for example `~/oracle-harvest/`), whose browser profile the harvest
  may use (Mode B), and when you may run.
- Ask a tailnet admin to add your device and give it access to the US machine (tailnet ACL,
  and Tailscale SSH rules if SSH goes through Tailscale).
- One harvester per portal across the whole team. Check nobody else is already mining the
  same job or portal from that machine.

## 1. Join the tailnet

Install Tailscale from the official source (<https://tailscale.com/download>; on Debian or
Ubuntu, the `pkgs.tailscale.com` apt repository) and keep it current (`tailscale version`).

```bash
sudo tailscale up --accept-dns=false --accept-routes=false
```

- It prints a login URL. Open it and sign in with your Prism account.
- `--accept-dns=false` keeps your machine's DNS as it is. Without MagicDNS, reach peers by
  their `100.x` IP, not by name.
- `--accept-routes=false` keeps the tailnet from changing your routing table.

Check it:

```bash
tailscale status            # the US machine should be listed
tailscale ping <us-100.x>   # "via DERP(...)" means relayed, "via <ip>:<port>" means direct
```

A relayed (DERP) path works but adds latency. That is fine for a paced harvest.

## 2. Choose a mode

**Mode A: the US machine is only the egress (recommended).**
The browser runs on your machine with **your own real profile**, where you can see it and
tick challenges. Only its traffic leaves through the US machine.

```bash
ssh -N -D 127.0.0.1:1080 -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes \
  <owner-user>@<us-100.x>
```

Then follow [`us-egress-proxy.md`](./us-egress-proxy.md) §2–4 with `<us-host>` set to the
US machine's `100.x` IP. Run the tunnel as a service so it survives reboots.

**Mode B: the browser runs on the US machine.** Use it when someone at that machine can tick
challenges, or when your own machine is unreliable.

- The browser there must also run with a **real, lived-in profile**: the profile of the
  person who uses that machine every day, with their explicit consent and only for the
  portal tabs, or a copy of it made on that machine ([`../SKILL.md`](../SKILL.md) §1–2). An
  empty profile created for the harvest gets challenged. CDP on `127.0.0.1` only.
- Drive it from your machine by forwarding CDP over the tailnet:
  `ssh -N -L 9333:127.0.0.1:9333 <owner-user>@<us-100.x>`. Then attach to
  `http://127.0.0.1:9333` as usual.
- Never bind CDP to the tailnet address. Anyone on the tailnet with network access could
  take over the browser and its cookies.

A Playwright-launched fresh Chrome on the US machine is **not** Mode B. In Cobb County
measurements it got visible challenges where the real profile passed. Use a real profile in
either mode.

## 3. Orchestrate from an always-on machine

Home machines lose power and sleep. Keep orchestration (checkpoints, schedules, agent
sessions) on an always-on machine, such as a cloud VM on the tailnet, and let it call the
browser machine. Then:

- keep checkpoints and outputs where the harvester writes them, and copy snapshots to the
  orchestrator or durable storage on a timer;
- after an outage, check that every unit came back, that the connection works and that
  each portal still has one tab. Resume from the checkpoint with existing cooldowns and
  pauses intact, even if the network address changed.

## 4. Working on someone's machine

- Work only in the agreed directory. Use the owner's browser profile only as agreed, only
  for portal tabs, and never read its cookies, passwords, history or other tabs. Do not
  touch the owner's files, keychain or other apps.
- Keep the person's session undisturbed: no focus-stealing windows at night, no reboots, no
  system setting changes.
- Keep credentials for portals and storage in `0600` files in your directory, never in the
  owner's shell profile.
- When you finish, stop your units and tell the owner what is left on disk.

## 5. Checklist

- [ ] Owner consent and an agreed directory.
- [ ] Your device on the tailnet, with ACL access to the US machine.
- [ ] Mode chosen (A egress, B browser on the US machine), with a real profile in either.
- [ ] Tunnel or CDP forward running as a service.
- [ ] Exit IP verified as the US machine's ISP, in both `curl` and the browser.
- [ ] One harvester per portal across the team.
