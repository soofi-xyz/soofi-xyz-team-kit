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

Pin the template's metadata at one commit (identifier, path, commit, `active`,
query) and how to render it, as exactly one of:

- `mappings`: the registered Transform mapping per language, for a render that
  runs a registered mapping;
- `bodies`: the template text per language, byte for byte, for a render that
  passes the template in the request (Transform `contractVersion: 4`).

Enforce "exactly one" in the definition's schema and pass the pin to the render
unchanged; never translate one form into the other in the template:

```json
"oneOf": [{ "required": ["mappings"] }, { "required": ["bodies"] }]
```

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

## One message, two vertices

Today the SMS render writes one `text_message` vertex (PENDING, with template,
campaign and short-URL edges) and the Quiq-to-graph mapping writes another
(the Quiq status and message id, no template edge), both with the same
`interaction_identifier`. A lookup that needs both, such as "this debt already
got this template", groups the debt's messages by `interaction_identifier`
instead of expecting both edges on one vertex:

```groovy
g.V().has('debt', 'debt_identifier', '<debt>').out('debt_has_text_message')
  .group().by('interaction_identifier').unfold()
  .where(select(values).unfold().out('text_message_rendered_from_template').has('template_identifier', '<template>'))
  .where(select(values).unfold().outE('text_message_status_changed').has('provider', 'QUIQ'))
  .limit(1).select(keys)
```

Whenever a flow chains two leaves that write the same vertex label, count the
vertices per business key in the mock proof, and test lookups that span both
with ids from a rerun. Route the identity mismatch to `silvally` (the mappings)
and `unown` (the Lexicon).

## MMS

An MMS template has an asset id per language, and the render's send list
carries each line's `asset_id`. Send it as Quiq's one asset,
`"assets": [{ "assetId": "<asset_id>" }]`; `"assets": []` sends the message as
an SMS without the picture. Test one SMS and one MMS template.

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
