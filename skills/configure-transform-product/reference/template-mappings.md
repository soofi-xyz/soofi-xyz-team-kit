# Author transactional template mappings

Use a `nunjucks` mapping when one transaction renders an approved message
template, such as a SOC consumer email, to HTML with an optional subject. The
caller sends the data and delivers the result; Transform only renders. Keep
batch conversions on `spark-sql`, graph and JSON transactions on `javascript`,
and property packaging on `elephant`.

Read the engine contract in
[transactional template mappings](../../build-transform-product/reference/transactional-templates.md).
Verify the deployment supports it before authoring: confirm
`POST /transform/mappings/validate` accepts `engine: "nunjucks"` and
`POST /transform/transactions` serves it. Hand missing support to Kecleon.

## Layout

Keep the mapping beside the pair's other mappings in its configuration
repository:

```text
transform/mappings/<mapping_id>/<version>/
  mapping.json    # engine "nunjucks", one json input, optional subject, module digest
  template.njk    # the approved template, byte-for-byte; pinned by sha256
```

Copy an approved template from its source of truth (for example Jigglypuff's
template inventory) **without reformatting it**. Exclude the folder from any
formatter, because a reformatted file has a different sha256 and no longer
matches the approval. Set `module.sha256` to the sha256 of the `template.njk`
bytes, at most 1 MiB.

## Rule contract (`mapping.json`)

```json
{
  "id": "soc-debt-to-email",
  "version": "1.0.0",
  "status": "ENABLED",
  "engine": "nunjucks",
  "from": "soc-debt",
  "to": "email",
  "inputs": [{ "table": "debt", "format": "json" }],
  "subject": "Let’s find a path to resolution today.",
  "output": { "shape": "html", "format": "html" },
  "module": { "path": "template.njk", "sha256": "<sha256 of template.njk>" }
}
```

- Declare exactly one `json` input. The fields of that one JSON object are the
  template's variables.
- `subject` is optional, at most 4 KiB, and may use variables and filters
  (`"Your balance, {{ first_name }}"`). It renders as plain text. A pair
  serves one template, so register each language of a bilingual template as
  its own pair (for example `to: "email-es"`), each with its own subject.
- Do not declare `checks`; the rule rejects them.

## Write or adapt the template

The template is ordinary Nunjucks, as in Jigglypuff:

- Print values with `{{ name }}`. The body is HTML-escaped (`A&B` prints as
  `A&amp;B`); the subject is not.
- Format with the filters Transform provides:
  - `{{ balance | usd }}`: `1234.5`, `"1234.5"` or `"$1,234.50"` → `$1,234.50`.
  - `{{ due | date('MM/DD/YYYY') }}`, `date('DD/MM/YYYY')` or
    `date('D [de] MMMM [de] YYYY')` → `12/31/2026`, `31/12/2026`,
    `31 de diciembre de 2026`. Dates are read in UTC.
  - `{{ store | default('') }}` for a value that may be missing.
- Wrap optional sections in `{% if field %}…{% endif %}`.
- Do not call functions (`{{ x() }}`), use computed lookups (`{{ a[b] }}`),
  touch `__proto__`, `constructor` or `prototype`, or load other templates
  (`include`, `import`, `extends`). Registration rejects them.

Every variable printed outside an `if`, a loop or `default` is **required**: a
missing one fails the transaction instead of printing a blank. A missing date
fails even inside `| date(...)`; this is stricter than Jigglypuff, which prints
a blank date.

## Test before registering

- Render the committed `template.njk` with fixture data covering all fields,
  optional sections off and on, HTML special characters (`&`, `<`, quotes) and
  amount edge cases. Write the expected values independently of the output:
  formatted amounts, dates and the subject.
- When the template came from Jigglypuff, render the same data through
  Jigglypuff's renderer and require byte-for-byte equal HTML and subjects.
  Report any difference to the owner instead of editing either side.
- Remove each required field in turn and confirm the error names it, for
  example `The template is missing required values: client_account_number`.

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
  "from": "soc-debt",
  "to": "email",
  "transaction_id": "<unique-id>",
  "inputs": {
    "debt": { "value": { "first_name": "Ana", "balance": 1234.5, "due": "2026-12-31" } }
  }
}
```

Expect `200 { transaction_id, mapping, subject, html, durationMs }`. Check the
`mapping` digest, compare `subject` and `html` with the fixture's expected
values, and replay the same `transaction_id` to get the stored result.

| Response | Meaning | Fix |
| --- | --- | --- |
| `400 ValidationError` at registration | broken or unsafe template or subject | fix `template.njk` or `subject` |
| `400 InvalidInput` | the input is not a JSON object | send the fields as one object |
| `422 MappingFailed` | missing data, or a filter rejected a value | send the named fields, or fix the value |
| `422 MappingTimeout` / `MappingMemoryExceeded` | the template does too much work | simplify the loops; if a real template needs more, hand the limits to Kecleon |
| `422 InvalidMappingOutput` | the HTML is over the response limit | shrink the template or its data |

Sending the email is the caller's step, for example a System flow through
Connect. Do not add delivery to the mapping.
