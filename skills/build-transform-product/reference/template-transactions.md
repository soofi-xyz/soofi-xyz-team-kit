# Template transactions

Implement a stateless template render on `POST /transform/transactions`: the
caller sends **the template and its parameters in each request**, Transform
renders them and returns HTML or plain text. Transform stores no template,
registers nothing per template and knows nothing about the channel, language,
campaign or business a template serves. Whoever owns the templates (a template
inventory, a send configuration, a System flow) keeps them and passes them in.

This replaces [registered template mappings](transactional-templates.md) for
new callers. Keep `engine: "nunjucks"` mappings working for the callers that
already use them; add nothing new to them. Keep `spark-sql`, `javascript` and
`elephant` unchanged.

Use this as an implementation requirement, not evidence of a deployed API.
Kecleon builds the capability; Silvally uses it from configurations once the
deployed capability is verified.

## Request

`template` and `parameters` are separate containers, never flattened into one
object:

```json
{
  "contractVersion": 4,
  "template": {
    "engine": "nunjucks",
    "output": "html",
    "source": "<p>Hello {{ first_name }}, you owe {{ balance | currency(\"USD\", \"en-US\") }}.</p>"
  },
  "parameters": { "first_name": "Ann", "balance": 1234.5 },
  "transaction_id": "optional-caller-id"
}
```

- `contractVersion: 4` selects this route; `3` stays the registered-mapping
  request. Parse the body as a union discriminated by `contractVersion`.
- `template` is strict:
  - `engine` is `"nunjucks"`, the only engine for now. Keep it a field so
    another template language can be added without a new contract.
  - `output` is `"html"` (values HTML-escaped) or `"text"` (values printed as
    they are, for a subject line or SMS text).
  - `source` is the template text, used byte-for-byte.
  - Reject unknown fields, including `subject`, `filters`, `checks`, `from`,
    `to` and `inputs`.
- `parameters` is a JSON object; its fields are the template's variables
  (`{{ first_name }}`). A body of any other shape is `400 ValidationError`, as
  for other requests. There is no
  `s3Uri` form: a template and its parameters fit one request.
- The whole request body is at most **4 MiB**, below the 5 MiB synchronous
  payload limit, so the envelope and an error always fit. Larger is
  `413 PayloadTooLarge`.
- `transaction_id` follows the other transactional engines: the same id and
  the same `template` and `parameters` (canonical JSON) replay the stored
  response; the same id with different content is `409`.

## Response

| Output | Result |
| --- | --- |
| `html` | `200 { transaction_id, template: { engine, output, sha256 }, html, durationMs }` |
| `text` | `200 { transaction_id, template: { engine, output, sha256 }, text, durationMs }` |

`sha256` is the digest of `template.source` bytes, so a caller can record which
template produced a message without Transform keeping it.

## Checks on every request

A template is checked in the request that brings it, never ahead of time.
Before rendering, compile `source` without rendering it and reject:

- syntax errors;
- function calls (`{{ x() }}`), computed lookups (`{{ a[b] }}`) and
  `__proto__`, `constructor` or `prototype`;
- template loading (`include`, `import`, `extends`);
- unknown filters, and Transform filter arguments that are not quoted text or
  numbers or do not make a valid format.

Run the checks in the render worker, under its time and memory limits, never
on the Lambda's main thread: a request can carry almost 4 MiB of template, and
a deeply nested one overflows the parser's stack (report it as
`The template is nested too deeply`). A check that runs out of time is
`422 MappingTimeout`.

Each is `400 InvalidTemplate` with a message that names the problem, for
example `Template is not valid: unknown filter 'eur'`. Never echo parameter
values in an error.

Remember checked templates in the warm Lambda by `sha256` (bounded, least
recently used), so a send that renders one template many times checks it
once. Keep the safety and filter checks before each render. The memory is an
optimisation only: a cold Lambda behaves the same.

## Rendering, filters and limits

Exactly as [registered template mappings](transactional-templates.md#rendering):
Nunjucks 3.2.4 the way Jigglypuff renders, `autoescape` by `output`,
`throwOnUndefined`, no loaders, Jigglypuff's `default`, Transform's generic
`currency`, `number`, `percent` and `date` filters with Jigglypuff's short
forms, the missing-value message, and the worker thread with its time, memory
and output limits. Share one implementation between both routes; do not fork
the renderer.

Errors after the checks, each `422` and never with parameter values:

| Error | When |
| --- | --- |
| `MappingTimeout` | the render ran past its time limit |
| `MappingMemoryExceeded` | the render ran past its memory limit |
| `InvalidMappingOutput` | the output is larger than the response limit |
| `MappingFailed` | a filter rejects a value, or data is missing (named) |

## Logging and storage

- Log the template `sha256`, its size, the parameter count and the durations;
  never the template source or parameter values.
- Replay storage keeps the response and the request digest, as for the other
  transactional engines.

## API specification

Publish the `contractVersion: 4` request, both responses and every error in the
API specification next to the registered engines, with an example of each
output.

## Acceptance

Use templates and data of your own in fixtures; never a client's templates,
names or data.

- Request: valid `html` and `text`, `contractVersion` 3 still served, flattened
  body (variables beside `template`) rejected as `400 ValidationError`, unknown `template` field,
  unknown engine, unknown output, non-object `parameters`, body over 4 MiB,
  identical replay and changed-content `409`.
- Checks: each unsafe expression, `include`/`import`/`extends`, a syntax error,
  a template nested too deeply, an unknown filter and each invalid filter
  argument, all as `400 InvalidTemplate`; a template of several MiB checked
  under a short time limit ends as `MappingTimeout`.
- Rendering: the cases of [registered template mappings](transactional-templates.md#acceptance),
  run through this route with the same expected bytes.
- Memory: the same template twice is checked once; a template that failed is
  checked again in the next request.
- Parity: a template taken from Jigglypuff renders byte-for-byte the same HTML
  as Jigglypuff's renderer on the same data. Run this outside the repository's
  fixtures.
- Live: run one DEV transaction per output, inspect the returned `html` or
  `text`, the Lambda log (digest, no source or values) and durations, and
  replay the same `transaction_id`. Report local, synthesis and deployed
  evidence separately.
