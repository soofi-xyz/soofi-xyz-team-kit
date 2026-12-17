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
  "filters": {
    "usd": { "type": "number", "locale": "en-US", "style": "currency", "currency": "USD" },
    "date": { "type": "date", "locale": "en-US", "pattern": "MM/DD/YYYY" }
  },
  "module": { "path": "template.njk", "sha256": "<sha256 of template.njk>" }
}
```

- Declare exactly one `json` input, like any Transform input (`table`,
  `format`). The fields of that one JSON object are the template's variables;
  the caller sends their values with each transaction.
- Choose the output by what the result is:
  - `{ "shape": "html", "format": "html" }` for HTML, such as an email body.
    Values are HTML-escaped; the response holds `html`.
  - `{ "shape": "text", "format": "text" }` for plain text, such as a subject
    line or SMS text. Values are printed as they are; the response holds
    `text`.
- Declare every format the template uses in `filters` (below). Formats are
  configuration: Transform has no built-in currency, locale or date format.
- Do not declare `subject` or `checks`; the rule rejects them.

## Declare filters

Name each filter the template uses (`{{ balance | usd }}` needs `usd`) and
say what it does. Registration rejects a template that uses an undeclared
filter. Two types exist; Transform builds them with the standard formatters,
so the locale decides separators, currency symbols and month names:

- **`number`**: `locale`, optional `style` (`decimal` or `currency`),
  `currency` (with `currency` style only), `currencyDisplay`,
  `minimumFractionDigits`, `maximumFractionDigits`, `useGrouping`, `prefix`,
  `suffix`. Send numbers or plain numeric strings (`"1234.5"`).
- **`date`**: `locale` and a default `pattern` built from `YYYY`, `MMMM`
  (month name in the locale), `MMM`, `MM`, `M`, `DD`, `D`, with literal text
  in `[...]`. The template may pass its own pattern:
  `{{ due | date('D [de] MMMM [de] YYYY') }}`. Dates are read in UTC.

Examples:

```json
"filters": {
  "usd": { "type": "number", "locale": "en-US", "style": "currency", "currency": "USD" },
  "eur": { "type": "number", "locale": "de-DE", "style": "currency", "currency": "EUR" },
  "percent": { "type": "number", "locale": "en-US", "maximumFractionDigits": 0, "suffix": "%" },
  "amount": { "type": "number", "locale": "en-US", "minimumFractionDigits": 2, "maximumFractionDigits": 2, "useGrouping": false },
  "date": { "type": "date", "locale": "es-ES", "pattern": "DD/MM/YYYY" }
}
```

`1234.5 | usd` → `$1,234.50`; `1234.5 | eur` → `1.234,50 €`; `42.4 | percent`
→ `42%`; `102.5 | amount` → `102.50`; `"2026-12-31" | date` → `31/12/2026`.

For a template taken from Jigglypuff, declare `usd` as above and `date` with
the template's locale (`en-US` for English, `es-ES` for Spanish); its
templates then render byte-for-byte the same. Do not rely on the caller's
field names in Transform: when a value must look a certain way (two decimals,
for example), format it with a declared filter or have the caller send it
formatted.

## Write or adapt the template

The template is ordinary Nunjucks:

- Print values with `{{ name }}`. With `html` output values are HTML-escaped
  (`A&B` prints as `A&amp;B`); with `text` output they print as they are.
- Format values with the filters the mapping declares
  (`{{ balance | usd }}`, `{{ due_date | date }}`), and Nunjucks' own generic
  ones (`upper`, `trim`, …).
- Use `{{ contact_name | default('our team') }}` for a value that may be
  missing; it also fills `null` and `""`.
- Wrap optional sections in `{% if field %}…{% endif %}`.
- Do not call functions (`{{ x() }}`), use computed lookups (`{{ a[b] }}`),
  touch `__proto__`, `constructor` or `prototype`, or load other templates
  (`include`, `import`, `extends`). Registration rejects them.

Every variable printed outside an `if`, a loop or `default` is **required**: if
the caller does not provide it, the transaction fails and names it instead of
printing a blank. Dates are no exception, even inside `| date(...)`. Jigglypuff
prints a blank date there, so check such templates for dates that are really
optional and wrap them in `{% if %}`.

## Test before registering

- Use templates and data of your own in tests and examples; never a client's
  templates, names or data.
- Render the committed `template.njk` with fixture data covering all fields,
  optional sections off and on, HTML special characters (`&`, `<`, quotes) and
  amount edge cases. Write the expected values independently of the output:
  formatted amounts and dates.
- When the template came from Jigglypuff, render the same data through
  Jigglypuff's renderer and require byte-for-byte equal HTML. Report any
  difference to the owner instead of editing either side.
- Remove each required field in turn and confirm the error names it, for
  example `The template is missing required values: account_number`.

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
| `400 ValidationError` at registration | broken or unsafe template, or an unknown rule field | fix `template.njk` or `mapping.json` |
| `400 InvalidInput` | the input is not a JSON object | send the fields as one object |
| `422 MappingFailed` | missing data, or a filter rejected a value | send the named fields, or fix the value |
| `422 MappingTimeout` / `MappingMemoryExceeded` | the template does too much work | simplify the loops; if a real template needs more, hand the limits to Kecleon |
| `422 InvalidMappingOutput` | the output is over the response limit | shrink the template or its data |

Sending the message is the caller's step, for example a System flow through
Connect. Do not add delivery to the mapping.
