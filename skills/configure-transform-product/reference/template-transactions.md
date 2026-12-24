# Render templates with template transactions

Use a template transaction when a configuration renders a message template to
HTML or plain text. The configuration sends the template and its parameters in
each request; Transform renders and keeps nothing. Register **no** mapping per
template, and keep templates out of Transform configurations.

Read the engine contract in
[template transactions](../../build-transform-product/reference/template-transactions.md).
Verify the deployment supports it before relying on it: one DEV request with
`contractVersion: 4` returns `200` with `html`. A `400` naming
`contractVersion` means the deployment does not have it yet; hand that to
Kecleon. Do not fall back to [registered template mappings](template-mappings.md)
for new work.

## Where templates live

The template's owner keeps it: a template inventory repository, or the send
configuration that uses it. The configuration that sends reads the template
source from there, together with any graph query it needs, and passes both
containers to Transform. Transform never reads an inventory, a bundle or a
catalog.

- Each language is its own template; the caller picks which one to send.
- A subject built from data is its own template with `output: "text"`,
  rendered with the same parameters.

## Request

```json
{
  "contractVersion": 4,
  "template": {
    "engine": "nunjucks",
    "output": "html",
    "source": "<the template, byte-for-byte>"
  },
  "parameters": { "first_name": "Ana", "balance": 1234.5, "due_date": "2026-12-31" },
  "transaction_id": "<unique-id>"
}
```

- Keep `template` and `parameters` as separate containers; never put variables
  beside `engine` or `source`.
- Pass the template source byte-for-byte as approved; never reformat it.
- `parameters` is one JSON object of the template's variables. Build it from
  data (for example a Persist query result); never write values by hand into a
  configuration.
- The body is at most 4 MiB.

Expect `200 { transaction_id, template: { engine, output, sha256 }, html, durationMs }`,
or `text` for `output: "text"`. Record `template.sha256` with the message when
the caller needs to prove which template it sent.

## Template rules

Templates follow the same rules as [registered template mappings](template-mappings.md#write-or-adapt-the-template):
`{{ }}`, `{% if %}`/`{% for %}`, `{% set %}`, Nunjucks' own filters and
Transform's `currency`, `number`, `percent` and `date` with the currency,
locale and pattern written in the template; Jigglypuff's `usd`, `percent` and
`date` work as they are. No function calls, computed lookups or
`include`/`import`/`extends`. Every value printed outside `if`, loops or
`default` is required, and a missing date fails.

## Errors

| Status | Error | Fix |
| --- | --- | --- |
| `400` | `ValidationError` | the body shape: containers, `parameters` not an object |
| `400` | `InvalidTemplate` | the template, at its owner |
| `413` | `PayloadTooLarge` | the body is over 4 MiB |
| `409` | conflict | a reused `transaction_id` with different content |
| `422` | `MappingFailed` | missing or invalid data, named in the message |
| `422` | `MappingTimeout`, `MappingMemoryExceeded`, `InvalidMappingOutput` | the template's size or loops; route engine limits to Kecleon |

## Test

Test with templates and data of your own (never a client's) and independent
expectations: amounts, dates, escaping, optional sections and each missing
required field named in the error. For a template taken from Jigglypuff,
require byte-for-byte equal HTML from Jigglypuff's renderer on the same data,
and report any difference to the owner instead of editing either side. Run one
DEV request per output and replay the same `transaction_id`.
