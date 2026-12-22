# Author transactional template mappings

Use a `nunjucks` mapping when one transaction renders a message template to
HTML or plain text. The caller sends the data and delivers the result; Transform only
renders. Keep batch conversions on `spark-sql`, graph and JSON transactions on
`javascript`, and property packaging on `elephant`.

Read the engine contract in
[transactional template mappings](../../build-transform-product/reference/transactional-templates.md).
Verify the deployment supports it before authoring: confirm
`POST /transform/mappings/validate` accepts `engine: "nunjucks"` and
`POST /transform/transactions` serves it. Hand missing support to Kecleon.

## One mapping per template

A mapping renders one template and knows nothing about the channel or the
language:

- **Each language is its own mapping**, on its own pair (for example
  `to: "reminder"` and `to: "reminder-es"`). The caller chooses which to call.
- **A subject is its own mapping too.** The rule has no `subject` field. A
  fixed subject belongs to the caller. A subject built from data is a second
  template mapping with plain-text output (below) that the caller runs with
  the same data, for example `to: "reminder-subject"` with the template
  `Your balance, {{ first_name }}`.

## Layout

Keep the mapping beside the pair's other mappings in its configuration
repository:

```text
transform/mappings/<mapping_id>/<version>/
  mapping.json    # engine "nunjucks", one json input, module digest
  template.njk    # the template; pinned by sha256
```

Copy an approved template from its source of truth **without reformatting
it**. Exclude the folder from any formatter, because a reformatted file has a
different sha256 and no longer matches the approval. Set `module.sha256` to the
sha256 of the `template.njk` bytes, at most 1 MiB.

In `templates-inventory`, a template's `bodies` is a JSON object in some files
and a Python-style string in others. A script that copies templates must read
both forms and write the body text unchanged.

## Rule contract (`mapping.json`)

```json
{
  "id": "account-to-reminder",
  "version": "1.0.0",
  "status": "ENABLED",
  "engine": "nunjucks",
  "from": "account",
  "to": "reminder",
  "inputs": [{ "table": "account", "format": "json" }],
  "output": { "shape": "html", "format": "html" },
  "module": { "path": "template.njk", "sha256": "<sha256 of template.njk>" }
}
```

- Set `id` to `<from>-to-<to>` (`account-to-reminder`, or
  `account-to-reminder-es` for `to: "reminder-es"`); registration rejects any
  other id ([validation rules](configuration-api.md#configuration-routes)).
- Declare exactly one `json` input, like any Transform input (`table`,
  `format`). The fields of that one JSON object are the template's variables;
  the caller sends their values with each transaction.
- Choose the output by what the result is:
  - `{ "shape": "html", "format": "html" }` for HTML, such as an email body.
    Values are HTML-escaped; the response holds `html`.
  - `{ "shape": "text", "format": "text" }` for plain text, such as a subject
    line or SMS text. Values are printed as they are; the response holds
    `text`.
- Write formats in the template, as arguments to Transform's filters (below).
  The rule has no `filters` block.
- Do not declare `subject`, `filters` or `checks`; the rule rejects them.

## Format values with Transform's filters

Transform has generic filters, the same for every mapping. The template passes
the currency, locale and pattern it wants, so the business choice stays in the
template and nothing is assumed about a country or language. Give the
locale every time, except in the Jigglypuff short forms below:

| Filter | Example | Prints |
| --- | --- | --- |
| `currency(code, locale)` | `{{ balance \| currency("USD", "en-US") }}` | `$1,234.50` |
| `currency(code, locale)` | `{{ total \| currency("EUR", "de-DE") }}` | `1.234,50 €` |
| `number(locale, [min decimals], [max decimals])` | `{{ offer \| number("en-US", 2, 2) }}` | `1,102.50` |
| `percent(locale, [decimals])` | `{{ savings \| percent("en-US") }}` with `42` | `42%` |
| `date(pattern, locale)` | `{{ due \| date("MM/DD/YYYY", "en-US") }}` | `12/31/2026` |
| `date(pattern, locale)` | `{{ due \| date("D [de] MMMM [de] YYYY", "es-ES") }}` | `31 de diciembre de 2026` |
| `default(value)` | `{{ contact_name \| default("our team") }}` | `our team` when missing, `null` or `""` |

- Write arguments as quoted text or numbers, never variables. Registration
  checks them and rejects a template with an unknown filter or an invalid
  argument, naming it, for example `currency(currency code, locale) needs its
  locale`.
- Date patterns use `YYYY`, `MMMM` (month name in the locale), `MMM`, `MM`,
  `M`, `DD`, `D`, with literal text in `[...]`. Dates are read in UTC.
- `percent` takes points: send `42` for 42%.
- Send numbers or plain numeric text (`"1234.5"`). Text already
  formatted in the filter's own locale and currency, such as `"$1,234.50"` for
  `currency("USD", "en-US")`, works too. Text with two readings, such as
  `"1.234"` in German, fails, so prefer numbers.
- Choose the money locale by the format you want, not the template's language:
  in a Spanish template `currency("USD", "es-ES")` prints `1234,50 US$`, so use
  `currency("USD", "en-US")` to print `$1,234.50`.

A template written for Jigglypuff registers and renders as it is when it
formats values with Jigglypuff's filters; do not migrate them. The output
differs in one case: a missing date prints blank in Jigglypuff and fails here
([below](#write-or-adapt-the-template)). Its exact calls are short forms of
the filters above:

| Jigglypuff call | Same as |
| --- | --- |
| `usd` | `currency("USD", "en-US")` |
| `percent` | `percent("en-US")` |
| `date('MM/DD/YYYY')`, `date('DD/MM/YYYY')` | the same pattern with `"en-US"` (numbers only, so the locale changes nothing) |
| `date` | `date("MM/DD/YYYY", "en-US")` |
| `date('D [de] MMMM [de] YYYY')` | the same pattern with `"es-ES"` |

Any other pattern needs its locale. Use the full filters for another currency,
language or number of decimals.

Two things some Jigglypuff SMS templates rely on are not filters, so check for
them before registering. Have the template's owner make the edit at its source;
`usd` works in Jigglypuff too, so the edited template renders in both:

| In the template | In Transform | Edit |
| --- | --- | --- |
| `${{ balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }}` | rejected at registration: it calls a function | `{{ balance \| usd }}`, without the `$` in front; prints the same for a number |
| `${{ settlement_offer_amount }}`, printed without a filter | prints the value as sent (`$1234.5`); for SMS, Jigglypuff first rounds this one field to two decimals (`$1234.50`) | `{{ settlement_offer_amount \| usd }}`; also adds the thousands comma (`$1,234.50`) |

## Write or adapt the template

The template is ordinary Nunjucks:

- Print values with `{{ name }}`. With `html` output values are HTML-escaped
  (`A&B` prints as `A&amp;B`); with `text` output they print as they are.
- Format values with Transform's filters
  (`{{ balance | currency("USD", "en-US") }}`,
  `{{ due_date | date("MM/DD/YYYY", "en-US") }}`), and Nunjucks' own generic
  ones (`upper`, `trim`, …).
- Use `{{ contact_name | default('our team') }}` for a value that may be
  missing; it also fills `null` and `""`.
- Wrap optional sections in `{% if field %}…{% endif %}`.
- Do not call functions (`{{ x() }}`), use computed lookups (`{{ a[b] }}`),
  touch `__proto__`, `constructor` or `prototype`, or load other templates
  (`include`, `import`, `extends`). Registration rejects them.

Every variable printed outside an `if`, a loop or `default` is **required**: if
the caller does not provide it, the transaction fails and names it instead of
printing a blank; `null` counts as missing. Dates are no exception, even
inside `| date(...)`. Jigglypuff prints a blank date there, so check such
templates for dates that are really optional and wrap them in `{% if %}`.

A variable used only in an `if` test is never required: when it is missing,
the section is silently left out, for example a licence line shown only
`{% if state == "CA" %}`. Transform cannot tell that from an intended absence,
so the caller checks, before rendering, that every field the template uses,
including those its `if` tests read, is present when the business needs it,
and rejects the row with its own reason otherwise.

## Test before registering

- Use templates and data of your own in tests and examples; never a client's
  templates, names or data.
- Render the committed `template.njk` with fixture data covering all fields,
  optional sections off and on, HTML special characters (`&`, `<`, quotes) and
  amount edge cases. Write the expected values independently of the output:
  formatted amounts and dates.
- When the template came from Jigglypuff, render the same data through
  Jigglypuff's renderer (with its own `usd` and `date`) and require
  byte-for-byte equal HTML. Report any
  difference to the owner instead of editing either side.
- Remove each required field in turn and confirm the error names it, for
  example `The template is missing required values: account_number`.
- Check the template against the caller's data contract, such as the output
  contract of the query that feeds the flow: every variable printed outside
  `if`, loops and `default` must be required there. A field the contract
  marks optional but the template always prints fails the transaction
  whenever it is absent; have the owner fix the contract or the template.
- For SMS text, Transform does not count segments (GSM-7: 160 characters
  alone, 153 per part; UCS-2: 70 and 67). The kit has no shared counter, so a
  test that checks length carries its own. A shared one belongs with the SMS
  template contract ([manage-channel-templates](../../manage-channel-templates/SKILL.md)),
  not in Transform, which knows no channel.

## Register and run

Validate, register and read back as for other module mappings. The body is
`{ rule, module: { "template.njk": "<source>" } }`; with the helper, run
`transform_api.py validate`, then `register`, then `get --root`. Versions are
immutable; publish every change as a new version. Each DEV write keeps its
approval card.

`nunjucks`, `javascript` and `elephant` share `POST /transform/transactions`
for a pair, and only one transactional version serves at a time. With more than
one registered, transactions return `409 AmbiguousMapping` until you register
the version to serve with `"activate": true` (`register --activate`). Roll back
by registering the earlier version again with identical content and
`"activate": true`. An SSM `activeVersions` pin, when present, wins; do not
read or edit it yourself.

Run one DEV transaction with `transform_api.py transaction`, or with `curl` as
in [JavaScript mapping authoring](javascript-mappings.md#register-and-run),
using a body like:

```json
{
  "contractVersion": 3,
  "from": "account",
  "to": "reminder",
  "transaction_id": "<unique-id>",
  "inputs": {
    "account": { "value": { "first_name": "Ana", "balance": 1234.5, "due_date": "2026-12-31" } }
  }
}
```

Expect `200 { transaction_id, mapping, html, durationMs }`, or `text` in place
of `html` for a plain-text mapping. Check the `mapping` digest, compare the
output with the fixture's expected values, and replay the same
`transaction_id` to get the stored result.

| Response | Meaning | Fix |
| --- | --- | --- |
| `400 ValidationError` at registration | broken or unsafe template, an unknown filter or invalid filter argument, or an unknown rule field | fix `template.njk` (through its owner) or `mapping.json` |
| `400 InvalidInput` | the input is not a JSON object | send the fields as one object |
| `422 MappingFailed` | missing data, or a filter rejected a value | send the named fields, or fix the value |
| `422 MappingTimeout` / `MappingMemoryExceeded` | the template does too much work | simplify the loops; if a real template needs more, hand the limits to Kecleon |
| `422 InvalidMappingOutput` | the output is over the response limit | shrink the template or its data |

Sending the message is the caller's step, for example a System flow through
Connect. Do not add delivery to the mapping.
