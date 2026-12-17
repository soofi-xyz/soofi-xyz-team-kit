# Transactional template mappings

Implement `nunjucks` as a transactional Transform engine that renders **one
registered Nunjucks template per transaction**, to HTML or to plain text. The
caller sends the data, Transform returns the rendered `html` or `text`, and the
caller delivers it. Keep
`spark-sql`, `javascript` and `elephant` mappings unchanged.

Transform knows nothing about the channel or the language. The rule has no
email fields such as a subject: when a caller needs a subject built from data,
that is its own mapping with plain-text output. Each language of a message is
its own mapping too.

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
  "module": { "path": "template.njk", "sha256": "<sha256 of template.njk bytes>" }
}
```

- `inputs` holds **exactly one** `json` input, declared like every other
  Transform input (`table`, `format`). Its object fields are the template's
  variables, so an existing template renders unchanged (`{{ first_name }}`,
  `{{ balance | usd }}`) once its mapping declares the filters it uses.
- `filters` declares the template's formats by name. Formats are
  configuration, never code in the engine: the engine holds no currency,
  locale, date format or field name. See [Filters](#filters).
- `output` is `{ "shape": "html", "format": "html" }` (values HTML-escaped) or
  `{ "shape": "text", "format": "text" }` (values printed as they are, for a
  subject line or SMS text). Validate it as a union discriminated by `shape`,
  so a mismatched pair such as `text`/`html` is rejected.
- `module.path` is `template.njk`, at most 1 MiB.
- The rule is strict: reject unknown fields, including `subject` and `checks`.
- The configuration API body is `{ rule, module: { "template.njk": "<source>" },
  activate? }`. Verify the declared sha256, then compile the template **without
  rendering it**. Reject:
  - syntax errors;
  - function calls (`{{ x() }}`), computed lookups (`{{ a[b] }}`) and
    `__proto__`, `constructor` or `prototype`;
  - template loading (`include`, `import`, `extends`).

  Report each as `400 ValidationError`, for example
  `Module 'template.njk' is not a valid template: …`. Preserve immutable
  versions, identical-content replay, `409` conflicts and digest read-back.
- Publish the rule, the registration body and the response in the API
  specification next to the other engines.

## Transaction route

| Body | Result |
| --- | --- |
| `{ contractVersion: 3, from, to, inputs: { <table>: { value } \| { s3Uri } }, transaction_id? }` | `html` output: `200 { transaction_id, mapping: { id, version, sha256 }, html, durationMs }`; `text` output: `200 { transaction_id, mapping, text, durationMs }` |

- The input must be a JSON object; anything else is `400 InvalidInput`.
- `transaction_id` replay, payload limits, S3 input scope and the 5.5 MiB
  response limit work exactly as for the other transactional engines.
- Errors, each `422` with a message and never the input values:

  | Error | When |
  | --- | --- |
  | `MappingTimeout` | the render ran past its time limit |
  | `MappingMemoryExceeded` | the render ran past its memory limit |
  | `InvalidMappingOutput` | the output is larger than the response limit |
  | `MappingFailed` | the template is unsafe or broken, a filter rejects a value, or data is missing |

## Rendering

Render with Nunjucks 3.2.4 the way Jigglypuff renders its templates, so a
template approved there renders the same bytes here:

- for `html` output an environment with `autoescape: true`, for `text` output
  one with `autoescape: false`, both with `throwOnUndefined: true` and **no
  loaders** (no file access);
- Nunjucks' own generic filters (`upper`, `trim`, `round`, …), with `default`
  also filling `null` and `""` as Jigglypuff's does;
- the mapping's declared `filters`, built from configuration (below).

A value the template needs and the caller did not provide **fails** the
transaction. A required date that is not provided fails like any other value,
where Jigglypuff prints a blank. An empty string still renders blank.

### Filters

Build each declared filter from its configuration with the standard `Intl`
formatters, whose locale data (ICU/CLDR) ships with Node; the engine itself
holds no locale or currency rules:

| `type` | Options | Accepts | Example |
| --- | --- | --- | --- |
| `number` | `locale` (BCP 47), `style` (`decimal` or `currency`), `currency` (ISO 4217, only with `currency` style), `currencyDisplay`, `minimumFractionDigits`, `maximumFractionDigits`, `useGrouping`, `prefix`, `suffix` | a number or a plain numeric string (`"1234.5"`) | `{ "type": "number", "locale": "en-US", "style": "currency", "currency": "USD" }`: `1234.5` → `$1,234.50`, `1.005` → `$1.01` |
| `date` | `locale`, `pattern` from the tokens `YYYY`, `MMMM`, `MMM`, `MM`, `M`, `DD`, `D`, with `[...]` printed as is; read in UTC | a date string or epoch milliseconds | `{ "type": "date", "locale": "es-ES", "pattern": "DD/MM/YYYY" }`: `{{ due \| date }}` → `31/12/2026`, `{{ due \| date('D [de] MMMM [de] YYYY') }}` → `31 de diciembre de 2026` |

- A template may pass a pattern to a `date` filter; the configured `pattern`
  applies when it passes none.
- Validate the configuration at registration: a valid locale, `currency` with
  and only with `currency` style, digits from 0 to 20, at most 32 filters,
  lowercase names, and no names that redeclare Nunjucks' own filters. Reject
  any other field or `type`: a mapping never supplies filter code.
- Reject at registration, and again before each render, a template that uses a
  filter the mapping does not declare.
- A missing value fails the filter; an invalid one fails with
  `Invalid number value` or `Invalid date value`.

When data is missing, name it: `The template is missing required values:
account_number, due_date`. List a variable only when the template always prints
it, meaning outside `if`, `for`, `switch` and macros and not through `default`.
Do not list a name the template sets itself before printing it in every branch:
count an `if` only with an `else`, a `switch` only with a `default`, and an
empty case as running the next one.

### Isolation and limits

QuickJS has no `Intl`, which the number and date filters need, so render
in Node instead, inside a **worker thread** that the handler can stop:

- Keep one warm worker per memory limit. Give it `resourceLimits` from the
  runtime `memoryLimitBytes` (default 64 MiB). An out-of-memory exit is
  `MappingMemoryExceeded`.
- Time each render from the runtime `timeoutMs` (default 2 s), capped to the
  Lambda's remaining time minus the post-run reserve. On timeout, terminate the
  worker and start a fresh one for the next render.
- Check the output size inside the worker, against the response limit.
- Ignore errors from a worker that was already stopped, so a late error cannot
  stop its replacement.
- Pass only the template and the data to the worker. Safety comes from
  rejecting unsafe expressions at registration **and** again before each
  render, and from giving Nunjucks no loaders.

### Packaging

Bundle the worker as its own file, `nunjucks-worker.cjs`, next to the
transaction handler's `index.js`. Obfuscate it with the same settings as
`index.js`, and allow exactly that file, only in the transaction Lambda's asset,
in the Marketplace asset check. Load it from `LAMBDA_TASK_ROOT` in the Lambda
and from source under `tsx` in tests.

## Acceptance

Use templates and data of your own in fixtures; never a client's templates,
names or data.

- Registration: valid template, digest mismatch, oversize, syntax error, each
  unsafe expression, `include`/`import`/`extends`, a second input, a non-`json`
  input, a `json` output, a mismatched `text`/`html` output, `subject` or
  `checks` in the rule, identical
  replay and changed-content `409`.
- Filters: currency, plain-number, percent-with-suffix and date filters built
  only from configuration (for example `de-DE`/`EUR` → `1.234,50 €`), an
  undeclared filter, a redeclared Nunjucks filter, and invalid configuration
  (unknown locale, currency without currency style, an unknown field or type).
- Rendering: declared filters (including `$1.005` → `$1.01`), HTML escaping for `html`
  and none for `text` (`Tom & Jerry` stays as is), a missing
  variable and a missing date naming their fields, names set in every branch
  not listed, optional sections, a non-object input (`400`), and a second
  language as a separate template.
- Limits: a nested loop over thousands of items ends as `MappingTimeout` within
  the configured time and the next render succeeds. Exceeding the remaining
  Lambda time ends as `MappingTimeout` too. Large output ends as
  `InvalidMappingOutput`.
- Parity: a template taken from Jigglypuff renders byte-for-byte the same HTML
  as Jigglypuff's renderer on the same data, including optional fields, HTML
  special characters and amount edge cases. Run this outside the repository's
  fixtures.
- Packaging: the Marketplace asset check accepts the obfuscated worker in the
  transaction asset and rejects an unobfuscated worker or one in another asset.
- Live: run one DEV transaction per output, inspect the returned `html` or
  `text`, the Lambda log
  digest and durations, and replay the same `transaction_id`. Report local,
  synthesis and deployed evidence separately.
