# Author transactional Elephant mappings

Use an `elephant` mapping when one synchronous transaction packages a single
county/property input (either a Browser Flow v2 prepared `.zip` archive in S3 or
structured `parcel` + `address` + capture inputs) into a Lexicon-validated,
packed Elephant Merkle-DAG CAR archive (`property.car`, `hashed.zip`, and
`hash-results.csv`) written to S3.

Keep batch conversions on `spark-sql` and graph/JSON transactions on
`javascript`. Verify the deployment accepts `engine: "elephant"` and serves
`POST /transform/transactions` before authoring; hand missing support or
offline schema-cache updates to Kecleon.

## Layout

Keep the mapping beside the pair's other mappings in its configuration
repository:

```text
transform/mappings/<mapping_id>/<version>/
  mapping.json          # engine "elephant", inputs, output, module digest
  handler.js            # self-contained ESM/CJS handler; pinned by sha256
```

Set `module.path` to `"handler.js"` and `module.sha256` to the SHA-256 of the
`handler.js` bytes (at most 1 MiB, UTF-8). Commit the exact registered bytes.

## Rule contract (`mapping.json`)

An `elephant` mapping declares `engine: "elephant"`, `module.path: "handler.js"`,
and `output: { shape: "merkle-dag", format: "elephant-car", options: { dataGroup } }`
(where `dataGroup` is the target Lexicon data-group label such as `"County"`).
Declarative `checks` are not used on `elephant` mappings because `elephant-cli`
validates every entity and relationship against the bundled offline Lexicon
schemas.

Two mutually exclusive input modes are supported:

### 1. ZIP archive mode (prepared `.zip` in S3)

Declare exactly one non-optional input with `format: "zip"`:

```json
{
  "id": "county-archive-to-elephant-county",
  "version": "1.0.0",
  "status": "ENABLED",
  "engine": "elephant",
  "from": "county-archive",
  "to": "elephant-county",
  "inputs": [
    { "table": "archive", "format": "zip" }
  ],
  "output": {
    "shape": "merkle-dag",
    "format": "elephant-car",
    "options": { "dataGroup": "County" }
  },
  "module": {
    "path": "handler.js",
    "sha256": "<sha256 of handler.js bytes>"
  }
}
```

- At runtime, the `.zip` input MUST be supplied as `{ "s3Uri": "s3://..." }`
  inside the install's `TransactionInputS3ObjectArns` (inline `{ "value" }` is
  rejected with `400 InvalidInput`).
- S3 URIs preserve literal key bytes (no trimming of trailing whitespace) and
  are streamed directly to `/tmp` with streaming byte-limit enforcement.
- The ZIP archive must contain `address.json`, `parcel.json`, `captures.json`,
  and any capture files referenced by `captures.json`.

### 2. Structured input mode

Declare required `parcel` (`format: "json"`) and `address` (`format: "json"`),
plus zero or more capture inputs (`format: "json" | "jsonl" | "text"`, required
or optional):

```json
{
  "id": "county-records-to-elephant-county",
  "version": "1.0.0",
  "status": "ENABLED",
  "engine": "elephant",
  "from": "county-records",
  "to": "elephant-county",
  "inputs": [
    { "table": "parcel", "format": "json" },
    { "table": "address", "format": "json" },
    { "table": "property-detail", "format": "text" },
    { "table": "tax-history", "format": "json", "optional": true }
  ],
  "output": {
    "shape": "merkle-dag",
    "format": "elephant-car",
    "options": { "dataGroup": "County" }
  },
  "module": {
    "path": "handler.js",
    "sha256": "<sha256 of handler.js bytes>"
  }
}
```

- Each structured input may be supplied inline (`{ "value": ... }`) or by
  `{ "s3Uri": "s3://..." }` inside `TransactionInputS3ObjectArns`.
- Transform stages `parcel.json`, `address.json`, `captures.json`, and
  `captures/<name>.<ext>` before invoking `elephant-cli package --input-dir`.

## Write `handler.js`

`elephant-cli package` executes `handler.js` inside a strict offline QuickJS
sandbox (`ELEPHANT_OFFLINE=1`, `network: false`):

```js
import * as cheerio from "cheerio";
import { createHash } from "node:crypto";

export const config = { timeoutMs: 10000 };

export async function handler({
  input,
  readCapture,
  writeJson,
  writeRelationship,
  logger,
}) {
  const html = await readCapture("property-detail");
  logger.info(`capture sha256 ${createHash("sha256").update(html).digest("hex")}`);

  const $ = cheerio.load(html);
  await writeJson("property", {
    parcel_identifier: input.parcel.parcel_identifier,
    property_legal_description_text: $("#legal").text().trim(),
    property_type: "SingleFamily",
  });
  await writeRelationship({
    type: "property_has_address",
    name: "relationship_property_address",
    from: "property",
    to: "address",
  });
}
```

Sandbox and Seed rules:

- **Allowed imports only**: `cheerio`, `node:crypto`, and `node:path`. Disallowed
  imports (`node:fs`, `node:http`, `fetch`, etc.) fail with `422 MappingFailed`.
  No network access, no filesystem writes, and no `globalThis.__host`.
- **Reserved Seed outputs**: `elephant-cli package` pre-loads the `Seed` data
  group (`address`, `parcel`, and `address_has_parcel`) immutably from the input.
  Do **not** call `writeJson("address", ...)` or `writeJson("parcel", ...)`;
  reference `"address"` or `"parcel"` directly in `writeRelationship({ from, to })`.
- **Automatic metadata stamping**: Rust stamps `request_identifier` and fills
  missing `source_http_request` from `parcel.json` on every `writeJson` entity.
  Do not write data-group root files manually.
- **Packed-only layout**: Every non-Seed data group must pack cleanly and emit
  at least one relationship; `empty_group` and `not_packed` fail with
  `422 InvalidMappingOutput`.
- **Determinism**: Do not depend on wall clocks, random numbers, or non-sorted
  keys. `elephant-cli package` produces byte-identical `property.car`,
  `hashed.zip`, and `hash-results.csv` across retries and between ZIP and
  structured inputs for equivalent data.

## Register, activate, and run

`POST /transform/mappings/validate` checks the rule contract, `handler.js`
digest, size (<= 1 MiB), and JS syntax without running QuickJS or spawning
`elephant-cli`. Register through the configuration bundle repository (direct
`register` is for your own dev/test stack only):

```bash
export TRANSFORM_API_URL=https://<shared domain>
H=skills/configure-transform-product/scripts/transform_api.py
python3 "$H" validate <repo>/transform
python3 "$H" register <repo>/transform --activate
python3 "$H" get <mapping-id> <version> --root <repo>/transform
```

`javascript` and `elephant` share `POST /transform/transactions` per
`(from, to)` pair. When more than one transactional version exists across
`{javascript, elephant}`, transactions return `409 AmbiguousMapping` until one
version is activated (`"activate": true`). The latest `activated_at` wins (an
SSM `activeVersions` pin still overrides when set). Roll back by re-registering
the earlier version with identical content and `"activate": true`.

Run a transaction with `transform_api.py transaction` (or `curl`):

```bash
python3 "$H" transaction transaction.json --transaction-id <unique-id>
```

Example ZIP request (`transaction.json`):

```json
{
  "contractVersion": 3,
  "from": "county-archive",
  "to": "elephant-county",
  "inputs": {
    "archive": { "s3Uri": "s3://<approved-input-bucket>/county/parcel-12345.zip" }
  }
}
```

Successful `200` response:

```json
{
  "ok": true,
  "data": {
    "transaction_id": "<unique-id>",
    "mapping": { "id": "<mapping-id>", "version": "1.0.0", "sha256": "<handler-sha256>" },
    "elephant": {
      "layout": "packed",
      "propertyCid": "baguqeera...",
      "rootCid": "baguqeera...",
      "carS3Uri": "s3://<bucket>/runs/transactions/<id>/elephant/<digest>/property.car",
      "hashedZipS3Uri": "s3://<bucket>/runs/transactions/<id>/elephant/<digest>/hashed.zip",
      "hashCsvS3Uri": "s3://<bucket>/runs/transactions/<id>/elephant/<digest>/hash-results.csv",
      "dataGroups": [
        { "dataGroupCid": "bafkrei...", "dataCid": "baguqeera...", "file": "..." }
      ]
    },
    "counts": { "blocks": 7, "dataGroups": 2, "packed": 1, "linked": 1 },
    "durationMs": 60.68
  }
}
```

## Verify and diagnose

- Confirm `elephant.layout == "packed"`, `counts.linked == 1` (Seed only) and
  `counts.packed >= 1`, `propertyCid` and `rootCid` are present, and all three
  S3 artifacts (`carS3Uri`, `hashedZipS3Uri`, `hashCsvS3Uri`) exist under
  `runs/transactions/<transaction_id>/elephant/<digest>/`.
- Re-send the same `transaction_id` and body to confirm idempotent replay
  returns the identical response without re-running `elephant-cli`.
- Common error responses:
  - `400 InvalidInput`: inline `.zip`, unapproved S3 prefix, oversized input,
    or malformed input ZIP/`parcel.json`/`address.json`/`captures.json`.
  - `422 InvalidMappingOutput`: Lexicon schema validation failure, `hash`,
    `not_packed`, or `empty_group` — inspect `error.findings` (capped at 20)
    and `error.totalFindings` to fix the handler.
  - `422 MappingFailed`: runtime throw or disallowed module import in `handler.js`.
  - `422 MappingTimeout`: handler exceeded `elephant.timeoutMs` (default 10 s),
    `elephant.parentTimeoutMs` (default 22 s), or the remaining Lambda deadline
    (minus a 2 s post-run reserve).
  - `502 ElephantPackagerError`: CLI binary crash, exit 2, or missing schema in
    the bundled offline Lexicon cache — hand to Kecleon.
  - `503 TransactionsDisabled`: install has `TransactionsEnabled=disabled` and
    no SSM `enabled: true` — ask the installer/owner to enable transactions.
