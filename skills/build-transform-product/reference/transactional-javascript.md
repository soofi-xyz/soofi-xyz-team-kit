# Transactional JavaScript mappings

Implement `transactional-javascript` as a distinct Transform capability for
**one small transaction per run** (one event, document or record set) where the
batch path's startup time dominates. Run a registered JavaScript mapping in a
fresh in-process sandbox, synchronously, and return either a GraphSON v3 document
for Persist (`graph` output) or a plain JSON document for a caller that delivers
to another system (`json` output, see [JSON output](#json-output)). Keep the
Spark SQL path, its mappings and its v2 contracts unchanged; batch and
transactional mappings may use different languages.

Use this as an implementation requirement, not evidence of a deployed API.
Kecleon builds the capability; Silvally authors and tests the mappings once the
deployed capability is verified.

## Selection

- Select the engine through the registered mapping (`engine: "javascript"`) and
  the transaction route below, never through a CDK context or build flag. Deploy
  the route inactive-safe: it serves only when the install parameter
  `TransactionsEnabled` (default `disabled`) or the optional SSM runtime
  configuration enables it. A runtime `enabled` value, when set, wins. See
  [installation options](installation-options.md#enabling-transactions-transactionsenabled).
- Resolve exactly one enabled mapping per `from`/`to` pair **and engine**. A pair
  may have one enabled `spark-sql` mapping for batch runs and one enabled
  `javascript` mapping for transactions. Reject missing or ambiguous pairs. Choose
  between several `javascript` versions only explicitly: first an SSM
  `activeVersions` pin, then the most recently registered with
  `"activate": true`, never the newest by default. See
  [installation options](installation-options.md#choosing-the-active-javascript-version-activate).
- Never translate SQL into JavaScript or into another SQL dialect, and do not add
  publication checks that can reject existing `spark-sql` mappings.

## Mapping artifact

A version is `mapping.json` plus one self-contained script, registered through
the existing configuration API as one immutable version:

```json
{
  "id": "<from>-to-<to>",
  "version": "1.0.0",
  "status": "ENABLED",
  "engine": "javascript",
  "from": "<from>",
  "to": "<to>",
  "inputs": [
    { "table": "document", "format": "json" },
    { "table": "document_text", "format": "text" },
    { "table": "directory_users", "format": "jsonl", "optional": true }
  ],
  "output": { "shape": "graph", "format": "graphson" },
  "module": { "path": "mapping.js", "sha256": "<sha256 of mapping.js bytes>" }
}
```

`output` is exactly one of `{ "shape": "graph", "format": "graphson" }`,
`{ "shape": "graph", "format": "neptune-csv" }` (see
[Neptune CSV output](#neptune-csv-output)) and
`{ "shape": "json", "format": "json" }`. Validate it as a union discriminated by
`shape`, so a mismatched pair (for example `json`/`graphson`) is rejected at
`rule.output.format` and an unknown shape at `rule.output.shape`.

| Input `format` | Value passed to the mapping |
| --- | --- |
| `json` | the parsed JSON value |
| `jsonl` | an array of parsed objects, one per non-empty line |
| `text` | the UTF-8 string, unmodified |

- `mapping.js` is one script that defines a global `mapping` object with a
  synchronous `transform(inputs)` function, as produced by
  `esbuild src/mapping.ts --bundle --format=iife --global-name=mapping`.
  It has no imports and no `require`.
- A `graph` mapping's `transform` returns `{ vertices, edges }`:
  - vertex: `{ id, label, properties }`
  - edge: `{ id, label, from, to, properties? }`, where `from`/`to` are vertex `id`s
  - `id`, `from` and `to` are non-empty strings produced by the mapping;
    property values are JSON strings, numbers, booleans or arrays.
- A `json` mapping's `transform` returns any JSON object or array (see
  [JSON output](#json-output)).
- Extend the configuration API body to `{ rule, module: { "mapping.js": "<source>" } }`
  for `engine: "javascript"`. Validate: the rule fields above, `module.path`
  equals `mapping.js`, the declared `sha256` matches the bytes, the script is at
  most 1 MiB and compiles in the sandbox **without executing `transform`**.
  Keep `{ rule, queries }` validation for `spark-sql` byte-for-byte unchanged.
  Preserve immutable versions, identical-content replay, `409` conflicts and
  digest read-back.

## Transaction route

Add a versioned synchronous route next to the existing run routes:

| Route | Body | Result |
| --- | --- | --- |
| `POST /transform/transactions` | `{ contractVersion: 3, from, to, inputs: { <table>: { value } \| { s3Uri } }, transaction_id? }` | `graphson`: `200 { transaction_id, mapping: { id, version, sha256 }, graph, counts: { vertices, edges }, durationMs }`; `neptune-csv`: `200 { transaction_id, mapping, neptune: { vertices, edges }, counts, durationMs }`; `json`: `200 { transaction_id, mapping, result, durationMs }` |

- `value` carries a `json`/`text` input inline (a `jsonl` input inline is an
  array). `s3Uri` reads one object inside the approved input scope; use it for
  large reference tables and cache it by ETag. Reject unknown tables, missing
  required tables and bodies above the synchronous payload limit.
- `transaction_id` follows the run route's idempotency: the same id and body
  returns the stored result, a different body returns `409`.
- Errors use the existing envelope. Report `MappingNotFound`,
  `AmbiguousMapping`, `InvalidInput`, `MappingTimeout`, `MappingMemoryExceeded`,
  `MappingFailed` (the script threw; include its message, never its inputs) and
  `InvalidMappingOutput`.
- Do not run cost admission or approval: the payload, memory and time limits
  bound each transaction.

## Runtime

Run the route in a Node.js Lambda (arm64). Per transaction:

1. Resolve the pair's enabled `javascript` mapping; cache by catalog digest.
2. Fetch `mapping.js` by its registered object version, verify the sha256 and
   cache it by digest. A digest mismatch fails the transaction.
3. Load inputs (inline or S3) and parse them by declared format.
4. Create a **fresh** `quickjs-emscripten` runtime and context, set the memory
   limit (default 64 MiB) and an interrupt-handler deadline (default 2 s), evaluate
   `mapping.js`, pass the inputs as one JSON string, call `mapping.transform`,
   and return its result as a JSON string. Dispose the runtime afterwards.
5. For `graph` output, check only the output shape needed to serialize: arrays,
   non-empty string ids, unique vertex ids, edge endpoints present among the
   vertices (for `graphson`; `neptune-csv` relaxes the endpoint check, below). Do not re-validate against Lexicon; Persist validates every
   GraphSON ingest. For `json` output, require an object or array.
6. Serialize GraphSON v3 (below) for `graph` output, or return the document
   unchanged as `result` for `json` output. Apply the synchronous response size
   limit, `transaction_id` storage and replay to both shapes alike.

Read limits from runtime configuration (SSM/AppConfig), not deployment
constants. Log transaction id, mapping id/version/digest, per-step durations and
element counts; never log input values or mapping output.

### Isolation

The sandbox boundary is what keeps the mapping away from AWS, S3, the Lambda
filesystem and environment credentials:

- Expose **no host functions or objects** to the sandbox. Pass data in and out
  only as JSON strings. A single host helper (for example an S3 read) removes
  the isolation.
- Keep the Lambda role scoped to the catalog, mapping objects and approved input
  prefixes; the handler, not the mapping, performs every AWS call.
- Treat the mapping output as untrusted data.

Use `isolated-vm` instead only after a measured CPU-bound mapping needs V8 JIT,
and record why. Do not use full Node sandboxes for this pure-function contract.

## JSON output

Use `json` output when the transaction's result goes to a system other than
Persist, typically a target system's API payloads that an orchestrator delivers
through Connect. GraphSON is the wrong shape for that caller: its values sit
under `@value` keys, which simple JSONPath orchestrators (System accepts only
`$.a.b[0]`) cannot read, and graph-only checks reject legitimate documents.

- The mapping returns any JSON object or array, for example one API payload per
  record to change:

  ```json
  [{ "debt_id": "110398220", "demographic_phone_id": 7035273, "body": { "txtMsgStatus": "OPTED_OUT" } }]
  ```

- Return it unchanged as `data.result`, with no `graph` or `counts`. A `null`,
  string, number or boolean result is `422 InvalidMappingOutput`; reject
  non-finite numbers as for graphs.
- Keep everything else identical to `graph` mappings: registration, digest
  pinning, sandbox, limits, idempotent `transaction_id` and error types.
- Input-stage record quality checks apply as usual. Output-stage checks select
  vertex or edge labels, so reject them at registration for `json` mappings.
- Document both response forms in the published API specification as a `oneOf`:
  `graph` and `counts` required for `graph` mappings, an object-or-array
  `result` required for `json` mappings.
- Delivering the document is the caller's step; do not add partner calls or
  credentials to Transform.

## Neptune CSV output

A `{ "shape": "graph", "format": "neptune-csv" }` mapping returns the same
`{ vertices, edges }` and is written as Neptune bulk-load CSV, the transaction
counterpart of the batch path's `{ "format": "csv", "profile": "neptune" }`
(see [graph mappings](graph-mappings.md)):

- Write to `runs/transactions/<transaction_id>/neptune/<first 16 hex of the
  request sha256>/{vertices,edges}/part-00000.csv` in the data bucket. The
  prefix depends only on the transaction id and the request, so a retry writes
  the same bytes to the same place; never use a random prefix.
- Respond `200 { transaction_id, mapping, neptune: { vertices, edges }, counts,
  durationMs }`, where `neptune` holds the two S3 prefixes for the load.
- Ids are the mapping's own, the same id regime as the Spark `neptune` profile.
  This output bypasses Persist and Lexicon validation; use it only for graphs
  whose ids are mapping-native.
- Relax the endpoint check: an edge may end at a vertex outside this output
  that an earlier Neptune load created. Neptune refuses an edge whose endpoint
  does not exist, so the caller owns load order.
- Write ids, labels and single scalar values verbatim, like the Spark profile:
  no `\` or `;` escaping (Neptune stores other escapes verbatim). A mapping that
  needs a literal `;` in a vertex property escapes it itself.
- A vertex property holding an array becomes a multi-valued `name:Type[]`
  column, values joined with `;` and each `;` inside a value written `\;`. Edge
  array properties and nested arrays are `InvalidMappingOutput`.
- A property named `name:Type` keeps that Neptune type; otherwise infer
  `String`, `Long`, `Double` or `Bool` from the column's values, with `Long` and
  `Double` together giving `Double`. Other mixed types are
  `InvalidMappingOutput`.
- The files expire with the stored transaction results (30 days, or
  `DataRetentionDays` when smaller). The caller runs the load and grants the
  Neptune loader read access to the prefix.

Never apply Neptune CSV rules to `graphson` output.

## GraphSON serialization

Wrap the mapping's own ids; Persist accepts any string in `g:UUID`, rehashes
vertices and edges from their content and returns the final ids:

```json
{
  "@type": "tinker:graph",
  "@value": {
    "vertices": [{
      "@type": "g:Vertex",
      "@value": {
        "id": { "@type": "g:UUID", "@value": "<mapping vertex id>" },
        "label": "<label>",
        "properties": {
          "<name>": [{ "@type": "g:VertexProperty", "@value": {
            "id": { "@type": "g:UUID", "@value": "<mapping vertex id>#<name>" },
            "label": "<name>", "value": "<plain JSON value>" } }]
        }
      }
    }],
    "edges": [{
      "@type": "g:Edge",
      "@value": {
        "id": { "@type": "g:UUID", "@value": "<mapping edge id>" },
        "label": "<label>",
        "outV": { "@type": "g:UUID", "@value": "<from vertex id>" }, "outVLabel": "<from label>",
        "inV": { "@type": "g:UUID", "@value": "<to vertex id>" }, "inVLabel": "<to label>",
        "properties": { "<key>": { "@type": "g:Property", "@value": { "key": "<key>", "value": "<plain JSON value>" } } }
      }
    }]
  }
}
```

- Pass property values through as plain JSON; Persist checks them against the
  Lexicon types. Omit absent properties instead of emitting `null`.
- Never apply Neptune CSV escaping (`\;`, `\\`) or write server-managed
  properties (`id`, `created_at`, derived index keys).
- Return the document. Delivery to Persist (`POST /persist/ingest`,
  `/persist/ingest-async` or a `GraphFactProduced` event) is the caller's step;
  add Persist write permissions to Transform only when requested. Persist's
  synchronous path accepts at most `SYNC_INGEST_MAX_ELEMENTS` (default 50)
  elements; report when typical transactions exceed it.
- `graphson` output cannot link to a vertex already in Persist that the
  transaction does not also emit: every edge endpoint must be among the
  output's vertices, and the output has no Persist `vertexRefs`
  (`g:VertexRef`, sync ingest only; see the
  [Persist PRD](../../build-persist-service/reference/PRD.md#351-cross-authority-vertex-references)).
  Until Transform supports refs, a mapping that must link to existing vertices
  uses `json` output, returns the `POST /persist/ingest` body with its
  `vertexRefs`, and the caller posts it. Treat adding refs to `graphson`
  output as a product change.

## Acceptance

- Sandbox probes from inside a mapping: `process`, `require`, `fetch`,
  `WebAssembly` and `import('fs')` are unavailable; a host environment secret is
  unreachable; an infinite loop ends as `MappingTimeout`; unbounded allocation
  ends as `MappingMemoryExceeded`.
- Registration: valid script, digest mismatch, oversize script, syntax error,
  missing `mapping.transform`, identical replay and changed-content `409`;
  existing `spark-sql` registrations validate unchanged.
- Transactions: resolution per engine, unknown/disabled/ambiguous pair, missing
  required and unknown inputs, S3 input outside scope, idempotent
  `transaction_id`, script throw, invalid output shape, dangling edge (GraphSON).
- Neptune CSV: deterministic prefix on retry, verbatim `\` and `;` in single
  values, `name:Type[]` arrays with `\;`, edge arrays and nested arrays refused,
  `Long` + `Double` → `Double`, an edge to an external vertex accepted.
- JSON output: a `json` mapping validates and returns its array as `result`
  with no `graph`; `null`, string, number and boolean results are
  `InvalidMappingOutput`; `json`/`graphson` and output-stage checks on a `json`
  mapping are rejected at registration; replay returns the stored `result`.
- Parity: where a `spark-sql` mapping exists for the same pair, the JavaScript
  mapping produces the same ids, labels, endpoints and property values on the
  shared fixtures, except Neptune CSV escaping.
- Live: `POST /persist/validate` accepts the returned document; measure cold
  start and warm p50/p99 on the deployed Lambda. Report local measurements,
  synthesis and deployed behavior as separate evidence levels.
