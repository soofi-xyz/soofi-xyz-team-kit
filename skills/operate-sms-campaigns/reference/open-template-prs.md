# Open template PRs (body gate)

Repository: `Spring-Oaks-Capital-LLC/templates-inventory`.

Only the template **body** file counts: `sms/<name>.json` (or the MMS
equivalent body path). Ignore `.query.json` and every other path. An open PR
that only touches companion queries does **not** affect this gate.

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

- **Blocking:** `isDraft` is false → non-draft open PRs that change the body.
- **Warning:** `isDraft` is true → draft open PRs that change the body.

## Label campaign vs foreign (Asana optional)

The draft vs non-draft rule is the same with or without Asana. Asana is used
only to label a PR as **campaign** or **foreign**:

1. With Asana access: read the campaign story and its subtasks. Match PRs
   whose `Asana task: <id>` equals the story GID or a subtask GID →
   **campaign**. Any other kept PR for the same body path → **foreign**.
2. Without Asana access: do not invent campaign/foreign labels; show each
   PR's `Asana task` id from the body (or say the body had none).

## Non-draft open PRs block

If any **blocking** (non-draft) PR remains:

1. **Stop.** Do not continue to source membership / Filter.
2. Show every blocking PR: number, URL, and Asana task id (or none).
3. With Asana, also label each as campaign or foreign.
4. Require merge, close, or convert to draft before continuing.
5. The operator cannot override this stop.

## Draft open PRs warn only

If any **warning** (draft) PR remains and there are no blocking PRs:

1. **Do not stop.** Continue the campaign.
2. Show every draft PR to the operator: number, URL, and Asana task id (or
   none). With Asana, also label campaign or foreign.
3. Include the same draft PR list in the final report.

## Passing case

When no open PR (draft or not) changes the body path, say the open-PR check
passed and continue to source membership / Filter.
