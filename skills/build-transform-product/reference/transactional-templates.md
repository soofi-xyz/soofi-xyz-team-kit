# Transactional template mappings

Implement `nunjucks` as a transactional Transform engine that renders **one
registered Nunjucks template to HTML per transaction**, with an optional
plain-text subject. Use it for messages whose approved wording lives in a
template, such as SOC consumer emails: the caller sends the data, Transform
returns the rendered `subject` and `html`, and the caller delivers it. Keep
`spark-sql`, `javascript` and `elephant` mappings unchanged.

Use this as an implementation requirement, not evidence of a deployed API.
Kecleon builds the capability; Silvally authors and tests template mappings
once the deployed capability is verified.

## Selection

- Select the engine through the registered mapping (`engine: "nunjucks"`) and
  `POST /transform/transactions`, never through a CDK context or build flag. The
  route serves only when transactions are enabled, as for
  [JavaScript mappings](transactional-javascript.md#selection).
- `nunjucks` is a transactional engine next to `javascript` and `elephant`: a
  pair serves **one** transactional version across all three. Resolve it as for
  the others: an SSM `activeVersions` pin, else the version most recently
  registered with `"activate": true`, else the only one; otherwise
  `409 AmbiguousMapping`. Never let the newest version win by default.
- A pair may still keep one enabled `spark-sql` mapping for batch runs.

## Mapping artifact

A version is `mapping.json` plus one template file, registered through the
existing configuration API as one immutable version:

```json
{
  "id": "soc-debt-to-email",
  "version": "1.0.0",
  "status": "ENABLED",
  "engine": "nunjucks",
  "from": "soc-debt",
  "to": "email",
  "inputs": [{ "table": "debt", "format": "json" }],
  "subject": "Your balance, {{ first_name }}",
  "output": { "shape": "html", "format": "html" },
  "module": { "path": "template.njk", "sha256": "<sha256 of template.njk bytes>" }
}
```

- `inputs` holds **exactly one** `json` input. Its object fields are the
  template's variables, so an existing template renders unchanged
  (`{{ first_name }}`, `{{ balance | usd }}`).
- `subject` is optional, at most 4 KiB, and renders as plain text.
- `output` is exactly `{ "shape": "html", "format": "html" }`.
- `module.path` is `template.njk`, at most 1 MiB.
- The rule is strict: reject unknown fields, including `checks`.
- The configuration API body is `{ rule, module: { "template.njk": "<source>" },
  activate? }`. Verify the declared sha256, then compile the template and the
  subject **without rendering them**. Reject:
  - syntax errors;
  - function calls (`{{ x() }}`), computed lookups (`{{ a[b] }}`) and
    `__proto__`, `constructor` or `prototype`;
  - template loading (`include`, `import`, `extends`).

  Report each as `400 ValidationError` naming the part, for example
  `Module 'template.njk' is not a valid template: …` or
  `rule.subject is not a valid template: …`. Preserve immutable versions,
  identical-content replay, `409` conflicts and digest read-back.
- Publish the rule, the registration body and the response in the API
  specification next to the other engines.

## Transaction route

| Body | Result |
| --- | --- |
| `{ contractVersion: 3, from, to, inputs: { <table>: { value } \| { s3Uri } }, transaction_id? }` | `200 { transaction_id, mapping: { id, version, sha256 }, subject?, html, durationMs }` |

- The input must be a JSON object; anything else is `400 InvalidInput`.
- `transaction_id` replay, payload limits, S3 input scope and the 5.5 MiB
  response limit work exactly as for the other transactional engines.
- Errors, each `422` with a message and never the input values:

  | Error | When |
  | --- | --- |
  | `MappingTimeout` | the render ran past its time limit |
  | `MappingMemoryExceeded` | the render ran past its memory limit |
  | `InvalidMappingOutput` | the subject and HTML together are larger than the response limit |
  | `MappingFailed` | the template is unsafe or broken, a filter rejects a value, or data is missing |

## Rendering

Render with Nunjucks 3.2.4 exactly as Jigglypuff renders approved templates, so
a template approved there renders the same bytes here:

- the body in an HTML environment with `autoescape: true`, the subject in a
  plain-text environment, both with `throwOnUndefined: true` and **no
  loaders** (no file access);
- the same filters:
  - `usd`: `1234.5`, `"1234.5"`, `"$1,234.50"` → `$1,234.50`; anything else
    fails;
  - `date`: `MM/DD/YYYY`, `DD/MM/YYYY` or Spanish `D [de] MMMM [de] YYYY`,
    in UTC;
  - `default`: fills `undefined`, `null` and `""`.

One deliberate difference from Jigglypuff: `date` **fails** on `undefined` or
`null` instead of printing a blank, so an email never goes out with an empty
date. An empty string still renders blank.

When data is missing, name it: `The template is missing required values:
client_account_number, last_day_to_prevent_placement`. List a variable only
when the template always prints it, meaning outside `if`, `for`, `switch` and
macros and not through `default`. Do not list a name the template sets itself
before printing it in every branch: count an `if` only with an `else`, a
`switch` only with a `default`, and an empty case as running the next one.

### Isolation and limits

QuickJS has no `Intl`, which the `usd` and Spanish `date` formats need, so
render in Node instead, inside a **worker thread** that the handler can stop:

- Keep one warm worker per memory limit. Give it `resourceLimits` from the
  runtime `memoryLimitBytes` (default 64 MiB). An out-of-memory exit is
  `MappingMemoryExceeded`.
- Time each render from the runtime `timeoutMs` (default 2 s), capped to the
  Lambda's remaining time minus the post-run reserve. On timeout, terminate the
  worker and start a fresh one for the next render.
- Check the output size inside the worker, against the response limit.
- Ignore errors from a worker that was already stopped, so a late error cannot
  stop its replacement.
- Pass only the template, the subject and the data to the worker. Safety
  comes from rejecting unsafe expressions at registration **and** again before
  each render, and from giving Nunjucks no loaders.

### Packaging

Bundle the worker as its own file, `nunjucks-worker.cjs`, next to the
transaction handler's `index.js`. Obfuscate it with the same settings as
`index.js`, and allow exactly that file, only in the transaction Lambda's asset,
in the Marketplace asset check. Load it from `LAMBDA_TASK_ROOT` in the Lambda
and from source under `tsx` in tests.

## Acceptance

- Registration: valid template and subject, digest mismatch, oversize, syntax
  error, each unsafe expression, `include`/`import`/`extends`, a second input,
  a non-`json` input, a non-`html` output, `checks`, identical replay and
  changed-content `409`.
- Rendering: filters (including `$1.005` → `$1.01`), body escaping and an
  unescaped subject, no subject, a missing variable and a missing date naming
  their fields, names set in every branch not listed, a non-object input
  (`400`).
- Limits: a nested loop over thousands of items ends as `MappingTimeout` within
  the configured time and the next render succeeds. Exceeding the remaining
  Lambda time ends as `MappingTimeout` too. Large output ends as
  `InvalidMappingOutput`.
- Parity: an approved SOC template, for example `prelegal_6a` in English and
  Spanish, renders byte-for-byte the same HTML and subject as Jigglypuff's
  renderer on the same data, including optional fields, HTML special
  characters and amount edge cases.
- Packaging: the Marketplace asset check accepts the obfuscated worker in the
  transaction asset and rejects an unobfuscated worker or one in another asset.
- Live: run one DEV transaction, inspect the returned `subject` and `html`, the
  Lambda log digest and durations, and replay the same `transaction_id`. Report
  local, synthesis and deployed evidence separately.
