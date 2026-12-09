# Cursor, Copilot, Codex, And Claude Code Plugin — Agent Guidance

This repository is a [Cursor plugin](https://cursor.com/docs/plugins), [GitHub Copilot CLI plugin](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/plugins-creating), OpenAI Codex plugin, and [Claude Code plugin](https://code.claude.com/docs/en/plugins) that ships subagents and agent skills.

Follow these conventions whenever you touch files in this repo.

## Manifests

- Cursor manifest MUST exist at `.cursor-plugin/plugin.json`.
- Codex manifest MUST exist at `.codex-plugin/plugin.json`.
- Copilot manifest MUST exist at `plugin.json`.
- Codex repo marketplace manifest MUST exist at `.agents/plugins/marketplace.json`.
- Copilot marketplace manifest MUST exist at `.github/plugin/marketplace.json`.
- Claude Code manifest MUST exist at `.claude-plugin/plugin.json` and its marketplace manifest at `.claude-plugin/marketplace.json`. Root `plugin.json` is Copilot-only; Claude Code never reads it, and Copilot checks its own locations before falling back to `.claude-plugin/`.
- `name` MUST be lowercase kebab-case and match the intended plugin identifier.
- Bump `version` (semver) in all plugin manifests and the Copilot and Claude Code marketplace entries whenever you ship a meaningful change. Claude Code users only receive an update when the version string changes.

## Agents (`agents/*.md`)

- One agent per file. Filename SHOULD match the agent `name`.
- Frontmatter MUST have `name` (kebab-case) and `description` (what + when to trigger).
- Keep the body imperative ("Do X", "Return Y"). Describe the runtime contract: inputs, tools, outputs, verification.
- `agents/` is the source of truth. Do not edit files in `agents-copilot/`, `.codex/agents/`, or `agents-claude/` directly.
- Each source agent MUST have a matching materialized Copilot file at `agents-copilot/<name>.agent.md`.
- Each source agent MUST have a matching materialized Codex file at `.codex/agents/<name>.toml`.
- Each source agent MUST have a matching materialized Claude Code file at `agents-claude/<name>.md`. The generator drops `model` (source values are Cursor model ids, and Claude Code sends unknown ids to the API verbatim) and turns `readonly: true` into `disallowedTools`.
- After adding, removing, renaming, or editing agents, run `scripts/sync-copilot-agents.sh sync`, `scripts/sync-codex-agents.sh sync`, and `scripts/sync-claude-agents.sh sync` to refresh generated targets. The Claude sync also rewrites the `agents` file list in `.claude-plugin/plugin.json`, because Claude Code rejects directory paths in that field.
- After adding, renaming, or reassigning an agent or product, refresh Kirlia's agent map: run `npm run sync:architecture` in `soofi-xyz/kirlia-agent` and open a PR there. Kirlia only names agents in that map when it writes stories and tasks.
- `enact/<agent>/` holds generated Enact packages (see [`docs/enact.md`](./docs/enact.md)). After changing agents, skills, `enact/config.json` or `enact/overrides/`, or bumping the version, run `node scripts/sync-enact-agents.mjs sync` and commit `agent.json`, `instructions.md`, `enact/inventory.json` and `enact/library/index.json` (skill copies and `enact/dist/` are gitignored). Declare an agent's MCP needs in `enact/overrides/<agent>.json` `requires_mcp` with a reason; never infer them from prose.
- The Enact configuration bundle lives in [prismteam-ai/agent-network](https://github.com/prismteam-ai/agent-network). On every push to `main`, `.github/workflows/publish-enact.yml` here runs `scripts/sync-enact-agents.mjs sync`, regenerates that repository and pushes it as the `agent-network-sync` GitHub App, the only identity allowed to change its generated files; its pipeline then installs the bundle into dev and publishes it. The bundle takes the packed files under `enact/dist/` of the agents the README's `product-catalog` block lists, with the library skills they pin. Assigning a product in the catalog puts its two agents on Enact; retained specialists are packaged but not installed. Build refuses a `{{parameter:name}}` or `{{secret:name}}` placeholder and a literal credential (such as a Secrets Manager ARN) anywhere in an agent's or skill's text: write placeholder examples as `{{parameter:<name>}}` and describe credentials instead. `scripts/test-enact-packaging.py` fails on them.
- Add a row to the Agents table in `README.md` when adding or renaming a featured product agent. Keep retained specialists installed without adding them to that table.

## Product ownership and guided work

- Use `skills/guide-product-work/reference/product-catalog.json` for canonical
  product identities and build/configure assignments. Keep one distinct agent
  per assigned role; do not add a cross-product platform owner.
- Require `product` and `role` (`build` or `configure`) in featured product agent frontmatter.
  Conkeldurr builds Persist; Zygarde builds System. Keep configuration separate.
  Kangaskhan builds Account; Blissey configures it through the existing HTTP API.
  Corviknight builds Deploy, including Puller polling/subscriptions/reconciliation;
  Skarmory configures both. Keep Puller state in its Deploy-owned subscriber
  component, separate from the stateless run API. Environment owns first installation.
- Require an HTTP API for assigned product capabilities, including submission,
  status and results for async work. CLI/workflow/artifact adapters support that
  surface; they do not replace API acceptance. Verify existing deployments rather
  than assuming an assignment means the API exists. Keep Environment cold-start
  Bootstrap and Model consumer artifacts within their documented boundaries.
- Load `skills/guide-product-work/SKILL.md` from every featured product agent. Preserve its
  feature-based decomposition, user-run configuration and AWS inspection
  checkpoints, and evidence distinctions. Treat four as a floor for full-product
  work, not a fixed count; scope narrow work to relevant feature pieces. Do not
  infer an expert/autonomy shortcut. Each assigned product must have a catalog
  `iterationGuide`, loaded by both agents and their primary skills; add the
  product-specific capability map when assigning another product.
- Keep retained specialists in `agents/` and both generated agent directories.
  Record them in the catalog's `retainedAgents` inventory; omit them from the
  README product roster. README visibility does not determine installation or
  availability. Retention does not assign a new product owner. Discover agents
  from their source files and route product work through the catalog.
- Add products and scope changes to the catalog before adding names to the public
  map. Keep unassigned products visible without inventing agents or deployments.
- Run `python3 scripts/product_catalog.py sync` after catalog changes. The README
  product map is generated between markers; do not edit that block manually.
- Keep product instructions current; use Git history for superseded documents
  instead of shipping archive copies or unused compatibility entrypoints. The kit
  refactor does not authorize changes to deployed services or new API documentation.

## Skills (`skills/<name>/SKILL.md`)

- One skill per directory. Directory name MUST match the skill `name`.
- Frontmatter MUST have `name` (kebab-case, matches directory) and `description` (what + when to trigger).
- Keep `SKILL.md` under 500 lines. Split detail into `rules/` or `reference/` subdirectories.
- Use imperative style ("Use X", "Do not Y") — not passive or suggestive.

### Rule files (`skills/<name>/rules/*.md`)

- One rule per file, named `{section-prefix}-{topic}.md`.
- Files prefixed with `_` are meta files (templates, section indexes).
- Each rule file SHOULD have YAML frontmatter with `title`, `impact`, and `tags`.
- Include concrete correct / incorrect code examples where applicable.

## Paths

- All paths referenced from the manifest MUST be relative and stay inside the repo (no `..`, no absolute paths).
- Cursor auto-discovers `agents/`, `skills/`, `rules/`, `commands/`, `hooks/hooks.json`, and `mcp.json` — only set explicit component paths in `.cursor-plugin/plugin.json` to override discovery.
- Copilot reads component paths from the root `plugin.json`; keep `"agents": "agents-copilot/"` and `"skills": "skills/"` unless the repository layout changes deliberately.
- Codex reads plugin metadata from `.codex-plugin/plugin.json`; keep `"skills": "./skills/"` unless the repository layout changes deliberately.
- Codex repo marketplace points at the repository root (`"path": "./"`). Codex copies only real files into its plugin cache and skips symlinked folders, so a nested plugin folder of symlinks installs without `skills/` or `hooks/`.
- Codex custom agents are project-scoped TOML files in `.codex/agents/` generated from `agents/`.
- Claude Code reads `.claude-plugin/plugin.json`; keep `"skills": "./skills/"`, `"mcpServers": "./mcp.json"`, and let `scripts/sync-claude-agents.sh` own the `agents` array.

## Self-contained Elephant ingestion (`skills/use-oracle/runtime/`)

- The bundled Oracle ingestion runtime at `skills/use-oracle/runtime/` is self-contained.
  Never instruct an operator to clone `oracle-node`, `Counties-trasform-scripts`, or
  `elephant-query-db` as a prerequisite, and never run `npx skills add elephant-xyz/skills`
  — stage skills and the runtime already ship in this repo.
- Any shell script under `skills/use-oracle/scripts/` that needs this plugin's root or the
  bundled runtime path MUST derive it from the script's own on-disk location (see
  [`skills/use-oracle/scripts/oracle-paths.sh`](./skills/use-oracle/scripts/oracle-paths.sh)),
  never from the caller's `cwd`.
- Never commit `.env*` (other than `.env.example`), `node_modules/`, `downloads/`, or any
  generated capture/Parquet/ZIP artifact. All county data (captured pages, CSV, JSON, ZIPs,
  transform output, publish dirs, run state and logs) belongs in the prepare archive
  `s3://elephant-oracle-prepare`
  ([`skills/use-oracle/reference/prepare-archive.md`](./skills/use-oracle/reference/prepare-archive.md));
  published CARs and tables are also pinned on Filebase/IPFS. None of it goes in Git.
- Run `python3 scripts/check-plugin-clean-room.py` before creating a PR that touches
  `skills/use-oracle/runtime/` or any operator-facing install instructions. It scans tracked
  content for secrets, prohibited source-repo installs, oversized generated artifacts, and
  broken symlinks — see the script's module docstring for the exact gates.
- See
  [`skills/use-oracle/reference/self-contained-ingestion.md`](./skills/use-oracle/reference/self-contained-ingestion.md)
  for the full install → replay → pilot → Atlas handoff sequence and the team-facing test
  evidence template.

## AWS access guidance

- Do not hardcode a developer-specific AWS profile name in agents, skills, docs, or command examples.
- Reuse the profile selected and verified through the agent's existing AWS access flow, and show it as `AWS_PROFILE=<selected-profile>` or a clearly defined shell variable.
- Keep account and region checks explicit so a reusable profile name cannot silently target the wrong environment.

## Repository layout

```text
soofi-xyz-plugin-kit/
├── .agents/
│   └── plugins/
│       └── marketplace.json          # OpenAI Codex repo marketplace manifest
├── .claude-plugin/
│   ├── plugin.json                   # Claude Code plugin manifest
│   └── marketplace.json              # Claude Code marketplace manifest
├── .codex/
│   └── agents/                       # Materialized `.toml` copies for Codex custom agents
├── .codex-plugin/
│   └── plugin.json                   # OpenAI Codex plugin manifest
├── .github/
│   └── plugin/
│       └── marketplace.json          # GitHub Copilot CLI marketplace manifest
├── .cursor-plugin/
│   └── plugin.json                   # Cursor plugin manifest
├── plugin.json                       # GitHub Copilot CLI plugin manifest
├── agents/                           # Featured product agents and retained specialists
├── agents-copilot/                   # Materialized `.agent.md` copies for Copilot CLI
├── agents-claude/                    # Materialized `.md` copies for Claude Code (model stripped)
├── skills/                           # Agent skills, one directory per skill
├── scripts/                          # Local validation and maintenance helpers
├── docs/                             # User-facing usage guides
├── enact/                            # Generated Enact agent packages, config, overrides and schema
├── AGENTS.md                         # Contributor guidance
├── CONTRIBUTING.md                   # Contribution entry point
└── README.md                         # Usage guide
```

## Local validation

Run the plugin validation script before preparing a PR. It checks that Copilot, Codex, and Claude Code agent copies are synced, manifests are consistent, agent and skill frontmatter is valid, source names match paths, generated agents are real files, skills stay under 500 lines, `oracle-paths.sh` resolves independent of cwd, and the bundled Oracle runtime package/catalog are present.

The Python checks import `jsonschema` and `pyarrow`. CI installs them from
`skills/validate-transform-configuration/scripts/requirements-silvally.txt`; locally, install that file into a
virtual environment and point `PYTHON` at its interpreter, for example
`PYTHON=.venv/bin/python scripts/validate-plugin.sh`.

```bash
scripts/validate-plugin.sh
python3 scripts/test-product-catalog.py
python3 scripts/test-build-system-product-contract.py
python3 scripts/test-system-acceptance.py
node scripts/sync-enact-agents.mjs sync && python3 scripts/test-enact-packaging.py
node --test scripts/test-console-edit-turn.mjs
node --test scripts/test-inference-compare-versions.mjs
node --test scripts/test-no-data-leaked.mjs
```

If you touched `skills/use-oracle/runtime/`, also install and test it (Node **22.18+**), and
run the dedicated clean-room scan:

```bash
(cd skills/use-oracle/runtime && npm ci)
npm test --prefix skills/use-oracle/runtime
python3 scripts/check-plugin-clean-room.py
```

Use `cd` (not `npm ci --prefix`) for the install step: some npm releases (observed on 11.13.0)
mis-derive the expected lockfile package identity from the `--prefix` directory's basename
instead of its `package.json`, and fail every `ci` with a spurious `Missing: <basename>@<version>
from lock file` error. `npm test --prefix` is unaffected (no lockfile sync check).

CI (`.github/workflows/validate-plugin.yml`) runs all of the above plus `git diff --check` on
every PR — see
[`skills/use-oracle/reference/self-contained-ingestion.md`](./skills/use-oracle/reference/self-contained-ingestion.md)
for the full clean-room-clone gate and the broader test evidence template.

Validate Cursor by copying this repo into Cursor's local plugin directory and reloading the window. Copying is preferred for local testing because Cursor's supported local path is `~/.cursor/plugins/local/<plugin-name>/`, the plugin manifest must exist at the copied plugin root, and symlinked local plugins may fail to load in some Cursor versions.

```bash
scripts/local-cursor-plugin.sh install
```

The script installs a real local copy at `~/.cursor/plugins/local/soofi-xyz-team-kit-local` and rewrites only the copied manifests so the local plugin name is distinct from the published `soofi-xyz-team-kit` plugin.

After every meaningful change to agents, skills, rules, docs, manifests, hooks, commands, or MCP config, run `scripts/local-cursor-plugin.sh install` before handing back the work. Prompt the user to test the copied plugin like this:

1. Run **Developer: Reload Window** in Cursor. If the plugin is not detected, fully restart Cursor.
2. Open **Settings > Plugins** and confirm `soofi-xyz-team-kit-local` is installed.
3. Disable or remove other `soofi-xyz-team-kit` plugin installs while testing if duplicate agent or skill names appear.
4. Run a smoke prompt such as `/conkeldurr Reply with exactly: ok`, then test the changed agent or skill directly.

When preparing or creating a PR, delete the local test copy so the review is not tied to a developer-only install:

```bash
scripts/local-cursor-plugin.sh remove
```

Validate Copilot through the marketplace path, because marketplace installation is the supported user path:

```bash
scripts/sync-copilot-agents.sh check
copilot plugin uninstall soofi-xyz-team-kit
copilot plugin marketplace remove soofi-xyz
copilot plugin marketplace add ./
copilot plugin install soofi-xyz-team-kit@soofi-xyz
copilot plugin list
copilot --agent soofi-xyz-team-kit:conkeldurr -p "Reply with exactly: ok" --allow-all-tools --no-remote
```

For development-only direct install checks, use `copilot plugin install ./`. The installed CLI may reject bare `.` even though docs show local paths generally.

Validate Codex through the repo marketplace path:

```bash
scripts/sync-codex-agents.sh check
codex plugin marketplace add ./
codex plugin add soofi-xyz-team-kit@soofi-xyz-team-kit
codex plugin list
```

Start a new Codex thread after installing or updating the plugin so Codex reloads skills and project-scoped custom agents.

Validate Claude Code with the CLI validator, then load the checkout directly as a plugin and smoke-test one agent:

```bash
scripts/sync-claude-agents.sh check
claude plugin validate . --strict
claude --plugin-dir . -p "Use the soofi-xyz-team-kit:arceus subagent to reply with exactly: ok"
```

Skills with `disable-model-invocation: true` are hidden from the model's skill list by design but remain user-invocable as `/soofi-xyz-team-kit:<skill>`.

## Checklist before committing

- [ ] Frontmatter is valid on every new or changed agent / skill / rule.
- [ ] `agents-copilot/` contains one real `.agent.md` file for every source file in `agents/`, generated by `scripts/sync-copilot-agents.sh sync`.
- [ ] `.codex/agents/` contains one real `.toml` file for every source file in `agents/`, generated by `scripts/sync-codex-agents.sh sync`.
- [ ] `agents-claude/` contains one real `.md` file for every source file in `agents/`, generated by `scripts/sync-claude-agents.sh sync`.
- [ ] `enact/` is regenerated by `node scripts/sync-enact-agents.mjs sync` and `python3 scripts/test-enact-packaging.py` passes.
- [ ] `scripts/validate-plugin.sh` passes before preparing or creating a PR.
- [ ] `README.md` tables reflect the new state.
- [ ] `.cursor-plugin/plugin.json`, `.codex-plugin/plugin.json`, `plugin.json`, `.github/plugin/marketplace.json`, `.claude-plugin/plugin.json`, and `.claude-plugin/marketplace.json` versions are in sync.
- [ ] `scripts/local-cursor-plugin.sh install` has refreshed `~/.cursor/plugins/local/soofi-xyz-team-kit-local`.
- [ ] User has been prompted to reload/restart Cursor, confirm `soofi-xyz-team-kit-local` under Settings > Plugins, and smoke-test the changed agent or skill.
- [ ] Plugin installs locally via `copilot plugin install ./` and lists expected agents / skills.
- [ ] Plugin installs locally via the Codex repo marketplace and lists expected skills.
- [ ] `claude plugin validate . --strict` passes and `claude --plugin-dir .` loads the expected agents, skills, and the `elephant` MCP server.
- [ ] Before creating a PR, `scripts/local-cursor-plugin.sh remove` has deleted the local Cursor test copy.
- [ ] If `skills/use-oracle/runtime/` changed: `npm ci` and `npm test` pass under Node 22.18+, and `python3 scripts/check-plugin-clean-room.py` passes.

## References

- [Cursor Plugins overview](https://cursor.com/docs/plugins)
- [Cursor Plugins reference](https://cursor.com/docs/reference/plugins)
- [Cursor plugin template](https://github.com/cursor/plugin-template)
- [Creating a plugin for GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/plugins-creating)
- [Creating a plugin marketplace for GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/plugins-marketplace)
- [GitHub Copilot CLI plugin reference](https://docs.github.com/en/copilot/reference/cli-plugin-reference)
- [Creating custom agents for Copilot](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/create-custom-agents-in-your-ide)
- [OpenAI Codex plugins](https://developers.openai.com/codex/plugins)
- [OpenAI Codex skills](https://developers.openai.com/codex/skills)
- [OpenAI Codex custom agents](https://developers.openai.com/codex/subagents)
- [Claude Code plugins](https://code.claude.com/docs/en/plugins)
- [Claude Code plugins reference](https://code.claude.com/docs/en/plugins-reference)
- [Claude Code plugin marketplaces](https://code.claude.com/docs/en/plugin-marketplaces)
- [Claude Code subagents](https://code.claude.com/docs/en/sub-agents)
