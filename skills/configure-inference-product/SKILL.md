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

Read [the Inference status table](../guide-product-work/reference/iterations/inference.md#status) once per session: it says what has merged and what is
still planned. What a given environment has installed is not in this kit: check it live
(the read-only API and `describe_schema` checks below and in
[the planner reference](reference/planner.md#check-what-is-live-once-per-session)) the first
time it matters, and say what the check showed. Describe only what exists; say which steps
you could not exercise. Read the contract from `prismteam-ai/inference` `main` with
`git show origin/main:<path>`, without switching the user's checkout.

### Keep each message cheap

Every turn re-sends the whole session, so whatever you read once is paid for again on every
later message. The Inference contract, schema, example and API docs are about 180 KB
together.

- Read each document once per session and only the sections the step needs: list its
  headings (`git show origin/main:docs/api.md | grep -n '^#'`), then print that range
  (`sed -n 'a,bp'`). Never print a whole document, and never re-read one already in this
  session; use what is above.
- Load a kit reference (the bundle, shared-domain, provenance and stack-identity contracts)
  only when the step needs it, once.
- Keep tool output small: `describe_schema` with only the `labels` a query touches; Gremlin
  with `.count()` and one `limit(1)` row; `jq` to pick the fields you report from runs and
  outcomes instead of printing whole bodies with citations.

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
2. Take the shared domain from the environment (`PRISM_DOMAIN`, for example
   `soofi-safavi.account.prismteam.ai`; on Enact it is the agent's `PRISM_DOMAIN` secret) and
   never ask a person for it: someone who knows the business may not know it. Ask only when
   it is unset, and then say an operator should set it. Never take it from SSM or stack
   outputs. Confirm the key with a read-only call that prints only the status code:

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

1. **Start.** Offer plan creation first: unless the person already named another
   destination, propose a planner inference that creates or builds out a delivery plan, and
   ask the intake questions in [Create a plan](reference/planner.md#create-a-plan). For any
   other destination, ask what should change, given what: which source (meetings, email),
   which destination (a backlog, a project) and what a good suggestion looks like. Restate it as one
   sentence, the sources you will read and two or three kinds of suggestion, and get a yes.
   Every configuration sets `limits.dailyCostUsd`: for a new or test configuration, propose
   **$2 a day** unless the person already named a cap, and state it with the estimated cost
   of one run (the last dry run's `costUsd`; before any run, estimate it from the read-back's
   row count and size, and say it is an estimate). Raise it only when the person asks, as a
   new version. Explain it in one line: a
   run that would start once the day's spend reaches the cap stops (`STOPPED`) before calling
   the model, costs nothing, is not a failure, and runs on a later request.
   Then create the bundle repository, write the configuration and show what it reads (row
   counts for a recent window), before any run. **Fit the window to the cap yourself:** when
   the person's window holds more than one run can read within the cap (estimate it from the
   row count and size), do not ask them to name meetings. Propose the most recent whole
   meetings that fit, with their dates, attendee counts and line counts, and the estimated
   cost; widen it only when they ask.
2. **Example requests** to offer a first-time person, adapted to their destination, plan
   creation first:
   - "Create a plan for our Q1 work from last month's planning meetings."
   - "Read last week's planning meetings and suggest changes to our plan."
   - "Show me what you would read before you run anything."
   - "Try it on a small sample of last week first."
   - "Also read our email." (see [Sources you can read](#sources-you-can-read))
   - "Only suggest status changes; skip renames."
   - "That suggestion was wrong because …; fix it."
3. **Test with a dry run.** Run it with `dryRun: true` on a sample of a recent window
   ([Test through the API](#test-through-the-api)): it calls the model and counts toward the daily cap, but writes
   nothing. **Sample by whole meetings, not by line count:** set the window to one or a few
   whole meetings with real planning talk (the most lines and attendees), not the first lines
   of the window. `sample` applies only to dry runs, and a real run reads its whole window, so
   a window of whole meetings is what lets the real run read what the person saw in the dry
   run. For each proposal show its kind, what it would change (before and after), the
   reason, the confidence and the meeting lines or emails it cites, then the run's cost; and
   say that nothing was written. A dry run needs the version saved in that environment: on
   your own dev/test stack save it directly; in a shared environment such as soofi-safavi
   the bundle install saves it (saving is a configuration write, [Configurer
   delivery](../guide-product-work/SKILL.md#configurer-delivery)), so until it is installed
   there show the read-back counts and say the dry run follows the install. Installing a
   version starts no run.
4. **Approve.** There are two approvals. The **configuration** is approved by merging its
   bundle pull request: the person, or whoever owns the repository, merges it once its checks
   are green. You never merge. Then follow publication and installation yourself, and say
   when it is installed ([Deliver through a bundle](#deliver-through-a-bundle)). Each **suggestion** of a real run is
   approved or rejected by the person: show it as in step 3, ask, and record their answer as
   its outcome (`POST /inference/assertions/{id}/outcome`). Later runs see decided
   suggestions and do not propose them again. For a plan, approving one applies it
   ([the planner reference](reference/planner.md#approving-suggestions)).
5. **Iterate.** Turn each piece of feedback into one change: new prompt instructions (a new
   `prompt.version`), a new or narrower suggestion kind, or another source. Commit it as a new
   configuration version to the open bundle pull request (a new one once the last is
   merged), dry-run it as in step 3 on the same window and sample and
   [show what changed](#show-what-changed). Keep one row per round: what they asked, the
   version, the run, what changed and their reaction.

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
   `null`. A run the daily cost cap stopped (`STOPPED`) has no proposals: say so and compare
   the configurations only.
3. **Compare** with `scripts/compare-versions.mjs` in this skill's folder (Node.js only; it
   reads only the files given). From the bundle repository:

   ```bash
   node <this skill>/scripts/compare-versions.mjs versions/<name>/<last>.json versions/<name>/<new>.json \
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

A source is what Inference reads from Persist; suggestions link to the rows they cite. Say
which sources exist from the status table's Sources row, never from memory, and check the
labels with `describe_schema` and `count_by_label` before promising one.

| Source      | Persist labels                                                                  | Fields to keep (`fields.keep`)                                                       |
| ----------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Google Meet | `meeting` → `media` → `utterance` (as `examples/meet-to-asana.json` reads them) | Utterance id, meeting, title, time, speaker, text; cites `utterance` and `meeting`   |
| Gmail       | `email_thread` → `email_mailbox_message`, with `email` for from and to          | Message id, thread, date, subject, sender, recipients; never a body (none in Persist) |
| Asana       | `work_task` (`provider: ASANA`) → `work_task_event`, `work_task_in_work_project` | Task identifier, system, project identifier, latest name, status, completed, time of the change; cites `work_task` |
| GitHub      | `work_task` (`provider: GITHUB`, a pull request) → `work_task_event`, `work_task_in_work_project` (its repository) | The same fields as Asana; cites `work_task` |

Asana and GitHub are one `work_task` label told apart by `provider`. A task's name, status
and completion are on its `work_task_event`s: read the latest by `effective_at`, and pick the
window by the events' `effective_at`. Never read a description or comment: events hold only
`description_artifact_uri` and `comment_artifact_uri`, and those stay out of `fields.keep`.

A source the status table does not list as in Persist is not readable yet: say so, write
nothing for it, and offer to add it once it lands. Add a row here when one lands.

### One configuration, named readers

Write one configuration with `sources: { "unit": …, "readers": { "<name>": {…} } }`
(`docs/configuration-contract.md`, Sources), one named reader per source. Use
`unit: "window"` when one run should weigh every source of a window together, as a planner
does; `unit: "item"` (exactly one reader) runs once per meeting or thread. Each reader has its
own `persist` query, `evidence`, optional `item` and `fields`. When the person asks to add a
source:

1. Confirm it is in Persist (above) and show what it would read for a recent window.
2. Add a reader to the same configuration, with `fields`, and say in the prompt
   instructions how to read it (a new `prompt.version`). Never write a sibling configuration.
3. Commit it as a new version to the same pull request and dry-run it as in the
   walkthrough's step 3.
4. Report what it can read and what it cannot (such as email bodies).

### Keep personal content out

Every source reader sets `fields.keep` to the fields the prompt needs; a field it does not
keep never reaches the model and is never stored with the run. Keep Gmail to headers and
ids, never a body. Drop rows the person names as private with the reader's `filter`, and
project only kept fields in `links` queries, which `fields` does not cut. Tell the person the
limit: Inference does not look inside kept fields, so a name or private remark spoken in a
meeting's text or written in a subject still reaches the model, and a suggestion's reason may
repeat it.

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
   Set `fields` on every source reader (see [Keep personal content out](#keep-personal-content-out)).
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
4. **Model and prompt.** Use a `model.id` the stack provides (`claude-opus-5-5`), an
   optional `thinking.effort` (`low` to `max`), and a new `prompt.version` whenever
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
   For a delivery plan, every type uses the fixed `apply: "planEvents"` shape instead
   ([the planner reference](reference/planner.md#suggestion-kinds-for-a-plan)).
   A new type is a configuration change, never a Model change. Changing a type's schema is
   a new configuration version.
6. **Daily cost cap.** Set `limits.dailyCostUsd` (more than 0) to the cap the person chose,
   or `2` for a new or test configuration when they named none. It counts every version of
   the name and dry runs too. Raise it only when the person asks.
7. Put no credentials, tokens or personal data in the configuration.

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
3. **Dry runs.** Test every version with a dry run before any real run.

   ```bash
   curl -sS -X POST -H "x-api-key: $PRISM_API_KEY" -H 'content-type: application/json' \
     -d '{"configuration":"<name>","version":"x.y.z","window":{"from":"…","to":"…"},"dryRun":true,"sample":{"rowsPerReader":20}}' \
     "$INFERENCE_URL/runs" | jq .
   ```

   `sample` is `{ "rowsPerReader": n }` for a window unit and `{ "sourceItems": n }` for an
   item unit. `202` is acceptance; follow `GET $INFERENCE_URL/requests/{request_id}` until
   `status` is not `RUNNING`, then `GET $INFERENCE_URL/runs/{run_id}`, whose `proposals` hold
   each assertion's `type`, `destinationIdentifier`, `beforeText`, `afterText`, `reason`,
   `fields` (with `confidence`) and `citations` (reader, label and the cited row), plus
   `refused` and `corrected`. Report its tokens and `costUsd`. A dry run writes nothing to
   Persist and no real request replays it.
4. **Cost cap.** A run `STOPPED` with `stopped.reason: DAILY_COST_CAP` reached the cap: it
   cost nothing and did not fail. Tell the person, and run it again on a later day or after
   they raise the cap in a new version. `GET /runs?status=STOPPED` lists them.
5. **Real runs.** Start one only when the person asks, within the requested scope: each
   calls the model and costs money, and writes suggestions (never the destination). Follow
   it as above and report items read, assertions produced, tokens (including cache reads)
   and cost.
6. **Assertions.** Read them with read-only Gremlin
   through `POST /persist/gremlin`, using the open-assertion queries in the extension's
   README, and check each one's type, destination, scope and cited evidence against the
   source. Judge precision by hand on a small sample before widening the window.
7. Delete nothing by hand: Inference has no delete route, and versions are immutable.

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

**A new repository from the template** needs these before its pull request asks for a merge;
a person who knows only the business cannot do them, and nothing installs without them:

- **Remove the template's example:** delete `connect/`, `system/` and `transform/` and every
  `bundle.json` entry that names them, so the bundle holds only `inference/`, `versions/`,
  `bundle.json`, `marketplace.product.json`, `README.md` and the CI workflows.
- **Name the product, letters only:** set `marketplace.product.json` `component_id` to the
  bundle name and `component_name` to a PascalCase name of letters only (Marketplace product
  names match `^[A-Z][A-Za-z]*$`: no digits, spaces or punctuation), such as
  `InferencePlannerQOneDelivery`. The publish workflow looks the product up by
  `component_name` when the repository sets no `MARKETPLACE_PRODUCT_NAME`, so the repository
  needs no variable.
- **Register it:** with `MARKETPLACE_API_KEY` (on Enact the agent's secret; when it is unset,
  say an operator must set it), register that product and its `CONFIGURATION` component in
  the same category as the existing Inference planner products ([operate-marketplace
  §2](../operate-marketplace/SKILL.md#2-register-ontology)), and read both back. A
  `409 CatalogConflict` means it exists: use it.

Then deliver in the shared order:

1. **Bundle PR:** open it and work it until CI (`validate-configuration`) and reviews are
   clean; the user merges. Never push to `main` or merge. Use
   `prismteam-ai/inference-meet-to-asana` as the example. Read its checks
   ([Reading PR checks](#reading-pr-checks)).
2. **Publish:** the merge publishes through the repository's `marketplace.yml` workflow.
   Follow it in Marketplace: `GET .../components/<component_id>/bundles` until the newest
   entry's `bundle_status` (not `status`) is `VALID`, usually 3 minutes. Check every 30 seconds
   for up to 10 minutes; a `FAILED` one carries Marketplace's reason: report it.
3. **Subscribe:** the first time, create the Deploy Puller subscription yourself with the
   environment's shared key ([configure-deploy-product, subscribe a handed-off
   bundle](../configure-deploy-product/SKILL.md#subscribe-a-handed-off-bundle)):
   `update_policy: AUTO`, then start a reconcile and follow the install with
   `GET /deploy/puller/installs/<product_id>/<component_id>`: it is done when
   `data.installation.installed.bundle_id` equals `data.installation.declared.bundle_id` and
   `data.attempts[0].status` is `SUCCEEDED` (`FAILED` carries the reason). It usually takes 2 to
   5 minutes; check every 20 seconds for up to 15. The reconcile's own `SUCCEEDED` means only
   that the install was submitted. Confirm with `GET /inference/configurations/<name>`. Later merges install on their own with the next poll; start
   a reconcile to have it sooner. Tell the person how long it takes, so the wait is expected.
4. **Verify:** read the installed configuration back through `GET
   /inference/configurations/<name>` and compare version and content with the bundle.
5. **Report** test-only versions you saved directly that the bundle did not install;
   they stay in history but are not current once the bundle's version is.

### Reading PR checks

- **`gh` signed in** (`gh auth status` succeeds, as in a person's editor): read
  `gh pr checks <number> --repo <owner>/<repo>` and the failing job's
  `gh run view <run id> --repo <owner>/<repo> --log-failed`.
- **On Enact** `gh` is not signed in, the bundle repository is private (an unauthenticated
  API call answers `404`), and Enact's GitHub tools are only `create_repository` and
  `open_pull_request`, neither of which reads checks. Do not retry those reads, and never
  borrow git's credential or any other token to call the API. Ask the person, in one
  message, to open the pull request link, choose **Checks**, open the red check (such as
  `validate`) and paste its error lines: the annotation at the top, or the last 20 lines of
  the red step. Fix from what they paste.
- An error that refuses a field the Inference contract on `main` allows (such as `sources`
  or `limits`) is a Build gap, not a configuration error: hand the pasted error to
  `tinkaton` and do not rewrite the configuration into an older shape to pass it.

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
