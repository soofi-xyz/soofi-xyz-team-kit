# Planning Fields: Operate And Diagnose

Kirlia keeps each story's planning fields complete for every company that has a valid
planning config. The detailed guide is `AGENTS.md` and the README section "Planning fields on
stories" in `soofi-xyz/kirlia-agent`; read them before changing anything. This page is the
operating summary.

## What Kirlia Does

| When | What Kirlia does |
|---|---|
| A story is created, added to a board or converted to a story type, or a person changes the kind-of-work field | Fills the empty dropdowns that kind needs from the board's own choices and gives the creator one "Review story fields set by Kirlia" task, due that day |
| Nothing can be chosen from the story text | Gives the creator one "Update the story and set its planning fields" task; nothing is guessed |
| A Builder is set and Points is empty | Gives the Builder one "Fill in Points" task. If the Builder changes while Points is still empty, the task moves to the new Builder, due that day, and is reopened if it was completed |
| The story status becomes the config's `startedStatus` | Comments once with what is missing; the status is never changed |
| A check sets a value or creates a task | One summary comment |
| Any check | Keeps direct subtasks in order: open without a due date, open by due date, then completed |
| `@Kirlia set <field> to <value>` from the creator or Builder | Writes that one field and replies with the old and new value |
| `@Kirlia check story fields` | Comments with the gaps and suggestions |

Rules that always apply: only top-level tasks of the configured story types; only fields the
board has, matched by name; a field anyone has set or cleared is never filled again (only an
explicit `set` replaces it); no task or comment is repeated for the same gap; stories in
`skipStatuses` are left alone; older stories are left alone until a person changes the
kind-of-work field (or the Builder, for Points).

## Where Things Live

| Where | What |
|---|---|
| Operator's `planning-config.json` (not in Git) | The company's setup: story types, field names, kinds of work and their boards, statuses, `startedStatus`, `skipStatuses`, checks on or off, optional story template |
| `story_agent_orgs.planning_config` | The loaded copy Kirlia reads, per workspace. Schema: `src/lib/story-agent/planning-config.ts`; example: `config/planning-config.example.json` |
| Asana fields, dropdown choices, board descriptions | Field definitions and every choice (each with its `[planner id]`), and the process answers Kirlia gives. Kirlia never creates fields or choices |
| `story_agent_field_boards` | Per board: the queue of tasks still to check, the events sync token, when it last had its turn |
| `story_agent_field_reviews` | Per story: the kind of work last filled (`reviewed_purpose`), what was set (`filled`), the review, update-the-story and Points tasks, the last comment, `failures` and `failure_state` |

## When It Runs

- Field check cron `GET /api/asana/webhooks/story-agent/fields` (needs `CRON_SECRET`), every
  15 minutes. A story a person edited in the last 10 minutes waits for a later run, so expect
  Kirlia 10 to 25 minutes after the last edit.
- At once, with no quiet period, when Kirlia is @mentioned on a story, the story is assigned to
  her, or she creates it through `create_story`.
- The sweep adds the `task changed: assignee` webhook filter to existing webhooks; check
  `webhookFiltersUpdated` in its result.

## Load, Show Or Clear A Company Config

`set` and `clear` show the difference and write only with `--yes`. They need `DATABASE_URL` for
the target environment; never print it.

```bash
WORKSPACE_GID="<the company's Asana workspace gid>"
CONFIG_FILE="$HOME/planning-config.json"
npm run planning:config -- validate "$CONFIG_FILE"
npm run planning:config -- show --workspace "$WORKSPACE_GID"
npm run planning:config -- set --workspace "$WORKSPACE_GID" "$CONFIG_FILE"
npm run planning:config -- set --workspace "$WORKSPACE_GID" "$CONFIG_FILE" --yes
```

**Rollback:** `npm run planning:config -- clear --workspace "$WORKSPACE_GID" --yes` stops every
planning check for that company at once. With no config, or one that fails validation (logged),
no planning check runs: no fields, tasks, comments or sorting. Grooming, tasking and questions
work as usual.

## Set Up A New Company

In Asana:

1. Add a story task type with statuses, including the one that means work has started.
2. Add the fields: a dropdown for the kind of work, one for the system, one for each extra thing
   a kind needs (such as Initiative or Retirement), a people field for the Builder and a number
   field for Points. Names are the company's own; use only what it needs.
3. Fill the dropdowns with the company's systems and initiatives, each with its planner ID in
   brackets.
4. Create the boards that hold each kind of work and make Kirlia an editor on them.

In Kirlia:

1. An operator connects Kirlia to the workspace (bot user and keys; see "Onboard A New Org
   Identity" in `SKILL.md`).
2. Copy `config/planning-config.example.json` and fill in the task types, field names, kinds of
   work, board gids and statuses.
3. Validate, preview with `set`, then write with `set --yes`.
4. Call `/fields` once and check that `boards` is above 0; comment `@Kirlia check story fields`
   on a story to see the gaps.

Change config, not code, for one company's boards, fields, kinds of work or statuses. Code holds
only what is the same for everyone: the 15-minute check and 10 quiet minutes, task names and
comment wording, the subtask order rule, the `set` and `check story fields` phrases, and the
three-part story structure.

## Diagnose A Story That Was Not Filled, Tasked Or Commented

Check, in order:

1. **Config.** `planning:config show` for the story's workspace. No config, or an invalid one,
   means no planning checks at all.
2. **Story type and level.** The task's custom type is in `storyTypes` and it is a top-level
   task, not a subtask.
3. **Status.** A status in `skipStatuses` gets nothing except an explicit `@Kirlia set`.
4. **Older story.** Stories that existed before release are left alone until a person changes the
   kind-of-work field (or the Builder, for Points). Changes made by an Asana rule do not count.
5. **Already set or cleared.** A field anyone has set or cleared is never filled again.
6. **Board and field.** The board has the field (matched by name), and for the kind of work the
   config lists that board, or the model chose one.
7. **Quiet period.** The story was edited in the last 10 minutes; a mention acts at once.
8. **The ledger row.** `story_agent_field_reviews` for the task gid: `filled`, the task gids,
   `failures` and `failure_state`. A permission or plan refusal stops that step until the
   kind of work or status changes; other errors stop after 5 attempts. A failed step is retried
   by later runs.
9. **The board queue.** `story_agent_field_boards.queue` for the project gid still lists the task:
   it is waiting its turn.

Nothing could be chosen: the creator has an "Update the story and set its planning fields" task.
Nothing follows it up; a person changing the kind of work starts a fresh fill.

## Cautions

- The summary comment is visible to everyone on the story, including customers on shared boards.
- Bulk-adding or bulk-editing old stories counts as a change and can create one review task each.
- Turn off any Asana rule that fills the same field as Kirlia.
- Never print or commit `DATABASE_URL`, PATs, `ENCRYPTION_KEY` or `CRON_SECRET`.
