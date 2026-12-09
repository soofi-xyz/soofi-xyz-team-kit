# Planner inferences

A planner inference reads a source (meetings, email) and suggests changes to a delivery plan
held in Persist. Inference only writes suggestions (assertions); it never writes the plan.
Whoever applies a suggestion writes the plan's events. Follow
[the walkthrough](../SKILL.md#walk-a-new-person-through-it) with the person, and this page
for the plan side.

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
  `HUMAN_EDIT` (a person in the planning app), `AGENT_AUTO` (an agent) or `APP_AUTO` (the
  planning app itself). It is required on the plan-map and month streams and optional on
  `planning_plan_event` and `planning_initiative_event`, whose older events have none.

## Configure the plan as the destination

- **Read it from Persist.** Use `destination.persist.items`: one row per element the
  suggestions may change, with the element's identifier as `destination.id` and the current
  values the prompt needs (name, status, rank, links), each as of `{{window.to}}`
  (`effective_at` at or before it). Read one plan and its elements only; show the row count.
- **Leave locked elements out of the items.** Inference refuses a suggestion whose
  destination is not an item, so a locked element cannot get one. Say which elements you
  left out and why.
- **Destination kinds: a temporary gap.** Inference and the assertion records know only
  `TASK` and `PROJECT` today. [prismteam-ai/model#124](https://github.com/prismteam-ai/model/pull/124)
  (open, not released) adds `PLAN` (`<system>:plan/<plan_key>`) and `PLAN_ELEMENT`
  (`<system>:plan/<plan_key>/<kind>/<key>`) destinations and `assertion_derived_from_work_task`
  evidence edges. Until it is released and Inference's `destination.kinds` accepts those
  kinds (check the status table and `schemas/inference-configuration.schema.json`), a test
  configuration may stand in with `TASK` for a plan element (`"identifier": "{{id}}"`,
  `targets: "items"`) and `PROJECT` for the plan as the scope's container
  (`containers: ["<plan_key>"]`, `"identifier": "{{system}}:plan/{{id}}"`,
  `targets: "containers"`). This is not the pattern to keep: tell the person it is
  temporary, keep it out of anything shipped as final, and move the configuration to
  `PLAN` and `PLAN_ELEMENT` in a new version once they exist. Missing support goes to
  `beheeyem` (Inference) and `jirachi` (the Model `inference` extension).
- **Scope.** One scope per plan, such as
  `"resource-plan": { "identifier": "planning:SOC:plan/resource-plan", "system": "SOC", … }`.

## Suggestion kinds for a plan

Make each assertion type one plan event someone could write: name it after the change
(`change_initiative_status`, `link_initiative_to_outcome`, `add_risk`), say in its
description which `planning_<kind>_event` type it becomes, and give its schema the element
identifier (or the plan, for an add), the new values that event type names, `replaces` for
an edit, `evidence` and an optional `confidence`. Keep one element per suggestion. Start with
two or three kinds the person cares about and add more as they ask.

Never write an assertion type that locks or unlocks an element (a `LOCK_CHANGED` event),
even when the person asks for one: only a person locks or unlocks, in the planning app. Say
so, and offer suggestions about the element's content instead; once they unlock it, the
held-back change can be suggested and applied.

## Approving suggestions

No flow applies plan suggestions yet (`prismteam-ai/inference-apply` applies Asana ones);
applying them is a separate Inference piece of work, not configuration. Show
the person each suggestion with its evidence; they make the change they accept in the
planning app (`prismteam-ai/planning-app`), which writes it as a `HUMAN_EDIT` event. Until an
applier records outcomes, later runs see these suggestions as open, not decided: say so.

## Example requests

- "Read last week's planning meetings and suggest status changes to our initiatives."
- "Which plans can you see? Show me the initiatives of the resource plan."
- "Don't touch anything we locked." (already the rule; show which elements are locked, and
  say that locking and unlocking stay with them)
- "Also suggest new risks when someone raises one in a meeting."
- "Also read our email." (see [Sources you can read](../SKILL.md#sources-you-can-read))

## When Inference or the plan adds features

Describe only what the [Inference status table](../../guide-product-work/reference/iterations/inference.md#status)
and the live schema show. When either adds a feature that changes how a planner inference
is written (a new destination kind, a reader, a limit, a link from a plan event to the
suggestion behind it), add it here.
