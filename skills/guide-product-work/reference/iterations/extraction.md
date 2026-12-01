# Extraction capability map

Apply [stable stack identity](../../../build-product-deployer/reference/stack-identity.md)
to synthesis, review and installation: one stack, `Extraction`, with no deployment stage,
installed through Marketplace and Deploy and updated in place.

Use Malamar to implement Extraction and Inkay to configure it on an existing deployment.
Follow the [shared workflow](../../SKILL.md). These 7 areas are a starting inventory, not a
fixed iteration count. Order dependencies and split independently useful features further.
Use at least four pieces for a full-product build; narrow work selects only relevant
pieces. Keep automated tests and user/AWS feedback inside each piece, not as a final
testing phase.

Extraction turns document files (PDF and page images) into page text with an OCR engine.
It reads documents through Connect, calls Amazon Textract, and stores one result per
document. It interprets nothing: deciding what the text means belongs to Inference, and
shaping it into lexicon records belongs to Transform.

| Feature ID / usable capability | Dependency | Builder increment / configurer exercise | AWS inspection and acceptance |
| --- | --- | --- | --- |
| `configuration` — validate, save and read `extraction-1` configurations | Shared API domain | Deliver `POST /extraction/configurations/validate`, `PUT /extraction/configurations/{name}` (201 `CREATED`; 200 `UPDATED` or `UNCHANGED`; 409 `VERSION_CONFLICT` for changed content under a saved version), `GET /extraction/configurations[/{name}]` and `GET /extraction/health`. Exercise a valid document, an invalid one and a changed document under a saved version. | Read the configuration record and the API access log for the three outcomes. |
| `source-read` — fetch named documents through Connect | Configuration; a Connect partner configuration and a flow that copies named objects | Deliver the reader: start the configured Connect flow as a job for the keys a run names, read a manifest for the document identifier, digest and page files when one is configured, and follow the job to its landed objects. Exercise a PDF document, a page-image document and a document named without a manifest. | Read the Connect job and the reader's log line with counts; confirm no document bytes in logs. |
| `ocr-call` — one OCR request per document through the engine adapter | Source read | Deliver the Textract adapter: synchronous detection for images, asynchronous for PDFs, only the configured pages, bounded retries on throttling. Exercise a PDF, a page-image document and a page the engine rejects. | Read the Textract job status and page count for the run's documents. |
| `result-store` — one immutable result per document and configuration version | OCR call | Deliver the result object (page text in order, lines with confidence when configured, engine and page counts, source digest) and `GET /extraction/documents/{document_id}`. Exercise a first run and a read-back by identifier. | List the result objects for the run; compare the stored source digest with the manifest. |
| `runs` — start, follow and list runs; the run ledger | Result store | Deliver `POST /extraction/runs` (named documents; `202`), `GET /extraction/runs/{run_id}`, `GET /extraction/runs/{run_id}/results`, deterministic run identifiers, and skipping a document whose digest already has a result for this configuration version. Exercise a list of documents, the same list again (all skipped) and a retried failure. | Read the run record and execution log; compare pages and `cost_usd` with Textract usage. |
| `limits` — page, document and cost ceilings | Runs | Deliver admission against `maxPagesPerDocument`, `maxDocumentsPerRun` and `maxCostUsdPerRun` before any engine call. Exercise a run over each ceiling. | Confirm a refused run made no Textract call. |
| `bundle-install` — install configurations from bundles | Configuration; Build and Deploy support for product `extraction`, kind `configuration` | Keep `PUT` semantics for Deploy's GET → PUT → GET adapter. Exercise a bundle install, an unchanged re-install and a new version with unchanged service code. | Read the Deploy run result and `GET /extraction/configurations/{name}`; compare the installed version and digest with the bundle. |

## Status

This table is the kit's only record of what exists; the agents and skills link here.
Update it when a piece lands, and check it against the target revisions and environment
before relying on it.

| Piece | State (2026-12-01) |
| --- | --- |
| Service: stack, configuration API | **Planned.** No repository, stack or route exists. |
| Source read, OCR call, result store, runs, limits | **Planned.** |
| Bundles: product `extraction`, kind `configuration` | **Planned.** Build has no `extraction` entry in `CONFIGURATION_KINDS` and Deploy has no Extraction adapter. |
| Marketplace | **Planned.** No product or component is registered. |
| First configuration | Draft only: recorded mortgage documents (PDF and page images) read from a partner bucket through Connect. Not saved anywhere. |

Treat every section of the Extraction agents and skills as a requirement, not evidence of
a deployed capability, until this table says otherwise.

Exercise each piece through the HTTP API, including submission (`POST /extraction/runs`,
`202`), status and results for runs. Direct AWS inspection supports evidence; it does not
replace API use. Give one invocation and at most three AWS inspection steps, collect the
person's redacted run id and observation, and wait for that feedback before implementing
or configuring the next piece. A run calls a paid OCR engine; start runs only within the
requested scope.

Keep partner credentials and bucket access with Lapras/Wingull, orchestration with
Zygarde/Celebi, interpretation of the text with Beheeyem/Elgyem, lexicon mapping with
Kecleon/Silvally, publication with Registeel and installation with Skarmory.

Apply [the configuration-bundle contract](../../../build-product-deployer/reference/configuration-bundles.md)
when a configuration is installed from a bundle, and
[the shared API domain contract](../shared-api-domain.md) within the relevant pieces:
base path `extraction`, the shared usage plan, no public routes.
