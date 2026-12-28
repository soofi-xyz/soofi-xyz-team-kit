---
name: configure-deploy-product
description: "Configure and test Deploy through its existing HTTP API. Use Skarmory for deployment runs plus Puller subscriptions, polling, update policy and recovery; route service gaps to Corviknight."
---

For infrastructure, bundle or installation work, load
[the stable stack identity contract](../build-product-deployer/reference/stack-identity.md).
Do not introduce deployment stages. Preserve the same stack across direct and
Marketplace/Deploy installation; verify support before running an update.

# Configure Deploy

Use `skarmory`. Load [guide-product-work](../guide-product-work/SKILL.md) and
[the Deploy capability map](../guide-product-work/reference/iterations/deploy.md).
Read the relevant [product contract](../build-product-deployer/reference/PRD.md) and
[synthetic test data](../build-product-deployer/reference/test-data.md).
Load [the Puller skill](../build-marketplace-puller/SKILL.md) and its
[subscriber contract](../build-marketplace-puller/reference/PRD.md) in configure
mode. Keep engine changes with Corviknight. Include subscriber configuration in a
full Deploy walkthrough; scope run-only or polling-only tasks to their features.

1. Discover the existing service/revision, account, region and shared domain.
   Call Deploy only on `https://<shared domain>/deploy` with the environment's
   shared `x-api-key`; never ask for AWS credentials or read Secrets Manager, SSM
   or stack outputs. Separate required, implemented and observed capabilities. Do not guess route names.
2. Select the requested feature pieces and dependencies. Explain each with a
   synthetic fixture. Use a baseline, materially different supported configuration,
   invalid/unauthorized input and relevant replay/recovery cases inside each piece;
   use four as a full walkthrough floor, not a fixed count or a quota for narrow work.
3. Send the shared `x-api-key` to the Deploy API; submit a validated artifact with supported parameters and follow status to actual CloudFormation completion. Keep installation history/keys in the verified subscriber component. Do not use old token-deploy payloads or bypass Deploy with direct stack edits.
4. Configure Puller subscriptions and supported polling schedules through its
   existing API. Compare AUTO and PAUSED behavior, manual and scheduled reconcile,
   installed versus desired versions, and recovery from a missed update. Use
   discovered pause/resume/retry and subscription-retirement operations; verify
   installed state changes only after terminal run success. A configuration
   bundle reaches Marketplace only on a push to `main` (or a manual run of its
   Publish workflow); a pull request's CI is a dry run
   ([template workflow](https://github.com/prismteam-ai/configuration-bundle-template/blob/main/.github/workflows/marketplace.yml)).
   An AUTO subscription (as on DEV) installs the newest VALID bundle at its
   scheduled reconcile, with no manual reconcile. The subscription's
   `installed` field lags one reconcile, so confirm an install from the live
   configuration (for example `GET /system/definitions/{name}`). Do not create a cron
   job, edit DynamoDB or change EventBridge directly to bypass a missing API.
5. Use the deployment's verified test adapters for external effects. If it lacks
   a safe test mode or required capability, leave that check pending and hand a
   redacted reproducer to `corviknight`. Do not edit service code, write internal storage,
   or silently fall back to direct AWS mutations to pass a configuration check.
6. Give the user one copyable API invocation, expected result and at most three
   steps to inspect its actual AWS logs/workflow. Have them run the baseline and
   variant, read back results and return redacted IDs and observations. Wait for
   that evidence before advancing; request acceptance is not async completion.
7. Keep secrets in the approved local credential channel. Verify live effects
   are covered by the requested scope and record cleanup without removing shared
   resources. Keep mocked execution distinct from actual dependency readiness.

Own Puller as a subscriber component of Deploy. Keep its subscriptions, polling schedules, desired state, installation history and subscription secrets separate from the stateless run API. Packages or stacks may remain separate; both belong to Corviknight/Skarmory. Keep Marketplace on catalog/publication and Environment on first installation.

Return configuration changes, redacted identifiers, API/read-back results,
automated and user/AWS evidence, mocked/live status, cleanup and builder handoffs.

## Configuration bundles

Read [the shared configuration-bundle contract](../build-product-deployer/reference/configuration-bundles.md) when this work involves configuration bundles.
Verify provider/API prerequisites and operate installation, read-back, retry and retirement through supported APIs.

When a bundle installs Connect flows and activations, check that each activation reads back
the `flow_version` the same install registered for its `flow_name`, never the number pinned
in the activation file. A mismatch (`SemanticCheckFailed`, `UnboundConnection`) is an
installer defect: hand a redacted reproducer to `corviknight`; re-pinning the version by
hand is only a recorded workaround. For a `javascript` Transform mapping, read the run
result's `activation`: `ACTIVATED` needs no SSM pin; `UNSUPPORTED` means the target
Transform predates `activate`, so hand the upgrade to `kecleon` rather than editing SSM.

### Subscribe a handed-off bundle

When Registeel confirms a configuration bundle is published and `VALID`, install it
through a Puller subscription (step 3 of
[the handoff](../build-product-deployer/reference/configuration-bundles.md#target-api-and-authoring-handoffs)):

1. `GET /deploy/puller/polling`. When `installs_enabled` is `false`, stop and
   report it: Deploy's installs are switched off, so a subscription would record
   intent but install nothing. When `enabled` is `false`, scheduled polling is
   off: start the reconcile yourself in step 4.
2. Read the bundle's `bundle.json` `parameters`. Each has a review-safe `default`
   (Build requires one), so a placeholder such as a Connect `subscriberUrl` of
   `https://partner.example.invalid` would install as-is. Put the real value of
   every placeholder parameter in the subscription's `configuration`; Deploy fills
   `{{parameter:<name>}}` from it, else from the default. Changing a
   subscription's `configuration` replaces the whole object: read the current
   subscription configuration first, add or change only the needed key (for
   example `activationsEnabled: "true"`), and keep every existing key (for
   example `connectConfigurationId`, `systemApiUrl`). Do this before the bundle
   revision that introduces the placeholder is installed in that environment.
3. `GET /deploy/puller/subscriptions/{product_id}/{component_id}`. On `404`,
   `POST /deploy/puller/subscriptions` with `product_id` (the Marketplace product
   UUID), `component_id`, `marketplace.base_url`, `update_policy: AUTO` (the
   default is `PAUSED`, which installs nothing), `target.region` and
   `configuration`. Omit `marketplace.api_key_secret_arn`: Deploy defaults it to
   the shared key secret. Otherwise `PATCH` the same path with the changed fields
   (full `configuration` object when that field changes).
4. `POST /deploy/puller/reconciles` with `{product_id, component_id}` and poll
   `GET /deploy/puller/reconciles/{reconcile_id}` to `SUCCEEDED` or `FAILED`.
5. Read the install back with `GET /deploy/puller/installs/{product_id}/{component_id}`,
   then hand the configurer the installed bundle identity for their product API
   read-back and cleanup of direct test registrations.

Retire a subscription with `DELETE /deploy/puller/subscriptions/{product_id}/{component_id}`;
that stops updates but leaves installed configurations in place.

## Configuration provenance

Follow [Configurer delivery](../guide-product-work/SKILL.md#configurer-delivery) and
[configuration provenance: repo-linked Deploy installs](../guide-product-work/reference/configuration-provenance.md).
Install configuration only from bundles Build built with `source`; a run or reconcile that
lists `provenance not sent: ...` in its warnings needs the bundle rebuilt and republished.
A run that fails as `ProvenanceRequired` was refused by an `Enabled` product: diagnose it
by the reference, then republish or hand a Deploy defect to `corviknight`.

## Shared API domain

For API infrastructure, packaging, review or installation, read and apply
[the shared API domain contract](../guide-product-work/reference/shared-api-domain.md).
Require the API Gateway domain and product-owned mappings; keep DNS traffic
records optional. Deploy binds `SharedApiDomainName` from Environment's
`/account/env-parameters` only and rejects caller overrides; do not pass it.
Puller claims base paths, rejects duplicates and advances installed identity only
after mapping read-back; retirement removes only that product's mapping. Report
reachability `UNVERIFIED` until traffic is tested. Deploy's run and Puller
routes take only the shared `x-api-key` on `https://<shared domain>/deploy`;
there is no IAM API.
Route missing behavior to the responsible builder.
