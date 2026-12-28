# Send flows

Read this before configuring a System flow that sends messages to people (SMS,
MMS, email) through a render and Connect.

## One template per run

Start one run per template (per campaign and sending slot). Pass the template
pin once in the input, not per row, and refuse a row that names another
template (`TEMPLATE_NOT_APPROVED`). A run then has one render, one set of
counts and one thing to redrive.

Fail an inactive template before reading any row: make the first step a `Set`
whose `FailWhen` holds on `active`:

```json
"Template": {
  "Type": "Set",
  "Values": { "active.$": "$.input.template.active" },
  "FailWhen": [{ "Variable": "$.steps.Template.output.active", "BooleanEquals": false, "Error": "TEMPLATE_INACTIVE", "CausePath": "$.input.template.template_identifier" }],
  "Next": "Rows"
}
```

## The template pin

Pin the template from its templates inventory at one commit: its metadata
(identifier, path, commit, `active`), its query document and `bodies`, the
template text per language byte for byte:

```json
"bodies": { "english": "<template text>", "spanish": "<template text>" }
```

The render sends that text in each Transform request (`contractVersion: 4`), so
no Transform mapping is registered per template. Pass the pin to the render
unchanged. Example:
[sms-send-flow `sms-hourly-send` definition](https://github.com/prismteam-ai/sms-send-flow/blob/main/system/sms-hourly-send/definition.json).

## Refuse rows by name

Run rows as `Batch` items with `ToleratedFailurePercentage: 100`, so one row
never stops the others. Every row that is not sent ends as a failed item with
a named `Error` (UPPER_SNAKE_CASE), for example `NO_PHONE`,
`TEMPLATE_NOT_APPROVED`, `RENDER_REJECTED`, `ALREADY_SENT` or `SEND_FAILED`.
Test missing, empty and null for each required field
([values FailWhen cannot compare](failures-and-redrive.md#values-failwhen-cannot-compare)),
and read each code from the batch's failed results
([FailWhen](failures-and-redrive.md#failwhen-fail-the-step-that-decides)).

## Send each message at most once

- Before sending, look in the graph for the message's provider status, and for
  the same debt and template, and skip with `ALREADY_SENT`.
- Send with the message's id as Connect's `transaction_id`; give a dry run its
  own id per run ([human waits](human-waits.md#connect-waits-and-redrive)).
- Never resend after a timeout or 5xx: the partner may already have the
  message.

## One message, one vertex

The render writes the `text_message` vertex (PENDING, with template, campaign
and short-URL edges); the Quiq-to-graph mapping adds the Quiq status edges to
it, because it computes the same Persist vertex id
([quiq-sms-to-lexicon 1.1.0](https://github.com/Spring-Oaks-Capital-LLC/sms-transform-quiq-to-lexicon-configuration/pull/5)).
Messages answered by earlier versions have a second vertex with the same
`interaction_identifier`, so a lookup that needs both, such as "this debt
already got this template", groups the debt's messages by
`interaction_identifier` instead of expecting both edges on one vertex:

```groovy
g.V().has('debt', 'debt_identifier', '<debt>').out('debt_has_text_message')
  .group().by('interaction_identifier').unfold()
  .where(select(values).unfold().out('text_message_rendered_from_template').has('template_identifier', '<template>'))
  .where(select(values).unfold().outE('text_message_status_changed').has('provider', 'QUIQ'))
  .limit(1).select(keys)
```

Whenever a flow chains two leaves that write the same vertex label, count the
vertices per business key in the mock proof, and test lookups that span both
with ids from a rerun. Route a duplicate to `silvally`: the second writer must
compute Persist's vertex id.

## MMS

For an MMS template, the render's (Content's) batch result carries `asset_id`,
the template's asset for the language it rendered; for an SMS it is absent.
Send `"assets": [{ "assetId": "<asset_id>" }]` for an MMS and `"assets": []`
for an SMS; `[]` sends an MMS template as text without its picture. Test one
SMS and one MMS template
([sms-send-flow#19](https://github.com/prismteam-ai/sms-send-flow/pull/19)).

## Dry runs

List what each leaf does on a dry run (vertices written, messages sent, files
stored) and write the `dryRun` description from that list. A leaf without a
dry-run input still does its work on a dry run, for example a render that
writes its PENDING vertices; say so in the contract and flag the missing
option to the leaf's owner.

## Counts

Count a run's rows from its own status, as
[run progress](run-progress.md#count-a-runs-own-items) describes. Give totals
per stage (received, refused, to send, answered, not sent); each row's reason
stays in its batch's failed results.
