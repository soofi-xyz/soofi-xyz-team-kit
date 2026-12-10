# Planner inferences

A planner inference reads what people say (meetings, email) and suggests changes to a
delivery plan held in Persist. A run writes **suggestions** (assertions) only, never the plan.
A suggestion changes the plan only when the person approves it and you record that approval
as its outcome: Inference then writes the suggestion's changes as plan events
([Approving suggestions](#approving-suggestions)). Follow
[the walkthrough](../SKILL.md#walk-a-new-person-through-it) with the person, and this page
for the plan side.

## Create a plan

Plan creation is Elgyem's first option ([agents/elgyem.md](../../../agents/elgyem.md)). A
planner inference creates a plan the same way it changes one: each suggestion holds plan
events, and nothing is written until the person approves it. Creating a plan
therefore follows the same [checks](#check-what-is-live-once-per-session),
[dry run](#testing-a-planner) and [approval](#approving-suggestions) as any planner.

**Ask, in plain words, and nothing else first:**

1. **New or existing.** A new plan, or more of an existing one? For an existing plan, list
   the plans you can see (below each system's root plan) and let them pick.
2. **What the plan is for.** A name and one sentence of purpose, and the system it belongs
   to (`SOC` or `PRISM`; ask "Spring Oaks or Prism?").
3. **What to put in it.** Which kinds of element to draft first, from what the live schema
   offers: usually goals, outcomes and initiatives, then risks and links between them.
4. **Where to read from.** Meetings, email or both, and a recent date range with real
   planning talk in it, for the first dry run. Name any meetings or people to leave out.
5. **A daily cost cap** (propose $2 a day). Never ask for the shared domain
   ([Prerequisites](../SKILL.md#prerequisites)).

Restate it as one sentence ("Draft a new PRISM plan, *Q1 delivery*, with goals, outcomes and
initiatives from last month's planning meetings") and get a yes before writing anything.

**Write it as suggestion kinds.** Start with two or three, each with `apply: "planEvents"`:

- `create_plan` (`destination: "PLAN"`): plans have no `ADDED` event, so a new plan is three
  changes in one suggestion, the way planning-app seeds one:
  - `LINK_ADDED` on the system's root plan (`PRISM:plan/all` or `SOC:plan/all`) with
    `link: {relation: "has_sub_plan", target: "<system>:plan/<plan_key>"}`
  - `PROFILE_CHANGED` on `<system>:plan/<plan_key>` with its `name`
  - `STATUS_CHANGED` on it with `status: "DRAFT"`

  Approving it creates the plan below the root (Inference 0.9.3 and later). The plan key is
  lower-case letters, digits and dashes; check with `run_gremlin` that Persist holds no
  `planning_plan` with that `plan_identifier`. Only for a new plan.
- `add_<kind>` (`destination: "PLAN_ELEMENT"`), such as `add_goal`, `add_outcome`,
  `add_initiative`: `ADDED` on `<system>:plan/<plan_key>/<kind>/<key>` plus the events that
  set its name and first values.
- `link_<kind>_to_<kind>`, such as `link_initiative_to_outcome`: `LINK_ADDED` with the
  relation (`advances`, `depends_on`).

Link every new element into the plan from the start: an `add_outcome` names the goal it
measures and holds a `LINK_ADDED` on that goal with `relation: "measured_by"` and the outcome
as `target` (the link goes from the goal, never from the outcome); an `add_initiative` names
the outcome it advances (`advances`, from the initiative). The goal or outcome may already be
on the plan or be suggested in the same run, and the model sees the plan's current elements
with their names, so it neither repeats nor misses them. Suggest an initiative only when
people agree to the work (someone takes it on, or the group decides to start it).

Before writing them, read the live schema with `describe_schema` for the labels involved:
which event types each `planning_<kind>_event` allows, which values `ADDED` and the naming
event require, and which relations link which kinds. Trust it over this page. Approving `create_plan` needs Inference 0.9.3 or later; an
older one refuses it with `422 PLAN_CHANGES_INVALID` and writes nothing, so a refusal is the
check: say so and offer to build out an existing plan instead. Inference does not report its
version, so do not block on reading it. If the lexicon has no `has_sub_plan` relation, hand the gap to `uxie`. Kinds refused for now ([Suggestion kinds for a plan](#suggestion-kinds-for-a-plan))
stay refused when creating.

Dry-run it on the chosen window and show the drafted plan as a short outline (plan, then
its goals, outcomes and initiatives with the meetings or emails each cites) rather than a
list of events. Say that nothing was written. After a real run, approve the plan suggestion
first, then its elements, because every element names its plan (or put the plan's first
elements, `ADDED` under the new plan, in the same `create_plan` suggestion). If approving an element
returns `422 PLAN_CHANGES_INVALID`, show the `problems` and record nothing.

## Check what is live, once per session

Whether Persist stores plan suggestions and whether Inference applies them is environment
state. Check it live the first time it matters in a session, say what you found, and reuse
that answer for the rest of the session. Never tell the person a plan feature is missing, or
that Inference may refuse `apply: "planEvents"`, from this kit or from memory.

1. **Persist's lexicon** (read-only): `describe_schema` with `labels: ["assertion"]`. Plan
   suggestions can be stored when `assertion.destination_kind` lists `PLAN` and
   `PLAN_ELEMENT`; approvals can be linked and held back when the
   `planning_<kind>_event_proposed_by_assertion` edges are listed (prismteam-ai/model#124 and
   #123). Note the lexicon `sha256` it returns.
2. **The installed Inference** (read-only):
   `GET https://$PRISM_DOMAIN/deploy/puller/installs/54ad9a54-ea96-4b30-a234-c7378bc1a6d0/inference`
   with the shared `x-api-key`; its `installation` is the installed release. Applying approved
   plan suggestions needs prismteam-ai/inference#53 (0.9.0) or later; `apply: "planEvents"`
   and `PLAN`/`PLAN_ELEMENT` kinds are accepted from 0.8.0.
3. If a check cannot be made (the route answers `403` or `404`), say which one you could not
   confirm. Writing and dry-running a planner never depends on it; only recording `APPLIED`
   does ([Approving suggestions](#approving-suggestions)).

## The plan schema

The plan is Model's `delivery-planning` extension, installed in Persist; its source and
rules are `configurations/delivery-planning/README.md` in `prismteam-ai/model`. Read the live
labels, properties and edges with the `persist` MCP server's `describe_schema`
(`labels: ["planning_plan", "planning_plan_event", …]`) before writing any query, and trust
it over this page.

- **Entities hold identity only.** `planning_plan` is the top vertex. Its elements (such as
  `planning_initiative`, `planning_system`, `planning_goal`, `planning_outcome`,
  `planning_risk`, `planning_decision`, `planning_plan_item`, `planning_month`) each have
  an identifier, `system` (`SOC` or `PRISM`), the plan's identifier and a key, and nothing
  else. Identifiers look like `SOC:plan/resource-plan/initiative/1`.
- **Every change is an event.** Each entity has a `planning_<kind>_event` stream
  (`<entity>_has_<entity>_event`) with `event_type`, `effective_at` and only the values that
  type names. Events are never changed or deleted; `REMOVED` ends an element.
- **The current value** of a setting is the one on the latest event, by `effective_at`, of
  that subject and event type. What an element points at (its source, system, links such as
  `advances` or `depends_on`) is an edge from the event; links are reduced per relation and
  target, and an ending event wins at the same instant.
- **Finding plans.** Each system has a root plan, `SOC:plan/all` and `PRISM:plan/all`; every
  top-level plan hangs below it through `has_sub_plan` links on the root's
  `planning_plan_event`s.
- **`locked`.** An element is locked when its latest `LOCK_CHANGED` event says
  `locked: true`. Nobody writes another event for a locked element. **Locks belong to
  people:** only a person locks or unlocks an element, and unlocking is how a held-back
  change gets released.
- **`origin`** on an event says who made it: `HUMAN_SEED` (seeded from a plan file),
  `HUMAN_EDIT` (a person in the planning app), `AGENT_AUTO` (an agent, including an approved
  suggestion) or `APP_AUTO` (the planning app itself). It is required on the plan-map and
  month streams and optional on `planning_plan_event` and `planning_initiative_event`, whose
  older events have none.

## One configuration, several sources

Write one configuration with `sources: { "unit": "window", "readers": { … } }`
(`docs/configuration-contract.md`, Sources): one run per request window and plan reads every
reader's rows of that window, so the model weighs a meeting and an email about the same
initiative together. Add a source as another named reader in the same configuration, never as
a sibling configuration.

```jsonc
"sources": {
  "unit": "window",
  "readers": {
    "meet": {
      "persist": { "items": { "gremlin": "…utterances of meetings started in the window…" } },
      "item": { "group": "meeting", "label": "meeting", "edge": "assertion_derived_from_meeting" },
      "evidence": { "id": "id", "label": "utterance", "edge": "assertion_derived_from_utterance" },
      "fields": { "keep": ["id", "meeting", "meeting_title", "started_at", "speaker", "text"], "omitEmpty": true }
    },
    "gmail": {
      "persist": { "items": { "gremlin": "…email_mailbox_message rows with internal_date in the window…" } },
      "item": { "group": "thread", "label": "email_thread", "edge": "assertion_derived_from_email_thread" },
      "evidence": { "id": "id", "label": "email_mailbox_message", "edge": "assertion_derived_from_email_mailbox_message" },
      "fields": { "keep": ["id", "thread", "internal_date", "subject", "from", "to"], "omitEmpty": true }
    }
  }
}
```

- **Readers today:** `meet`, `gmail`, `asana` and `github`, all from Persist
  ([Sources you can read](../SKILL.md#sources-you-can-read)). `asana` and `github` read
  `work_task` with its `provider`, one task per row: its identifier, system, project, latest
  name, status and completion from its `work_task_event`s, for tasks with an event in the
  window. They cite `work_task` (`assertion_derived_from_work_task`). Offer all four when the
  person asks what it can read, and check each with `count_by_label` before promising it.
- **The current plan state is the destination's reader**, not a source reader: a source
  reader's evidence must be a label the Model's `inference` extension can cite (meetings,
  utterances, email threads and messages), and the plan elements are what suggestions are
  about ([Read the plan](#read-the-plan-as-the-destination)).
- Check every reader's query with `run_gremlin` for a recent window, with the window
  substituted, and show its row count before any run.

## Keep personal content out

Every reader sets `fields.keep` to the fields the prompt needs, so nothing else reaches the
model or is stored with the run (`docs/configuration-contract.md`, Keeping personal content
out of a run):

- **Gmail:** keep the message id, thread, date, subject, sender and recipients. Never keep a
  body or snippet field, even if a later source starts holding one.
- **Meet:** keep the utterance id, meeting, title, time, speaker and text.
- Use the reader's `filter` (`excludeIds`, `namePrefix`) to drop meetings or threads the person
  says are private. Project only the fields you keep in each query, links queries included.

Tell the person the limit plainly: a field you keep goes to the model as written, so a name,
address or private remark spoken in a meeting or written in a subject line still reaches it,
and a suggestion's reason may repeat it. Fields you leave out never do.

## Read the plan as the destination

- **Kinds.** Use `PLAN` (`{{system}}:plan/{{id}}`, `targets: "containers"`, the plan key as
  the scope's container) and `PLAN_ELEMENT` (`{{system}}:plan/<plan_key>/{{id}}`,
  `targets: "items"`), as `docs/configuration-contract.md` (A delivery plan as destination)
  shows. A real run stores them when Persist's lexicon lists them
  ([Check what is live](#check-what-is-live-once-per-session)).
- **Items.** `destination.persist.items`: one row per element the suggestions may change, with
  `element` (`<kind>/<key>`) as `destination.id` and the current values the prompt needs
  (name, status, rank, links), each as of `{{window.to}}` (`effective_at` at or before it).
  Read one plan and its elements only; show the row count.
- **Scope.** One scope per plan, identified by its `plan_identifier`:
  `"prism": { "identifier": "PRISM:plan/prism", "system": "PRISM", "containers": ["prism"] }`.
- **Locked elements.** Leave them out of the items, so the model does not propose changing
  them, and say which you left out and why. That is a courtesy, not the guard: an element may
  be locked after the run, or a change may link to a locked element. Approval checks locks
  again, and a locked element only ever gets a conflict flag
  ([Approving suggestions](#approving-suggestions)).

## Suggestion kinds for a plan

Every planner assertion type sets `"apply": "planEvents"` and uses the fixed shape
(`docs/configuration-contract.md`, Plan changes): its fields hold `changes`, a list of
`{element, event, values, link?}`, the plan events approving it writes, all or none. Never
write a free-form schema per kind.

```jsonc
"assertionTypes": {
  "change_initiative_status": {
    "description": "Set one initiative's status (PROGRESS_CHANGED with status, and percent_complete while IN_PROGRESS) when a meeting or email says it started, moved on or finished.",
    "scope": "SMALL",
    "destination": "PLAN_ELEMENT",
    "apply": "planEvents",
    "schema": {
      "type": "object", "additionalProperties": false, "required": ["changes"],
      "properties": { "changes": { "type": "array" }, "confidence": { "type": "number", "minimum": 0, "maximum": 1 } }
    }
  }
}
// an answer's fields:
{ "changes": [{ "element": "PRISM:plan/prism/initiative/export", "event": "PROGRESS_CHANGED", "values": { "status": "IN_PROGRESS", "percent_complete": 30 } }],
  "confidence": 0.8 }
```

- Name a type after the change the person cares about (`change_initiative_status`,
  `link_initiative_to_outcome`, `add_risk`) and say in its description which event types and
  values it may use. Inference checks each change against Persist's live lexicon on every run:
  the event type must be one of the element's stream, `values` only what that type sets, and a
  `link` (`{relation, target}`) only on `LINK_ADDED`/`LINK_REMOVED`.
- Start with two or three kinds and add more as the person asks. A run refuses a change that
  does not fit the lexicon and records it under `refused`; show those after a dry run.
- Refused for now (`docs/configuration-contract.md`, Plan changes, wins if it changed): pointer events such as
  `PERSON_ASSIGNED`, `SCHEDULED`, `OWNER_CHANGED` or `TIER_RANKED`, setting `figure_source`, and
  adding a new `plan_item` or system phase. Say so instead of writing a kind for them.
- **Never** propose `LOCK_CHANGED` or `CONFLICT_FLAGGED`, even when the person asks; Inference
  refuses both. Only a person locks or unlocks, in the planning app. Offer suggestions about
  the element's content instead; once they unlock it, the held-back change can be approved.

## Testing a planner

Dry-run it ([Test through the API](../SKILL.md#test-through-the-api)): `dryRun: true` on a
window of one or a few whole meetings with real planning talk (not `sample` over a large window),
so a real run on the same window reads the same lines. For each proposal, `GET /runs/{run_id}`
also returns `plan`: `outcome` (`APPLIED`, `SKIPPED` because an element is locked, or `REFUSED`
with `problems`) and each change's `result` (`APPLY`, `CONFLICT_FLAG`, `HELD_BACK`). Show the
person, for each one, the element, before and after, the reason, the confidence, the cited
meeting lines and emails, and what approving it would do; then the run's cost. Say plainly
that nothing was written: no suggestion, no plan event.

## Approving suggestions

Approving the configuration (merging its bundle pull request) is not approving a suggestion.
After a real run, show the person each open suggestion as above and ask, one by one, whether
to apply or reject it. Record their answer, and only their answer, as the suggestion's
outcome:

```bash
curl -sS -X POST -H "x-api-key: $PRISM_API_KEY" -H 'content-type: application/json' \
  -d '{"decision":"APPLIED","decidedBy":"<their Persist account identifier, or agent:elgyem>","note":"Approved by <name> in Elgyem"}' \
  "$INFERENCE_URL/assertions/<assertion id>/outcome" | jq .
```

- **Who decided:** before the first outcome, ask the person once for their work email and find
  their account in Persist (the `persist` MCP server's `query_find_person`, or the account by email with `run_gremlin`), then send
  its identifier as `decidedBy` for every answer they give. Use `agent:elgyem` only when they
  have no account, and say so.
- **`APPLIED`** writes the suggestion's changes as plan events in one ingest
  (prismteam-ai/inference#53): `origin: AGENT_AUTO`, `effective_at` the decision time, each
  event linked to the suggestion that proposed it and, when `decidedBy` is the person's
  account, to them. Show the `plan.events` it returns.
- **A locked element** holds the whole suggestion back: nothing is changed, each locked element
  gets a `CONFLICT_FLAGGED` event, the outcome is `SKIPPED` and the suggestion stays open. Tell
  the person which element is locked; once they unlock it, approve it again.
- **`422 PLAN_CHANGES_INVALID`** means nothing was written (the plan changed since the run, or
  a change no longer fits): show the `problems` and record nothing.
- **`REJECTED`** writes only the outcome. Later runs see decided suggestions and do not propose
  them again.
- Never record an outcome the person did not give, and never record `APPLIED` to mean "done
  by hand".

**Before the first `APPLIED`** in a session, make both
[live checks](#check-what-is-live-once-per-session). Record `APPLIED` on a plan suggestion
only when the lexicon lists the plan kinds. Inference does not report its version (one before
0.9.0 would mark a suggestion applied without changing the plan), so after the first `APPLIED`
read the suggestion's plan events back from Persist; when they are missing, say approving does
not work in this environment yet and record no more.

## Example requests

- "Create a plan for our Q1 work from last month's planning meetings."
- "Draft the goals and initiatives for the new resource plan from this week's email."
- "Read last week's planning meetings and our email, and suggest status changes to our initiatives."
- "Which plans can you see? Show me the initiatives of the resource plan."
- "Try it on a small sample first and show me what it would change."
- "Apply the first two suggestions and reject the third." (records three outcomes)
- "Don't touch anything we locked." (already the rule; show which elements are locked, and
  say that locking and unlocking stay with them)
- "Also suggest new risks when someone raises one in a meeting."

## When Inference or the plan adds features

Describe only what the [Inference status table](../../guide-product-work/reference/iterations/inference.md#status)
and the live schema show. When either adds a feature that changes how a planner inference
is written (a new reader, a destination kind, an event type that can be applied), add it here.
