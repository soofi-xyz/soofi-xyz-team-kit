# Open template PRs (template file gate)

Repository: `Spring-Oaks-Capital-LLC/templates-inventory`.

Either file of the campaign's template counts: the **body**
(`sms/<name>.json` or MMS equivalent) or the **query**
(`sms/<name>.query.json`). The query supplies the data shown in the message.
An open PR that changes either file for this template affects the gate.
Other paths (unrelated templates, scripts, email, etc.) do not.

Run this check **twice**:

1. **At the start** (before source membership / Filter) — warn only; never
   stop preparation.
2. **Right before starting the SMS workflow** — non-draft open PRs that
   change either file block the send (no override). Drafts never block.

## Resolve the template paths

From the operator's template ID or name, resolve both Git-backed paths on
`main` (for example `sms/reason_to_act_a_sms.json` and
`sms/reason_to_act_a_sms.query.json`). Fail closed if you cannot name the
body path. If no query file exists on `main`, only the body path applies.

## List candidate open PRs

```bash
gh pr list --repo Spring-Oaks-Capital-LLC/templates-inventory --state open \
  --json number,title,url,body,files,isDraft
```

Keep a PR when `files` includes the body path **or** the query path for this
template. Drop PRs that change neither.

Parse each kept PR body for `Asana task: <id>` (digits only).

Split kept PRs by `isDraft`:

- **Non-draft:** `isDraft` is false → open PRs that change body and/or query
  and are not drafts.
- **Draft:** `isDraft` is true → draft open PRs that change body and/or query.

## Label campaign vs foreign (Asana optional)

The start-warn / send-block rule is the same with or without Asana. Asana is
used only to label a PR as **campaign** or **foreign**:

1. With Asana access: read the campaign story and its subtasks. Match PRs
   whose `Asana task: <id>` equals the story GID or a subtask GID →
   **campaign**. Any other kept PR for this template → **foreign**.
2. Without Asana access: do not invent campaign/foreign labels; show each
   PR's `Asana task` id from the body (or say the body had none).

## Start of campaign (warn only)

Before source membership / Filter:

1. Show every kept open PR (draft and non-draft) to the operator: number,
   URL, Asana task id (or none), and which file(s) it changes (body, query,
   or both). With Asana, also label campaign or foreign.
2. **Do not stop.** Run Filter, scrubs, final build, and payload as usual.
3. Keep draft PRs for the final report.

## Before starting the SMS workflow (send gate)

After the payload is ready and the operator has approved start/send, repeat
the list/filter above for this template's body and query paths:

1. If any **non-draft** open PR remains: **do not start** the SMS workflow.
   No override. Show each blocking PR (number, URL, Asana task id, body
   and/or query; campaign/foreign when labeled). Require merge, close, or
   convert to draft.
2. The prepared audience and payload stay ready so the send can start as
   soon as those PRs are resolved. Say that in the report.
3. **Draft** open PRs never block the send. Show them again (number, URL,
   Asana task id) and list them in the final report.

## Passing case

When no open PR (draft or not) changes this template's body or query path at
either check, say the open-PR check passed.
