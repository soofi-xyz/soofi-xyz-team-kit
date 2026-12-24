# Transactional template mappings

New callers use [template transactions](template-transactions.md), which send
the template in each request and store nothing. Keep this engine for its
existing callers; its rendering, filters and limits are shared with template
transactions.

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
  "module": { "path": "template.njk", "sha256": "<sha256 of template.njk bytes>" }
}
```

- `inputs` holds **exactly one** `json` input, declared like every other
  Transform input (`table`, `format`). Its object fields are the template's
  variables (`{{ first_name }}`).
- The rule has no `filters` block: formats are written in the template as
  arguments to Transform's generic filters
  (`{{ balance | currency("USD", "en-US") }}`). See [Filters](#filters).
- `output` is `{ "shape": "html", "format": "html" }` (values HTML-escaped) or
  `{ "shape": "text", "format": "text" }` (values printed as they are, for a
  subject line or SMS text). Validate it as a union discriminated by `shape`,
  so a mismatched pair such as `text`/`html` is rejected.
- `module.path` is `template.njk`, at most 1 MiB.
- The rule is strict: reject unknown fields, including `subject`, `filters` and
  `checks`.
- The configuration API body is `{ rule, module: { "template.njk": "<source>" },
  activate? }`. Verify the declared sha256, then compile the template **without
  rendering it**. Reject:
  - syntax errors;
  - function calls (`{{ x() }}`), computed lookups (`{{ a[b] }}`) and
    `__proto__`, `constructor` or `prototype`;
  - template loading (`include`, `import`, `extends`);
  - unknown filters, and Transform filter arguments that are not quoted text
    or numbers or do not make a valid format (see [Filters](#filters)).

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
- Transform's own generic filters (below), the same for every mapping.

A value the template needs and the caller did not provide **fails** the
transaction. A required date that is not provided fails like any other value,
where Jigglypuff prints a blank. An empty string still renders blank.

### Filters

Add these as Nunjucks custom filters (`environment.addFilter`). They are
generic: each template passes the currency, locale and pattern it wants as
arguments, so the engine holds no business, country, language, date format or
field name. Build them on the standard `Intl` formatters, whose locale data
(ICU/CLDR) ships with Node:

| Filter | Arguments | Accepts | Example |
| --- | --- | --- | --- |
| `currency` | ISO 4217 code, locale | a number, plain numeric text (`"1234.5"`), or text in the filter's own locale and currency (`"$1,234.50"`) | `{{ 1234.5 \| currency("USD", "en-US") }}` → `$1,234.50`; `1.005` → `$1.01`; `currency("EUR", "de-DE")` → `1.234,50 €` |
| `number` | locale, optional minimum and maximum decimals (0–20) | same | `{{ 1102.5 \| number("en-US", 2, 2) }}` → `1,102.50` |
| `percent` | locale, optional decimals (0–20); the value is in points | same | `{{ 42 \| percent("en-US") }}` → `42%`; `percent("es-ES", 1)` on `42.4` → `42,4 %` |
| `date` | pattern from `YYYY`, `MMMM`, `MMM`, `MM`, `M`, `DD`, `D`, with `[...]` printed as is; locale; read in UTC on the Gregorian calendar | a date string or epoch milliseconds | `{{ due \| date("D [de] MMMM [de] YYYY", "es-ES") }}` → `31 de diciembre de 2026` |
| `default` | fallback | anything | fills a missing value, `null` and `""`, as Jigglypuff's does |

- Also accept Jigglypuff's exact filter calls, so those need no migration.
  Resolve them in one place to the filters above, so both print the same:
  `usd` is `currency("USD", "en-US")`, `percent` is `percent("en-US")`, and
  `date` fills in the locale for `MM/DD/YYYY` (also the default pattern),
  `DD/MM/YYYY` and `D [de] MMMM [de] YYYY` (`es-ES`). These are the only
  country-specific forms in the engine; add no others. Keep rejecting function
  calls such as `balance.toLocaleString(…)`, and do not copy the rounding
  Jigglypuff applies to `settlement_offer_amount` before an SMS render: the
  engine knows no field names. Such templates use `usd` instead.
- Every other call needs its locale, so nothing else assumes a country.
- Check every filter at registration, and again before each render: it is one
  of Nunjucks' own or one of Transform's; a Transform filter's arguments are
  quoted text or numbers (not variables or expressions), the right number of
  them, and make a valid format (a supported locale, an ISO 4217 code, digits
  from 0 to 20 with the minimum not above the maximum, a pattern of 1–64
  characters). Name the problem, for example `template.njk has invalid
  filters: currency(currency code, locale) needs its locale`. A mapping that
  registers then never fails on a bad currency, locale or pattern.
- A missing value fails the filter; an invalid one fails with
  `Invalid number value` or `Invalid date value`. Read localized text with
  the separators, digits and symbols `Intl` gives for the filter's locale and
  currency, never with rules of your own. Refuse another currency's symbol and
  separators the locale would not put there. Fail text with two readings
  (`"1.234"` is 1.234 as plain text and 1234 in German) as
  `Ambiguous number value`: never guess an amount.
- Set `calendar: "gregory"` for month names, so a locale with its own calendar
  (`fa-IR`) does not mix it with the Gregorian day and year.
- Shift `percent` points by text, not by dividing by 100, which misrounds
  `0.35` at one decimal.
- Keep the filters in the worker module itself, with no relative runtime
  imports, so the worker bundles on its own and runs from source under `tsx`
  on Node versions that strip types natively. The registration check imports
  them from there; start the worker's message listener only in the worker the
  renderer creates (mark it through `workerData`).

When data is missing, name it: `The template is missing required values:
account_number, due_date`. List a variable only when the template always prints
it, meaning outside `if`, `for`, `switch` and macros and not through `default`.
Do not list a name the template sets itself before printing it in every branch:
count an `if` only with an `else`, a `switch` only with a `default`, and an
empty case as running the next one.

### Isolation and limits

QuickJS has no `Intl`, which the currency, number, percent and date filters
need, so render in Node instead, inside a **worker thread** that the handler can stop:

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
- Filters: each Transform filter in more than one locale (for example
  `de-DE`/`EUR` → `1.234,50 €`, `es-ES` month names), each
  Jigglypuff short form against its full form, an unknown filter (`eur`), and each invalid argument (missing locale, lowercase currency code,
  unsupported locale, too many arguments, decimals out of range, minimum above
  maximum, a variable as an argument), plus a rule with a `filters` block.
- Rendering: Transform filters (including `1.005` → `$1.01`), HTML escaping for `html`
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
