# Open template PRs (body gate)

Repository: `Spring-Oaks-Capital-LLC/templates-inventory`.

Only the template **body** file counts: `sms/<name>.json` (or the MMS
equivalent body path). Ignore `.query.json` and every other path. An open PR
that only touches companion queries does **not** affect this gate.

Run this check **twice**:

1. **At the start** (before source membership / Filter) — warn only; never
   stop preparation.
2. **Right before starting the SMS workflow** — non-draft open body PRs
   block the send (no override). Drafts never block.

## Resolve the body path

From the operator's template ID or name, resolve the Git-backed body path on
`main` (for example `sms/reason_to_act_a_sms.json` or
`sms/SMS_Best_Cohorts.json`). Fail closed if you cannot name that path.

## List candidate open PRs

```bash
gh pr list --repo Spring-Oaks-Capital-LLC/templates-inventory --state open \
  --json number,title,url,body,files,isDraft
```

Keep a PR only when `files` includes the exact body path. Drop PRs that only
change `.query.json` or other files.

Parse each kept PR body for `Asana task: <id>` (digits only).

Split kept PRs by `isDraft`:

- **Non-draft:** `isDraft` is false → open PRs that change the body and are
  not drafts.
- **Draft:** `isDraft` is true → draft open PRs that change the body.

## Label campaign vs foreign (Asana optional)

The start-warn / send-block rule is the same with or without Asana. Asana is
used only to label a PR as **campaign** or **foreign**:

1. With Asana access: read the campaign story and its subtasks. Match PRs
   whose `Asana task: <id>` equals the story GID or a subtask GID →
   **campaign**. Any other kept PR for the same body path → **foreign**.
2. Without Asana access: do not invent campaign/foreign labels; show each
   PR's `Asana task` id from the body (or say the body had none).

## Start of campaign (warn only)

Before source membership / Filter:

1. Show every kept open body PR (draft and non-draft) to the operator:
   number, URL, Asana task id (or none). With Asana, also label campaign or
   foreign.
2. **Do not stop.** Run Filter, scrubs, final build, and payload as usual.
3. Keep draft PRs for the final report.

## Before starting the SMS workflow (send gate)

After the payload is ready and the operator has approved start/send, repeat
the list/filter above on the same body path:

1. If any **non-draft** open body PR remains: **do not start** the SMS
   workflow. No override. Show each blocking PR (number, URL, Asana task id;
   campaign/foreign when labeled). Require merge, close, or convert to draft.
2. The prepared audience and payload stay ready so the send can start as
   soon as those PRs are resolved. Say that in the report.
3. **Draft** open body PRs never block the send. Show them again (number,
   URL, Asana task id) and list them in the final report.

## Passing case

When no open PR (draft or not) changes the body path at either check, say
the open-PR check passed.
