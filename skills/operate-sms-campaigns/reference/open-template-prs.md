# Open template PRs (blocking gate)

Repository: `Spring-Oaks-Capital-LLC/templates-inventory`.

Only the template **body** file counts: `sms/<name>.json` (or the MMS
equivalent body path). Ignore `.query.json` and every other path. An open PR
that only touches companion queries does **not** block the campaign.

## Resolve the body path

From the operator's template ID or name, resolve the Git-backed body path on
`main` (for example `sms/reason_to_act_a_sms.json` or
`sms/SMS_Best_Cohorts.json`). Fail closed if you cannot name that path.

## List candidate open PRs

```bash
gh pr list --repo Spring-Oaks-Capital-LLC/templates-inventory --state open \
  --json number,title,url,body,files
```

Keep a PR only when `files` includes the exact body path. Drop PRs that only
change `.query.json` or other files.

Parse each kept PR body for `Asana task: <id>` (digits only).

## With Asana access

1. Read the campaign story and its subtasks.
2. Match open PRs whose `Asana task: <id>` equals the story GID or a subtask
   GID → **campaign PRs**.
3. Any other open PR that still changes the same body path → **foreign PRs**
   for the same template.
4. If either set is nonempty, **stop**. Name every PR number and URL, label
   each as campaign or foreign, and require merge or close before continuing.
   The operator cannot override this stop.

## Without Asana access

1. Keep every open PR that changes the body path.
2. If any remain, **stop**. Show each PR number, URL, and its `Asana task`
   id (or say the body had none). Ask the operator to merge or close them
   before continuing. No override.

## Passing case

When no open PR changes the body path, say the open-PR check passed and
continue to source membership / Filter.
