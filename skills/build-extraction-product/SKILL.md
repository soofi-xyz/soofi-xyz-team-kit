---
name: build-extraction-product
description: "Build or maintain the Extraction product: the extraction-1 configuration API, document reads through Connect, OCR through an Amazon Textract adapter, one stored result per document, the run ledger, page and cost limits, packaging and verification. Use Malamar; use Inkay to configure an existing deployment."
disable-model-invocation: true
---

For infrastructure, bundle or installation work, load
[the stable stack identity contract](../build-product-deployer/reference/stack-identity.md).
Do not introduce deployment stages. Preserve the same stack across direct and
Marketplace/Deploy installation; verify support before running an update.

# Build Extraction

Use `malamar`. Load [guide-product-work](../guide-product-work/SKILL.md),
[the Extraction capability map](../guide-product-work/reference/iterations/extraction.md)
and [engineering guidelines](../apply-engineering-guidelines/SKILL.md).
Use `inkay` with [configure-extraction-product](../configure-extraction-product/SKILL.md)
for configurations on an existing deployment.

Extraction turns document files into page text. A configuration names where documents
come from, which pages to read and which OCR engine reads them; a run reads the named
documents and stores one result each. Extraction does not interpret the text.

## Boundaries

| Neighbor | Its part | Extraction's part |
| --- | --- | --- |
| Connect | Holds the partner connection and credentials and copies named objects into the Connect bucket | Starts the configured flow as a Connect job and reads what it landed |
| Transform | Converts registered languages, and its structured extraction turns a string into schema-validated JSON with a model | Produces the string: page text from an image or PDF. Extraction calls no model and returns no fields |
| Inference | Reads items and proposes typed changes with a model | Supplies page text a reader can use as an item |
| Persist | Stores graph facts and the lexicon catalog | Writes nothing to Persist; a result is a file, referenced by document identifier and digest |
| System | Composes products into a flow, with batching, retries and redrive | Is one api step: start a run, then read its status and results |

"Extraction" here means reading text off a page. Transform's structured extraction is a
different capability; name the product in full where both could be meant.

## Status

Read [the Extraction status table](../guide-product-work/reference/iterations/extraction.md#status).
Nothing is built yet: every section below is a requirement. Once the service has a
repository, its contract document, schema and `requirements/swagger.yml` win over this skill.

## Rules

- Keep Extraction generic. Never add code, branches, tests or fixtures that name mortgages,
  a county, a bucket or one configuration. Everything specific lives in a configuration.
- Keep versions immutable. A changed document under a saved version is `409
  VERSION_CONFLICT`; compare content by the SHA-256 of canonical JSON (sorted keys).
- Read documents only through Connect. Extraction holds no partner credential.
- Call no language model and write nothing to Persist. The output is what the engine read.
- Store one result per document digest and configuration version, and never overwrite it.
- Refuse a run over its page, document or cost ceiling before any engine call.
- Keep document bytes and page text out of logs, fixtures, examples and Git. Log
  identifiers, counts, pages and cost only.
- TypeScript strict, CDK the only IaC, one stack `Extraction` with no stage suffix, every
  route behind the shared `x-api-key`. Do not `cdk deploy` from the repository.

## The `extraction-1` configuration

| Field | Required behavior |
| --- | --- |
| `name`, `version` | `name` matches `^[a-z][a-z0-9-]{1,62}$`; `version` is semantic and identifies one immutable revision. |
| `title`, `description` | Plain-language purpose. |
| `source.connect` | `partner` (the Connect `configuration_id`) and `flow`: a flow that copies named objects into the Connect bucket, such as `partner-bucket-objects`. Extraction starts it as a Connect job for the keys a run needs. |
| `source.manifest` | Optional. How to read a manifest object that describes one document: `idField`, `digestField` and `filesField` (an array whose entries carry the object `key`, in page order). With it, a run may name a document by its manifest key alone. |
| `pages` | `first` (a count) or `ranges`. Only these pages are sent to the engine. |
| `engine` | `provider` (`textract`) and `operation` (`detect-text`, or `analyze` with `features` from `FORMS`, `TABLES`, `LAYOUT`). |
| `output` | `text` (page text in reading order), `lines` (each line with its page and confidence), `geometry` (line positions). |
| `limits` | `maxPagesPerDocument`, `maxDocumentsPerRun`, `maxCostUsdPerRun`. All required. |

Validate at save time that the Connect partner configuration and flow exist, the pages
are within `maxPagesPerDocument` and the engine operation is one an installed adapter
supports. Saving a configuration starts no run and calls no engine.

## API

Base path `extraction` on the shared domain, every route behind the shared `x-api-key`.

| Route | Behavior |
| --- | --- |
| `GET /extraction/health` | `200` when the stack answers. |
| `POST /extraction/configurations/validate` | Checks a document and lists every problem with its JSON path; saves nothing. |
| `PUT /extraction/configurations/{name}` | `201 CREATED`, `200 UPDATED` or `UNCHANGED`, `400 INVALID_CONFIGURATION`, `409 VERSION_CONFLICT`. Behind the configuration provenance gate. |
| `GET /extraction/configurations[/{name}]` | Lists names, or returns the current version (`?version=` for a saved one). |
| `POST /extraction/runs` | Body names a configuration and its `documents`: each `{ manifest: "<key>" }` or `{ id, keys: [...] }` in page order. `202` with a `run_id`; refused with the reason when over a limit. Extraction never lists a bucket: the caller, usually a System flow, says which documents to read. |
| `GET /extraction/runs[/{run_id}]` | Status (`QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED`), documents read, skipped and failed, pages and `cost_usd`. |
| `GET /extraction/runs/{run_id}/results` | One entry per document: identifier, status, result location and digest, or the failure reason. Paged. |
| `GET /extraction/documents/{document_id}` | The newest stored result for a document under a named configuration. |

Deterministic run identifiers make a repeated submission return the first run. A System
flow calls these routes as unbound shared-domain api steps (`Request.Path` starting
`/extraction`); confirm with `zygarde` how a flow awaits an asynchronous run before fixing
the status contract. A failed
document does not fail the run: the run finishes `SUCCEEDED` with its failures listed, and
`FAILED` only when it could not read its source or every document failed.

## Engine adapter

Hide the engine behind one interface: given page images or a PDF and the configured
operation, return pages of lines with confidence. For Amazon Textract, send single page
images to the synchronous operation and PDFs to the asynchronous one, request only the
configured pages, retry throttling a bounded number of times, and record the engine's own
job identifier on the result. Verify the engine and its features are available in the
stack's Region before admitting a configuration that names them.

## Result

Store each result as one JSON object in the stack's own bucket, keyed by document digest
and configuration version: the document identifier, source digest, configuration name and
version, engine and operation, page count, pages (text, and lines with confidence when
configured), and the cost attributed to it. Results are INTERNAL: they hold whatever the
document says.

## Verification

Test with documents created for the purpose, never real records. Cover a PDF, a
page-image document, a page the engine rejects, a repeated run that reads nothing, a run
over each limit and a changed document under a saved version. Give the user one invocation
and at most three inspection steps per piece, and wait for their observation.

## Handoffs

Connect flows and partner configurations go to `wingull`, Connect engine gaps to `lapras`,
the Build kind to `tinkaton`, the Deploy adapter to `corviknight`, publication to
`registeel` and installation to `skarmory`. A flow that chains Extraction with other
products is composed by `celebi`.
