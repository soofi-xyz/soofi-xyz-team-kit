---
name: configure-extraction-product
description: "Configure and test extractions on an existing Extraction deployment: write an extraction-1 configuration (the Connect flow that supplies documents, the document manifest, pages, OCR engine and operation, output and limits), check its source, save and test it through the API, put it in a configuration bundle, and have it published and installed by subscription. Use Inkay; route service gaps to Malamar."
---

For infrastructure, bundle or installation work, load
[the stable stack identity contract](../build-product-deployer/reference/stack-identity.md).
Do not introduce deployment stages. Preserve the same stack across direct and
Marketplace/Deploy installation; verify support before running an update.

# Operate Extraction configurations

Use `inkay`. Load [guide-product-work](../guide-product-work/SKILL.md) and
[the Extraction capability map](../guide-product-work/reference/iterations/extraction.md).

This skill drives Extraction's HTTP API and never changes its code. The contract is in
[build-extraction-product](../build-extraction-product/SKILL.md) until the service has a
repository; that repository's contract document and schema then win over this skill.

## Status

Read [the Extraction status table](../guide-product-work/reference/iterations/extraction.md#status)
before each step. Where Extraction is not installed, say so, show the person the
configuration you would save, and stop before any API call.

## Prerequisites

1. Require `PRISM_API_KEY` (the environment's shared API key) in the user's terminal.
   Check presence with exactly this command and no other expansion of the variable:

   ```bash
   if [ -n "${PRISM_API_KEY:-}" ]; then echo "PRISM_API_KEY set (${#PRISM_API_KEY} chars)"; else echo "PRISM_API_KEY unset"; fi
   ```

   If it is unset, stop and ask the user to set it in their own terminal. Never read it
   from AWS, print it or ask for it in chat.
2. Get the shared domain from the user or their environment (`PRISM_DOMAIN`); never from
   SSM or stack outputs. Confirm the key with a read-only call that prints only the status
   code:

   ```bash
   curl -sS -o /dev/null -w '%{http_code}\n' -H "x-api-key: $PRISM_API_KEY" "https://$PRISM_DOMAIN/extraction/configurations"
   ```

   `200` is ready and `403` a rejected key. `404` means Extraction is not installed in
   this environment: hand the subscription to `skarmory` and stop.
3. Use no AWS credentials. Every checkpoint is a product-API read-back.

## Write a configuration

1. Give it a `name`, a semantic `version`, a `title` and a `description`.
2. **Source.** Name the Connect `partner` (its `configuration_id`) and the `flow` that
   copies named objects into the Connect bucket. Confirm both exist by name through the Connect API; a missing flow
   or partner configuration goes to `wingull`. Put no bucket name, role or credential in
   the Extraction configuration: they belong to the Connect partner configuration.
3. **Manifest.** When each document has an object that describes it, name the fields
   that carry its identifier, its digest and its files in page order, so a run can name a
   document by that one key. Look at a few real manifests first; sources often mix a
   single PDF with numbered page images. Without a manifest, runs name each document's
   keys themselves.
4. **Pages.** Read only what the next step needs. State the pages per document and the
   resulting cost per thousand documents.
5. **Engine.** Use plain text detection unless the next step needs form fields or tables;
   the richer operations cost several times more per page.
6. **Limits.** Set all three ceilings. Start low and raise them from observed runs.
7. Put no credentials, document text or personal data in the configuration.

## Test through the API

Direct saves are for testing on your own dev/test stack only ([Configurer delivery](../guide-product-work/SKILL.md#configurer-delivery)); the bundle delivers the configuration.

1. Validate, then save and read the outcome: `201 CREATED`, or `200 UPDATED`/`UNCHANGED`.
   Fix every problem of a `400 INVALID_CONFIGURATION`. `409 VERSION_CONFLICT` means that
   version is saved with other content: raise the version.
2. Read it back and compare with the file.
3. Start one run naming a small sample that is wide, not deep: a few documents from each
   source, file format and year. Extraction lists nothing; choose the sample yourself. `202` is acceptance; follow the run to `SUCCEEDED` or
   `FAILED` and report documents read, skipped and failed, pages and cost.
4. Read a handful of results beside their documents, by hand. Report what share of pages
   came back readable and which kinds of page did not (handwriting, stamps, watermarks,
   low-resolution scans). Share counts and kinds, never the text.
5. Run the same selection again and confirm every document is skipped at no cost.
6. Delete nothing by hand: versions and results are immutable.

## Deliver through a bundle

Read [the shared configuration-bundle contract](../build-product-deployer/reference/configuration-bundles.md).
Ship configurations in a CONFIGURATION bundle repository created from
`prismteam-ai/configuration-bundle-template`:

- `extraction/<name>.json`: the configuration document.
- `bundle.json`: an entry with `product: "extraction"`, `kind: "configuration"`, the `id`
  and its `source`; parameters only for per-install values, each with a review-safe default;
  `secrets: {}`.
- `marketplace.product.json`: `bundle_type: CONFIGURATION` and dependencies on the
  Extraction and Connect service components.

Then deliver in the shared order: bundle PR (the user merges), publish (`registeel`),
subscribe (`skarmory`), verify by reading the installed configuration back, and report any
test-only versions the bundle did not install. Until Build and Deploy support product
`extraction`, say that bundle delivery is not available and stop at the tested document.

## Hand off

A missing capability, a wrong validation or a failing run that is not the configuration's
fault goes to `malamar` with a redacted reproducer (configuration, run id, error). Missing
Connect flows go to `wingull`. Never edit Extraction code to make one configuration pass.

## Configuration provenance

Follow [configuration provenance: repo-linked Deploy installs](../guide-product-work/reference/configuration-provenance.md).
Do not write configuration directly to the Extraction API in an environment; ship it
through its configuration repository, Build, Marketplace and Deploy. Expect
400 `PROVENANCE_REQUIRED` where the install sets `ConfigurationProvenance` to
`Enabled`. To test in dev, install through Deploy or set the dev stack to `Warn`.
