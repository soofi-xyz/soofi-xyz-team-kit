---
name: configure-inference-product
description: "Configure and test inferences on an existing Inference deployment: write an inference-1 configuration (Persist and Connect readers, model, prompt, typed assertion types with JSON Schemas), check its queries, save and test it through the API, put it in a configuration bundle, and have it published and installed by subscription. Use Elgyem; route service gaps to Beheeyem."
---

For infrastructure, bundle or installation work, load
[the stable stack identity contract](../build-product-deployer/reference/stack-identity.md).
Do not introduce deployment stages. Preserve the same stack across direct and
Marketplace/Deploy installation; verify support before running an update.

# Operate Inference configurations

Use `elgyem`. Load [guide-product-work](../guide-product-work/SKILL.md) and
[the Inference capability map](../guide-product-work/reference/iterations/inference.md).

Inference is deployed; this skill drives its HTTP API and never changes its code. The
authoritative product is [`prismteam-ai/inference`](https://github.com/prismteam-ai/inference):
write configurations from its `docs/configuration-contract.md`,
`schemas/inference-configuration.schema.json` and `examples/meet-to-asana.json`, and use the
routes in `docs/api.md`. They win over this skill when they differ.

## Status

Read [the Inference status table](../guide-product-work/reference/iterations/inference.md#status) before each step: it says what is installed and what is still
planned. Describe only what exists; say which steps you could not exercise. Read the contract
from `prismteam-ai/inference` `main` with `git show origin/main:<path>`, without switching
the user's checkout.

## Prerequisites

1. Require `PRISM_API_KEY` (the environment's shared API key) in the user's terminal.
   Check presence with exactly this command and no other expansion of the variable:

   ```bash
   if [ -n "${PRISM_API_KEY:-}" ]; then echo "PRISM_API_KEY set (${#PRISM_API_KEY} chars)"; else echo "PRISM_API_KEY unset"; fi
   ```

   If it is unset, stop and ask the user to set it in their own terminal
   (`export PRISM_API_KEY=...`) from a teammate or the shared usage plan's key. On Enact it
   is the agent's secret, which an operator sets: tell the person that, with no terminal
   steps. Never read it from AWS, print it or ask for it in chat.
2. Get the shared domain from the user or their environment (`PRISM_DOMAIN`, for example
   `soofi-safavi.account.prismteam.ai`); never from SSM or stack outputs. Confirm the key
   with a read-only call that prints only the status code:

   ```bash
   INFERENCE_URL="https://$PRISM_DOMAIN/inference"
   curl -sS -o /dev/null -w '%{http_code}\n' -H "x-api-key: $PRISM_API_KEY" "$INFERENCE_URL/configurations"
   ```

   `200` is ready and `403` a rejected key. `404` means Deploy has not installed Inference
   in this environment: hand the subscription to `skarmory` and stop.
3. Use no AWS credentials. Every checkpoint is a product-API read-back; AWS inspection is
   optional evidence an engineer may gather with their own access. Never ask the person
   about AWS.

## Walk a new person through it

The person may know the business and not software. Speak in their words: "suggestions"
for assertions, "the plan" or "the backlog" for the destination, "meetings" and "email" for
sources. Show results as what would change and why, citing the meeting or email.

1. **Start.** Ask what should change, given what: which source (meetings, email), which
   destination (a plan, a backlog) and what a good suggestion looks like. Restate it as one
   sentence, the sources you will read and two or three kinds of suggestion, and get a yes.
   Then create the bundle repository, write the configuration and show what it reads (row
   counts for a recent window), before any run.
2. **Example requests** to offer a first-time person, adapted to their destination:
   - "Read last week's planning meetings and suggest changes to our plan."
   - "Show me what you would read before you run anything."
   - "Try it on yesterday's meeting only."
   - "Also read our email." (see [Sources you can read](#sources-you-can-read))
   - "Only suggest status changes; skip renames."
   - "That suggestion was wrong because …; fix it."
3. **Test.** On a dev/test environment, save it and run one source item or a short window
   ([Test through the API](#test-through-the-api)), then show each suggestion, its kind, what
   it changes and the meeting lines or emails it cites, and say what it cost. In a shared
   environment such as soofi-safavi nothing runs before the bundle is installed: say so and
   show the read-back counts instead.
4. **Approve.** The configuration is approved by merging its bundle pull request: the
   person, or whoever owns the repository, merges it once its checks are green. You never
   merge. Publication and installation follow (`registeel`, `skarmory`); name them when
   this run cannot ask them. Single suggestions are approved or rejected by whoever applies
   them (the groomer), which records each decision as an outcome
   (`POST /inference/assertions/{id}/outcome`); later runs see those decisions and do not
   propose an applied or rejected change again.
5. **Iterate.** Turn each piece of feedback into one change: new prompt instructions (a new
   `prompt.version`), a new or narrower suggestion kind, or another source. Commit it as a new
   configuration version to the same pull request, test it as in step 3 on the same item or
   window and [show what changed](#show-what-changed). Keep one row per round: what they asked,
   the version, the run, what changed and their reaction.

For a delivery plan as destination, also follow [the planner reference](reference/planner.md).

### Show what changed

Every version stays in the bundle repository, and each new one is compared with the last.

1. **Keep every version.** `inference/<name>.json` is the current version, the one the bundle
   installs. Each time you raise `version`, also write the new file unchanged to
   `versions/<name>/<version>.json` in the same commit, and never edit or delete a file there.
   The first version gets its copy too. A squash merge keeps them all, since they are files,
   not commits.
2. **Dry-run both versions on the same sample.** Run the new version as in step 3, with
   `"dryRun": true` and the same `window`, `sourceItem` or `sample` as the last version's dry
   run. Save each run's `GET $INFERENCE_URL/runs/<run_id>` to a file once it is `SUCCEEDED`; a
   dry run keeps its proposals for 90 days, so rerun the last version if its proposals are
   `null`. A run under the cost cap that ends `STOPPED` has no proposals: say so and compare
   the configurations only.
3. **Compare** with this skill's script (Node.js only, reads only the files given):

   ```bash
   node scripts/compare-versions.mjs versions/<name>/<last>.json versions/<name>/<new>.json \
     --old-run last-run.json --new-run new-run.json
   ```

   It prints Markdown: the prompt version and a line diff of the instructions, readers added,
   removed or changed, suggestion types and schemas added, removed or changed, the model, the
   daily cost cap, anything else that changed, and then the dry runs' suggestions as unchanged,
   new, gone or changed (matched by type, destination and field), with each run's cost. Leave
   out `--old-run`/`--new-run` to compare the configurations alone; `--json` gives the same as
   JSON.
4. **Show it** to the person in their words, then put it in the round's row and in the pull
   request description, without the run files (citations hold source rows). Do not commit
   run files.

## Sources you can read

A source is what Inference reads from Persist; assertions link to the rows they cite. Say
which sources exist from the status table's Sources row, never from memory, and check the
labels with `describe_schema` and `count_by_label` before promising one.

| Source      | Persist labels                                                                  | What the model sees                                                                     |
| ----------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Google Meet | `meeting` → `media` → `utterance` (as `examples/meet-to-asana.json` reads them) | Each line's text, speaker and time; cites `utterance` (`assertion_derived_from_utterance`) |
| Gmail       | `email_thread` → `email_mailbox_message`, with `email` for from and to          | Subject, sender, recipients and dates; not the message body, which is not in the graph  |

A source the status table does not list as in Persist (Asana and GitHub are coming) is not
readable yet: say so, write nothing for it, and offer to add it once it lands. Add a row
here when one lands.

### Add a source

Today a configuration reads one source (`source.persist`, one item label). When the person
asks to add one:

1. Confirm it is in Persist (above) and show what it would read for a recent window.
2. Write a sibling configuration in the same bundle: the same destination and suggestion
   kinds, its own `name`, source reader, `source.item` and `source.evidence`, and prompt
   instructions that say how to read this source (a new prompt key).
3. Check its query, add it to `bundle.json`, push it to the same pull request and test it
   as in the walkthrough's step 3.
4. Report what it can read and what it cannot (such as email bodies).

When the status table lists a reader that takes several sources in one configuration, use
it instead of a sibling configuration.

## Write a configuration

1. Start from `examples/meet-to-asana.json`. Give it a `name` (`^[a-z][a-z0-9-]{1,62}$`),
   a semantic `version`, a `title` and a `description`.
2. **Source and destination.** Each reads items from `persist.items` (read-only Gremlin,
   one row per item with an `id`), optional `persist.links`, or Connect `flow` entries
   (run once per run; every landed row is an item; set `system` to `SOC` or `PRISM` when
   assertions about those items belong to one). Add a Connect `lookup` only for content
   an item's row lacks. Use only `{{window.from}}`/`{{window.to}}` in queries and flow
   params, and `{{item.<field>}}` in lookup input. `partner` is the Connect
   `configuration_id` (`asana-prism`, `asana-primary`).
   Send the model only the destination fields the prompt uses: set `fields` on each
   `destination.supplied` read (see "Item fields" in the service's
   `docs/configuration-contract.md`): `keep` (dot paths; a path steps into every list
   element), optional `asMap` (`{"tags": {"key": "label", "value": "value"}}`) and
   `omitEmpty: true`. `keep` must list `destination.id` and the read's `filter.nameField`,
   no path inside another kept path, and each `asMap` key and value path; a lookup's `as`
   must be kept to reach the model; duplicate-check reads take no `fields`. Before cutting
   a field, check the prompt, the engine and the apply step do not read it (meet-to-asana's
   setting cut SOC's destination 28.9% and Prism's 13.9%).
3. Check each reader before saving:
   - Read the live schema of every label a query touches with the `persist` MCP server's
     `describe_schema` (or `GET /persist/lexicon`); never write a query from memory.
   - Run every Gremlin query, with a real window substituted, through Persist's read-only
     `POST /persist/gremlin` and report its row count and one redacted row shape.
   - Confirm each Connect flow and partner exists by name (`GET` on the Connect API).
     A missing flow or partner configuration goes to `wingull`.
4. **Model and prompt.** Use a `model.id` the stack provides (`claude-opus-5-5`), a
   `thinking.budgetTokens` below `maxOutputTokens`, and a new `prompt.version` whenever
   `instructions` change; runs and assertions record it. Write instructions that say what
   a change is and is not, how to read the source and which destination items qualify;
   do not paste real meeting text into them.
5. **Assertion types.** Define 1–20 types, each a change a groomer can apply or reject on
   its own:
   - a key (`^[a-z][a-z0-9_]{0,62}$`) and a one-sentence `description` the model reads;
   - a default `scope`: `SMALL` edits one field of one item, `BROAD` reshapes the work;
   - a strict object `schema` (JSON Schema 2020-12): `additionalProperties: false`,
     `required` fields, the destination item id (such as `task`), the proposed text,
     `replaces` for edits, `evidence` as source item ids (`minItems: 1`) and an optional
     `confidence` in 0–1.
   A new type is a configuration change, never a Model change. Changing a type's schema is
   a new configuration version.
6. Put no credentials, tokens or personal data in the configuration.

## Test through the API

Direct saves are for testing on your own dev/test stack only ([Configurer delivery](../guide-product-work/SKILL.md#configurer-delivery)); the bundle delivers the configuration.

1. Save, testing only, and read the outcome:

   ```bash
   curl -sS -X PUT -H "x-api-key: $PRISM_API_KEY" -H 'content-type: application/json' \
     --data-binary @configuration.json "$INFERENCE_URL/configurations/<name>" | jq .
   ```

   Expect `201 CREATED`, or `200 UPDATED`/`UNCHANGED`. Fix every `error.problems` entry of
   a `400 INVALID_CONFIGURATION`. `409 VERSION_CONFLICT` means that version is saved with
   other content: raise the version. Saving over a bundle-installed configuration changes
   what runs use until the next install; tell the user.
2. Read it back with `GET $INFERENCE_URL/configurations/<name>` (and `?version=x.y.z`) and
   compare with the file; `GET $INFERENCE_URL/configurations` lists every name.
3. **Runs.** Start one run over one source item or a short window, only within
   the requested scope: each calls Opus 5.5 and costs money. `202` is acceptance; follow
   `GET /inference/runs/{run_id}` to `SUCCEEDED` or `FAILED` and report items read,
   assertions produced, tokens (including cache reads) and cost. A one-item request caches
   nothing by design (0 cache read and write tokens); only multi-item requests cache the
   destination.
4. **Assertions.** Read them with read-only Gremlin
   through `POST /persist/gremlin`, using the open-assertion queries in the extension's
   README, and check each one's type, destination, scope and cited evidence against the
   source. Judge precision by hand on a small sample before widening the window.
5. Delete nothing by hand: Inference has no delete route, and versions are immutable.

## Deliver through a bundle

Read [the shared configuration-bundle contract](../build-product-deployer/reference/configuration-bundles.md).
Ship configurations in a CONFIGURATION bundle repository created from
`prismteam-ai/configuration-bundle-template`:

- `inference/<name>.json`: the configuration document.
- `versions/<name>/<version>.json`: every version of it, kept unchanged ([Show what changed](#show-what-changed)).
- `bundle.json`: an entry with `product: "inference"`, `kind: "configuration"`, the `id`
  and its `source`; parameters only for per-install values, each with a review-safe default;
  `secrets: {}`.
- `marketplace.product.json`: `bundle_type: CONFIGURATION` and a dependency on product
  `54ad9a54-ea96-4b30-a234-c7378bc1a6d0`, component `inference`, plus Connect when the
  configuration reads Connect flows.

Then deliver in the shared order:

1. **Bundle PR:** open it and work it until CI (`validate-configuration`) and reviews are
   clean; the user merges. Never push to `main` or merge. Use
   `prismteam-ai/inference-meet-to-asana` as the example.
2. **Publish:** `registeel` confirms the Marketplace release is `VALID`.
3. **Subscribe:** `skarmory` creates or updates the Deploy Puller subscription with
   `update_policy: AUTO` and reads the install back.
4. **Verify:** read the installed configuration back through `GET
   /inference/configurations/<name>` and compare version and content with the bundle.
5. **Report** test-only versions you saved directly that the bundle did not install;
   they stay in history but are not current once the bundle's version is.

## Hand off

A missing capability, a wrong validation, a failing run that is not the configuration's
fault, or an assertion written in the wrong shape goes to `beheeyem` with a redacted
reproducer (configuration, run id, error). Missing Connect flows go to `wingull`, Persist
query problems to `uxie`, extension changes to `jirachi`. Never edit Inference code to make
one configuration pass.

## Configuration provenance

Follow [configuration provenance: repo-linked Deploy installs](../guide-product-work/reference/configuration-provenance.md).
Do not write configuration directly to the Inference API in an environment; ship it
through its configuration repository, Build, Marketplace and Deploy. Expect
400 `PROVENANCE_REQUIRED` where the install sets `ConfigurationProvenance` to
`Enabled`. To test in dev, install through Deploy or set the dev stack to `Warn`.
