---
name: guide-product-work
description: "Build or configure a product in usable feature increments derived from its scope and dependencies. Require a user-run configuration, AWS inspection and feedback after every increment. Use with every product builder and configurer."
---

# Guide Product Work

Use [the product catalog](reference/product-catalog.json) for product names and
builder/configurer assignments. Use the user's current instructions when they
explicitly change an assignment or the level of guidance. Naming a builder as
the entry point for a configuration request does not itself reassign ownership:
explain the boundary and use that product's configurer. Do not invent a new product to
name an implementation detail. Treat an unassigned product as an ownership gap,
not permission to use a general platform agent.

## Deployment identity

For product infrastructure, packaging or installation, load
[the stable stack identity contract](../build-product-deployer/reference/stack-identity.md).
Use no deployment-stage concept. Preserve one stack identity across direct and
Marketplace/Deploy installation; update existing stacks rather than creating
parallel installations. Treat legacy service URLs/names as discovery facts and
missing runtime support as implementation gaps.

## Shared API domain

For API infrastructure, packaging or installation, load
[the shared API domain contract](reference/shared-api-domain.md). Require the
Environment-owned API Gateway Custom Domain Name and product-owned CDK mappings.
Keep DNS traffic records optional. Apply this to every assigned API product,
including Environment, Build and Deploy; do not force endpoints onto bundles
that expose no API. Verify runtime support before claiming compliance.

## Choose the role

- **Build:** change the reusable product implementation, fix an engine defect,
  or add a capability unavailable through configuration.
- **Configure:** create or change a particular use of the existing product,
  using its supported configuration surface. Include configuration validation
  and tests. Do not change the engine to make a configuration pass.
- Discover the repository, revision, environment and existing deployment from
  available evidence. Keep requirements, implemented behavior, and observed
  runtime results separate. An agent assignment does not establish deployment.
- Route a missing capability to that product's builder with a reproducible
  example. Continue independent configuration work but do not fabricate support.
- Reuse shared engineering skills and retained specialists when their scope fits.
  Discover installed agents from `agents/`; the README features only the product
  roster. A retained specialist does not replace the catalog's product owner.
- Read only reference sections relevant to the requested lane. A reference's
  build/deploy procedure does not authorize those actions during a test-only or
  configuration task. Reuse supplied facts and existing authorization when a
  supporting skill asks for information or approval already established.

## Configurer delivery

Every configurer agent and skill follows this section; it overrides any step
elsewhere that writes configuration straight to a product API. A configuration
write creates, changes or deletes saved configuration (definitions, templates,
flows, triggers, mappings, partner configurations, activations, reports,
schedules, inference or Console configurations, Model vocabularies and change
sets, Persist catalogs, triggers and MCP configuration). Reads, validation-only
calls and runs of installed configuration are not configuration writes.

- **Shared and production environments** (every environment other than your
  own dev/test stack; always `soofi-safavi`): change configuration only by
  editing its configuration repository, opening a pull request the user merges,
  and letting Marketplace publish the bundle and Deploy install it. Follow
  [operate-marketplace](../operate-marketplace/SKILL.md) for publishing and
  [configure-deploy-product](../configure-deploy-product/SKILL.md) for the
  install. Never send a configuration write there yourself or from a script,
  with the shared `x-api-key`, an admin role or IAM, not even for a test.
- **Your own dev/test stack** (a stack you deployed for development, never a
  shared one): direct writes are allowed for testing only. Send
  `X-Source-Repository: <owner>/<name>` and `X-Source-Commit: <full commit SHA>`
  of the configuration repository commit under test on every write, and remove
  the test writes once the change is in its repository.
- Keep every configuration in a repository created from
  `prismteam-ai/configuration-bundle-template` (its CI publishes the bundle to
  Marketplace on merge; a Puller subscription installs it), as
  [the configuration-bundle handoff](../build-product-deployer/reference/configuration-bundles.md#target-api-and-authoring-handoffs)
  describes. Set `repository` (`owner/name` of that repository) in every
  document whose product schema has it, such as System flows.
- Change configuration that a repository owns only in that repository, even
  when the live document has drifted; for example
  `prismteam-ai/prism-memory-configuration` owns soofi-safavi's whole Persist MCP
  configuration, including the `agent_*` saved queries.
- When Build has no bundle kind or Deploy no installer for a configuration, or a
  product route is still IAM-only, stop at the tested repository change: record
  the builder gap for the product builder (Tinkaton for a bundle kind,
  Corviknight for a Deploy installer), tell the user, and do not write it to a
  shared environment instead.
- Account, Environment, Build, Marketplace and Deploy operations (Blissey,
  Shaymin, Metang, Registeel, Skarmory) are the delivery path itself; run them
  through their APIs, but install only configuration that was merged and
  published.
- Keep configurations stateless: a configuration adds no S3 reads or writes of
  its own and no install-parameter change (such as a new `ReadableBuckets`
  entry or Transform input scope). Pass inputs and results inline, and use S3
  only for content over 4 MB. Files the products write and read themselves
  (System batch items and results, Transform output handed to Persist, Persist
  loads) don't count. Stored files outlive the run and need their own access,
  retention and cleanup, so name any exception in the pull request for the
  user's approval.
- Call product HTTP APIs only, on `https://<shared domain>/<product>` with the
  environment's shared `x-api-key`. Do not read Secrets Manager, SSM, stack
  outputs, CloudFormation or the AWS console, and do not ask for AWS credentials.
- Treat every AWS inspection checkpoint in this skill as a product API read-back
  for configurers. AWS inspection is optional evidence for builders, never a
  configurer prerequisite.
- [Configuration provenance](reference/configuration-provenance.md) describes the
  headers, the Deploy signature and the `PROVENANCE_REQUIRED` refusal.
- Exception: a few Environment (Shaymin) steps act on AWS before a shared
  domain or key exists: creating the customer-account role
  `/prism/environment-target` and recording the region's API Gateway
  CloudWatch role, and a cold-start Bootstrap run. Only those need a selected
  AWS profile from an authorized technical operator. Account (Blissey)
  create-or-adopt provisioning goes through the Account HTTP API; a profile
  there is only for optional operator inspection.

## Derive pieces from product features

Load the product's `iterationGuide` from the catalog. Treat it as a capability
map, not an exact iteration count or a mandatory expansion of the user's scope.
Discover what exists, identify the requested missing/changed capabilities and
order usable increments by their dependencies. Explain the product with one
input/output example and a small diagram, then present the scoped feature plan.

Define each piece by a user-visible capability: “ingest a bulk file”, “configure
a trigger”, or “run a fallback flow”. Deliver the minimum implementation,
configuration, diagnostic output and deployment needed to use that capability
end to end. Split a piece that contains independently useful features, different
drivers/formats, or several concepts the person cannot inspect in one sitting.
Combine internal modules needed for one usable path; schemas, Lambda code, CDK,
tests and documentation are not automatically separate product pieces.

For a full product build or full product configuration walkthrough, retain
**at least four feature increments as a floor, never a target or maximum**.
The feature inventory determines the actual count, which may grow as dependencies
are discovered. Do not compress a product into four broad buckets or invent
features to reach a number. A scoped fix or configuration request uses only the
relevant capabilities and may need fewer pieces. Do not rebuild completed features
or create unrelated resources to pad the plan. Builder and configurer plans need
not have the same count: one implements capabilities, the other selects supported
configurations needed for the requested outcome.

Give each piece a stable feature ID, dependencies, a concrete usable result,
configuration variants, expected outcomes and its AWS inspection checkpoint.
Record a reason for splitting, merging, omitting or deferring mapped features.
Do not merge independently useful capabilities merely to reduce interactions.
Use `Piece i/N` with the current planned total; preserve IDs/evidence when changing
the order or count. For a capability missing from the map, add it to the scoped
plan after verifying that it belongs to this product and the authorized task.

Include a baseline, a materially different supported configuration and appropriate
negative/recovery cases **inside each feature's tests**. A corrected input,
repeated request, test-only rerun or final review is not another implementation
piece. Add a separate piece for recovery only when implementing a distinct
user-facing capability, such as configurable retry policy or replay control.
For a fixed configuration with no meaningful alternative, explain that boundary
and vary supported inputs without inventing a configuration surface. Pure
test-only requests exercise existing features without claiming implementation.

Repeat this loop for **each** iteration:

1. **Explain:** name the next usable piece, configuration change, expected result
   and one observable acceptance check. Demonstrate unfamiliar behavior with a
   small example or mock before implementing it.
2. **Implement and test:** change only this piece and run focused checks. Make
   this increment runnable in the authorized test environment. Add/discover
   correlation IDs and diagnostic output needed to inspect it. Keep later
   implementation pieces pending.
3. **Have the person use it:** give one copyable invocation and a small payload
   or fixture path. Have them run it and try the named configuration variant.
   Agent-run tests support this step; they do not replace the person's attempt.
4. **Guide AWS inspection:** provide the verified account/region, actual resource
   names and links, and at most three inspection steps using
   [the AWS inspection guide](reference/aws-inspection.md). Point to the exact
   execution/state and correlated logs, say what to look for, and distinguish
   success, expected rejection and unexpected failure. For a configurer, replace
   this with a product API read-back (see Configurer delivery).
5. **Collect feedback and close:** ask for the request/execution ID and one or
   two sentences about the output and named state/log event. Check that evidence
   against the expected result. Fix misunderstandings or defects and repeat the
   current check before advancing. Record cleanup and the accepted outcome.

**Stop before implementing the next iteration until the person has run the
current one, inspected AWS and supplied the requested observation.** A generic
"continue", silence, a local test pass or an agent-written summary is not that
observation. Ask only for the missing evidence; do not repeat completed steps.
While waiting, continue current-iteration diagnostics or harmless preparation,
but do not prebuild later iterations, even in another branch or subagent.

Keep each handoff concise: `Piece i/N — feature`, `Run`, `Expect`,
`AWS: open → inspect → compare`, `Reply with`. Resolve command arguments and
resource names from the environment; do not hand the person unresolved
placeholders or a wall of AWS instructions. Never ask them to paste secrets or
sensitive payloads. Keep existing deployment and production authorization rules.

Do not infer a shortcut from expertise, urgency, a narrow fix or "do the rest".
Only an explicit user instruction changing the iteration/checkpoint requirement
can override it; record the change and omitted evidence. Explanations and
read-only inspections are not implementation assignments. Resume previously
verified pieces instead of restarting the feature plan after every interruption.

## Keep progress visible

Maintain one row per iteration in the target repository or conversation:
iteration, stable feature ID, usable increment, dependencies, configuration/version, status, automated checks,
user-run request/execution ID, AWS resource/log reference, expected/actual result,
the person's observation, correction/cleanup and next step. Use `pending`,
`prepared`, `observed`, and `verified`. Mark `verified` only after the user's run,
AWS inspection and acceptance comparison. An unavailable environment, missing
log access or unsupported feature leaves the relevant checkpoint pending;
explain the concrete access or builder dependency instead of claiming completion.

For System, assign the mock scenario cases to the features they demonstrate in
[the System capability map](reference/iterations/system.md). Scenario/configuration
counts do not determine the implementation count; add cases for uncovered features.
Demonstrate the relevant orchestration, then run it on the actual framework
increment before building the next piece. Rerun cumulative acceptance at the end.
Configuration validity, local fixture checks, infrastructure synthesis, a
deployed mock execution, and a real integration are different evidence levels.

## Return

State the product and role, what the person can now do, changes and evidence,
current iteration/checkpoint, remaining gaps, and the next concrete step. Keep secrets out of
the progress record. When a builder changes an environment, use the selected
AWS profile and verify account and region first; never embed an individual's
profile or environment as the reusable default.
