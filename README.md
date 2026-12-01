# Soofi product team kit

Product builders and configurers for Cursor, GitHub Copilot CLI, OpenAI Codex and Claude Code.

**New to our agents, or moving from Cursor to Claude Code?** Follow the
[Move to Claude Code guide](./docs/move-to-claude-code.md): plan and organization, install,
sign-in, the team kit, one check command, test prompts, and moving the agents you run
today. In Cursor, `/move-to-claude-code` walks you through it step by step.

## Quick start

Choose a builder to implement or fix a product, or a configurer to use an existing service.

```text
/conkeldurr Fix Persist's duplicate-ingest handling and walk me through a replay test.
/celebi Configure a Connect → Transform → Persist outcome on the existing System.
/unown Build Documentation's publishing API and React/TypeScript/tRPC portal in guided feature increments.
/togetic Publish and test a product's OpenAPI, overview and guides on the existing Documentation service.
/silvally test sms end to end; approve all DEV writes; allow DEV Persist writes
```

`/silvally test sms end to end` (or `test quiq to interprose for sms`) is a chained validation: real PROD Quiq
events → DEV `quiq-to-lexicon` → DEV Persist load and scoped export → DEV `lexicon-to-interprose@2.0.0` `sms_log`
→ comparison with the source events, canary first. Chains are data in
[`chains.json`](./skills/validate-transform-configuration/reference/chains.json).

In Copilot, select `soofi-xyz-team-kit:<agent>`. In Codex, request the named custom agent.
In Claude Code, use the `soofi-xyz-team-kit:<agent>` subagent.

Setting up an AWS account for Prism? Start with the
[Account onboarding guide](./docs/account-onboarding.md) and Blissey; use
Kangaskhan only when Account behavior is missing or broken.

## Product agents

<!-- product-catalog:start -->

| Product | What it does | Build and maintain | Configure and test |
| --- | --- | --- | --- |
| **Documentation** | Documentation publishes product documentation and serves a configurable developer portal with API references, guides and interactive examples. | [`unown`](./agents/unown.md) | [`togetic`](./agents/togetic.md) |
| **Account** | Account manages Prism identities and keys, guides Prism-managed or client-owned AWS setup, creates or adopts the backing account, verifies Prism service access and emits bootstrap manifests. | [`kangaskhan`](./agents/kangaskhan.md) | [`blissey`](./agents/blissey.md) |
| **Access** | Access signs people in with any verified Google account, manages users, roles, service identities and permission rules, and grants each person the resources and graph records they may use. | [`aegislash`](./agents/aegislash.md) | [`doublade`](./agents/doublade.md) |
| **Console** | Console gives each environment one shared design system and hosts the business apps and dashboards built only from it, with sign-in, data access and delivery handled for the author. | [`chandelure`](./agents/chandelure.md) | [`vivillon`](./agents/vivillon.md) |
| **Environment** | Environment prepares tenant environments, shared routing and initial product installations. | [`torterra`](./agents/torterra.md) | [`shaymin`](./agents/shaymin.md) |
| **Marketplace** | Marketplace catalogs products and reviews, publishes and rolls back bundles. | [`regigigas`](./agents/regigigas.md) | [`registeel`](./agents/registeel.md) |
| **Build** | Build turns validated source into portable deployment artifacts with provenance. | [`tinkaton`](./agents/tinkaton.md) | [`metang`](./agents/metang.md) |
| **Deploy** | Deploy installs products and configuration bundles through a shared installer and keeps subscribed components updated. | [`corviknight`](./agents/corviknight.md) | [`skarmory`](./agents/skarmory.md) |
| **Model** | Model governs vocabulary, definitions and compatible artifact releases. | [`dialga`](./agents/dialga.md) | [`jirachi`](./agents/jirachi.md) |
| **Transform** | Transform converts registered source languages into target languages and extracts schema-validated JSON from strings using configured models through Bedrock, Vercel AI Gateway or compatible endpoints. | [`kecleon`](./agents/kecleon.md) | [`silvally`](./agents/silvally.md) |
| **Persist** | Persist ingests and queries graph facts, maintains a current-only lexicon catalog, real-time metrics from an API-managed metrics catalog, derived indexes and triggers, and owns lexicon-governed vector search composed through GraphQL. | [`conkeldurr`](./agents/conkeldurr.md) | [`uxie`](./agents/uxie.md) |
| **Rule** | Rule selects entities and evaluates governed predicates. | [`gallade`](./agents/gallade.md) | [`meditite`](./agents/meditite.md) |
| **Connect** | Connect exchanges files and requests with external partners. | [`lapras`](./agents/lapras.md) | [`wingull`](./agents/wingull.md) |
| **System** | System orchestrates business outcomes through reusable configured flows. | [`zygarde`](./agents/zygarde.md) | [`celebi`](./agents/celebi.md) |
| **Schedule** | Schedule turns configured cohort and contact-history queries into a daily contact plan with counts, precedence, rotation, cooldowns and optional hour and capacity planning. | [`klinklang`](./agents/klinklang.md) | [`klink`](./agents/klink.md) |
| **Report** | Report runs configured Persist and Athena queries on a schedule into an append-only ledger and writes Athena SQL datasets as JSON outputs. | [`bronzong`](./agents/bronzong.md) | [`bronzor`](./agents/bronzor.md) |
| **Inference** | Inference reads a configured source and destination through Persist and Connect, asks a Bedrock model what should change in the destination, and writes typed assertions to Persist for a groomer to apply. | [`beheeyem`](./agents/beheeyem.md) | [`elgyem`](./agents/elgyem.md) |
| **Extraction** | Extraction reads configured documents through Connect, sends the chosen pages to an OCR engine (Amazon Textract first) and stores one text result per document for later steps to interpret. | [`malamar`](./agents/malamar.md) | [`inkay`](./agents/inkay.md) |
| **Enact** | Enact runs Prism's agents behind one MCP interface so they work the same from a coding agent, Asana or any other surface, with resumable sessions, repository work, and every conversation, tool call and token count recorded. | [`zoroark`](./agents/zoroark.md) | [`zorua`](./agents/zorua.md) |

<!-- product-catalog:end -->

## Configuration bundles

Use configuration bundles to install versioned Transform, Connect and System
configurations through a shared Deploy-owned provider. Corviknight builds the
installer; Skarmory operates it. Build packages configuration assets and provider
references, and Marketplace reviews and publishes them. Deploy installs and updates
the shared provider with its service infrastructure. Each target product keeps
ownership of its configuration API.

Read the [configuration-bundle contract](./skills/build-product-deployer/reference/configuration-bundles.md)
for ownership, lifecycle and synthetic acceptance. These instructions define build
scope, not deployed support. Use `CONFIGURATION` consistently in bundle/component
contracts and migrate legacy naming; configuration bundles do not carry their own
installer Lambda.

## Enact

Kit agents are also packaged as [Enact](./docs/enact.md) agent directories under `enact/`,
generated from `agents/` by `scripts/sync-enact-agents.mjs`. The kit's `mcp.json` does not
connect your editor to Enact; [add the `enact` MCP server yourself](./docs/enact.md#connect-your-editor-to-enact-opt-in)
if you want to start Enact runs from Claude Code or Cursor.

## Installation and updates

<details>
<summary>Cursor</summary>

Install into Cursor's local plugins directory:

```bash
mkdir -p ~/.cursor/plugins/local
git clone https://github.com/soofi-xyz/soofi-xyz-team-kit.git ~/.cursor/plugins/local/soofi-xyz-team-kit
```

Reload Cursor and confirm the plugin under **Settings → Plugins**.

To update:

```bash
git -C ~/.cursor/plugins/local/soofi-xyz-team-kit pull
```

Reload Cursor after updating. The bundled Elephant MCP requires Node **22.18+**;
see [MCP setup](./skills/use-elephant-mcp/reference/mcp-setup.md) and the
[self-contained ingestion guide](./skills/use-oracle/reference/self-contained-ingestion.md).

</details>

<details>
<summary>GitHub Copilot CLI</summary>

```bash
copilot plugin marketplace add soofi-xyz/soofi-xyz-team-kit
copilot plugin install soofi-xyz-team-kit@soofi-xyz
```

To update, run this inside Copilot:

```text
/plugin update soofi-xyz-team-kit@soofi-xyz
```

To remove: `copilot plugin uninstall soofi-xyz-team-kit`.

</details>

<details>
<summary>OpenAI Codex</summary>

From a checkout of this repository:

```bash
codex plugin marketplace add ./
codex plugin add soofi-xyz-team-kit@soofi-xyz-team-kit
```

To update:

```bash
codex plugin marketplace upgrade soofi-xyz-team-kit
codex plugin add soofi-xyz-team-kit@soofi-xyz-team-kit
```

Start a new thread after installation or updates. The plugin supplies skills;
custom agents are project-scoped in `.codex/agents/` when working in this checkout.

To remove: `codex plugin remove soofi-xyz-team-kit`.

</details>

<details>
<summary>Claude Code</summary>

Setting up from scratch? Follow the [Move to Claude Code guide](./docs/move-to-claude-code.md).
Run these in a regular terminal, not inside Claude Code:

```bash
claude plugin marketplace add soofi-xyz/soofi-xyz-team-kit
claude plugin install soofi-xyz-team-kit@soofi-xyz
```

Check what is installed, which agents are available, and which MCP servers connect, with a
fix for each failure (`-s -- --test` also sends one test prompt to an agent and each MCP server):

```bash
curl -fsSL https://raw.githubusercontent.com/soofi-xyz/soofi-xyz-team-kit/main/skills/team-kit-check/scripts/team-kit-check.sh | bash
```

This installs at user scope, so the kit is available in every project you open. To limit it
to one project instead, run the same commands inside that project with `--scope project`;
they then write to its `.claude/settings.json`, and teammates get the kit from the committed
settings:

```bash
claude plugin marketplace add soofi-xyz/soofi-xyz-team-kit --scope project
claude plugin install soofi-xyz-team-kit@soofi-xyz --scope project
```

Agents load as `soofi-xyz-team-kit:<agent>` subagents, skills as `/soofi-xyz-team-kit:<skill>`,
and the bundled MCP servers connect from `mcp.json`: `elephant`, plus `persist` (Prism memory:
meetings, Eevee's knowledge and the saved queries from
[prism-memory-configuration](https://github.com/prismteam-ai/prism-memory-configuration)) and
`report` on soofi-safavi, and `repair-jobs` (read-only county repair job database from the
private [repair-jobs-mcp](https://github.com/prismteam-ai/repair-jobs-mcp) repo; needs read access
to `prismteam-ai`). `persist` and `report` read soofi-safavi's API key from
`~/.config/prism/soofi-safavi.key` or `PRISM_API_KEY` (ask Saman Safavi for the key; never paste
it into a chat). The same `mcp.json` connects them in Cursor.

To update (Claude Code only picks up a new release when the manifest `version` changes):

```bash
claude plugin marketplace update soofi-xyz
claude plugin update soofi-xyz-team-kit@soofi-xyz
```

To remove: `claude plugin uninstall soofi-xyz-team-kit@soofi-xyz`, adding `--scope project`
if that is how it was installed.

</details>

[Contributing](./CONTRIBUTING.md) · [MIT License](./LICENSE) © Soofi XYZ
