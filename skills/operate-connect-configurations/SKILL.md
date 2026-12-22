---
name: operate-connect-configurations
description: "Onboard a partner exchange onto the deployed Connect service as configuration: understand the partner's data, locate production credentials, get dev credentials, select a safe test sample, write the flow, partner configuration, activation and job request, prove them on the dev stack, and hand them to the consuming product. Use when adding a partner, a partner API call, webhook, SFTP or bucket intake, file delivery, or lookup to Connect, or when testing or using an existing Connect configuration."
---

Use [the Connect capability map](../guide-product-work/reference/iterations/connect.md). Derive the feature pieces from scope and dependencies, then apply the work below within each piece; require a user-run configuration, AWS inspection and feedback before starting the next implementation piece.

Follow [guide-product-work](../guide-product-work/SKILL.md). Wingull configures Connect; Lapras owns missing capabilities and defects.

# Operate Connect Configurations

Use `wingull`. Connect is deployed; this skill turns a partner exchange into
Connect configuration and proves it on the dev stack. The configuration
language lives in [build-connect-product](../build-connect-product/SKILL.md):
[flow spec](../build-connect-product/reference/flow-spec.md),
[blocks](../build-connect-product/reference/blocks.md),
[use cases](../build-connect-product/reference/use-cases.md). The Connect
repository that deploys the target stack is authoritative for
`contracts/flow.schema.json`, `contracts/examples/` and the dev runbook.

When a person is working with you, present every step through
[guided learning](reference/guided-learning.md): plain words, one action per
message, and zsh commands they run on their own Mac.

Work through the eight steps in order. Record each step's output in the run
report ([template](reference/run-report.md)) before moving on.

## Memoryless rule

Every Connect configuration is memoryless. Each job is fully described by its
request parameters (source scope plus a time window, or explicit item ids); it
fetches, lands and replies, and nothing depends on state saved by a previous
job.

- Never design a flow that needs a stored cursor, position or sync token
  carried between jobs (Gmail `historyId`, Calendar `syncToken`, Drive
  `pageToken`/changes token). Pagination inside one job is fine.
- Re-running the same request lands the same content under the same
  deterministic `transaction_id`.
- Deduplication across overlapping windows belongs downstream: Persist writes
  by identity (natural keys such as `Message-ID` + mailbox), not Connect.
- Use the `LIST`/drop-zone `Ledger` only to skip already-landed files for file
  sources. It is per-item file dedupe, not a cursor.
- Do not move the state into System either: it has no flow-usable key/value
  state (only 30-day idempotency keys and ordered-trigger lanes).

## 1. Understand the data

Answer these from the product's code, the partner's documentation and the
user. Ask only for what you cannot recover.

- **Consumer.** Which product receives the result, and how: HTTPS callback,
  Step Functions task token, or activation subscriber.
- **Direction and trigger.** Pull (schedule), push (partner webhook or drop into
  a Connect drop zone), on demand (job or lookup), or delivery (product uploads
  a file, Connect puts it at the partner).
- **Transport.** `http`, `sftp`, `azure_blob`, `s3` (partner-owned) or
  `drop_zone`; host or account, paths or endpoints, pagination, rate limits,
  static-IP allowlisting.
- **Auth.** Profile (API key header, basic, bearer, OAuth client credentials,
  OAuth refresh token for one user's grant, service-account JWT bearer acting
  as a user, SFTP password or private key, assume role with external id, PGP
  keys). For a user-scoped API, record which user or users Connect acts as.
- **Shape.** For each object: format, field names as the partner really sends
  them, size range (p50, max), counts per run, encoding (base64, PGP, zip),
  naming pattern, and how the partner marks "already processed" (archive
  folder, delete, nothing).
- **Volume and timing.** Items per run, run frequency, deadline, latency need.
- **Idempotency.** What identifies a duplicate (path plus ETag or size, a
  partner id, a transaction id) and the natural key the consumer writes by
  downstream.
- **Time filter.** Whether the source queries by time or modification
  (`modified_since`, `after:`, `updated_min`), and its granularity.

Read one real example of every object before writing configuration. Field
names in partner documentation are often wrong; the observed payload wins.

Then classify:

| Finding | Deliver |
| --- | --- |
| Pattern matches a reference flow in `contracts/examples/flows/` | Partner configuration + activation or job request; flow unchanged |
| Known verbs and options compose it | A new flow, validated and tested like a reference flow |
| Needs a saved cursor or position between jobs | Not a Connect gap; redesign as a memoryless pull (or a self-contained push) in step 2 |
| Cross-job dedupe of records | Persist identity downstream, not Connect |
| Subject or mailbox allowlist | Fixed in the configuration's `parameters` pattern or scope (a pull iterates a configured list); not a `lapras` gap |
| Hits a [known Connect gap](../build-connect-product/reference/use-cases.md#6-known-connect-gaps) | Use its recorded workaround and note it in the bundle README; do not re-raise it to `lapras` |
| Connect cannot perform the single fetch, call or land itself: a missing driver, auth profile, verb or option, or a defect (for example decoding an inline base64 field to JSON) | Stop; hand to `lapras` with the data profile and the smallest failing request |
| Parsing, classification, graph writes, events | Not Connect; the product owns it after the reply |
| Human-approval wait (a reviewer completes a task) | `POLL` a `GET` with `Until` on the completion flag, `IntervalSeconds` up to 3600, a state `Retry` on `Connect.Throttled`, `Connect.Timeout` and `Connect.TransientFailure`, the body saved with `SaveOutputTo: $.vars.<name>` and narrowed with the partner's field selector. When the caller's run is capped (System runs at 86400 s), wait in rounds: each round ends `FAILED` with `errors[0].code` `PollExhausted` (phase `poll`, `values` `{}`) and the caller starts the next round with a new `transaction_id` |

## 2. Decide push or pull

Choose and record exactly one ingestion mode per partner configuration before
configuring anything:

- **Pull (default).** A scheduled job over an overlapping window (window at
  least twice the interval, for example every 30 minutes over the last 60)
  using the source's time or modified filter. Use it whenever the source
  supports time- or modified-based queries. Backfill is the same pull with a
  larger window.
- **Push.** Only when each event is self-contained: the payload carries the
  full record, or a stable id fetched directly with no prior state (an S3 or
  drop-zone object created, a webhook whose body is the record or a direct
  resource URL). Require a deterministic `transaction_id` and a fast plain
  success reply.
- **Reject push** when the event is only a change signal that needs a previous
  cursor (Gmail Pub/Sub `{emailAddress, historyId}`, Drive changes, Calendar
  sync tokens). Use pull, or a source-side full-content copy (for example a
  Workspace routing copy to SES → S3, read by an `s3` connection).

For a self-contained push from a queue (for example Pub/Sub carrying a Meet
transcript name), use a push subscription with payload unwrapping
(`--push-no-wrapper --push-no-wrapper-write-metadata`) and OIDC push
authentication, received by a `signed_token` webhook and a webhook activation
([signed-token push source](../build-connect-product/reference/use-cases.md#signed-token-push-source)).
The queue acknowledges on Connect's 2xx.

When the partner creates webhooks through its own API and gives each one a
secret in a handshake (Asana), receive them with an `hmac_sha256_handshake`
webhook and a webhook activation
([handshake-secret push source](../build-connect-product/reference/use-cases.md#handshake-secret-push-source)).
Register hooks with an operator script the credential owner runs, because
Connect cannot put the registration token into the create request's body.

Record the decision in the bundle README's `## Ingestion` section: mode, why,
schedule and window or event source, idempotency key, downstream dedupe key
and backfill method. The builder and operator run from this record.

```markdown
## Ingestion
- Mode: pull — Gmail push carries only `historyId` and needs the previous one
- Schedule / window: `*/30` cron, `after:` = scheduled time − 60 min, per configured mailbox
- Idempotency key: `transaction_id` = `<configuration_id>-<mailbox>-<window_start>`
- Downstream dedupe key: `Message-ID` + mailbox (Persist identity)
- Backfill: same request with a larger window
```

## 3. Locate production credentials

- Find where the production values live today (the Account product, or the
  consuming product's CDK or config) by asking their owner or reading code.
  Record the source, its owner and the keys it holds. Do not read Secrets
  Manager, SSM or stack outputs yourself, and never read values into the
  conversation.
- Record the partner's side of auth: allowlisted IPs (Connect egress must be
  added), host key fingerprint, OAuth token URL, granted scopes (for a service
  account, the domain-wide-delegation grant on its client id), role ARN and
  external id. Check every pair in the
  [values-that-must-match checklist](reference/dev-runtime.md#values-that-must-match).
- Plan the production Connect credential: its name, profile and keys, and
  whether it is imported from Account or set with `PUT`. Do not set production
  credentials until a production Connect stack exists and the user approves.

## 4. Get dev credentials

Prefer, in order:

1. **Partner QA or sandbox** credentials. Have their owner set them as a
   Connect credential with `PUT /connect/partners/<partner>/credentials/<name>`
   (`{profile, values}`), piping values from their terminal into the keyed
   request without printing them. Use `POST .../import` from Account only when
   the target ships that route (Connect main does not). Confirm with `GET`
   that `state` is `SET`, every key of the profile is `true` and `used_by`
   lists the expected configurations. Never paste tokens, refresh tokens or key files into chat,
   logs or evidence.
2. **Partner production, read-only**, only with explicit user approval, only
   GET/LIST operations, and only when no QA exists.
3. **A test partner you control**: a Connect-owned Transfer Family SFTP server,
   a prefix in the dev drop zone, or an HTTPS fake returning the partner's
   real field names. Use it for anything that writes, sends or deletes at the
   partner.

When the vendor has no sandbox (Quiq), dev sends use its production account
and rate limit and reach real phones: with the user's approval, send only to
approved test phones, never push the vendor into throttling, and prove 429,
5xx and auth failures with the test partner (3).

Keep scripts idempotent (`PUT` replaces; never create a second credential for
the same purpose), tag infrastructure you create `connect:verify=dev`, and list
what you created. See [dev runtime](reference/dev-runtime.md) for the credentials
API, SFTP connectors and cross-account roles.

## Credential ownership and sharing

Applies where the deployment enforces per-user checks; confirm it first and
report a gap to `lapras` otherwise. A credential's owner is fixed when it is
created and decides who can start a flow that uses it:

| Created | Owner | Who can use it |
| --- | --- | --- |
| With the environment key | The environment | The environment key and administrators; others only after an administrator shares it |
| By a signed-in person, administrators included | That person | That person; others only after the owner shares it. Never an administrator or the environment key |

- Choose the owner on purpose. Use the environment key for a credential that
  schedules, drop zones or webhooks need, because those run as the environment
  and cannot use a personal credential. Have the person set their own credential
  when only they should run the flow.
- To share: the owner (or an administrator, for an environment credential) asks
  `doublade` to grant the other person or role `use` on the named credential
  through the Access API. Sharing never shows the value and can be revoked the
  same way.
- Verify a share by having the other person start the flow: it runs after the
  grant and is refused, with no partner call, after it is revoked.
- A refusal that names a credential means the caller may not use it. Do not
  widen a role, copy the secret into a second credential or switch to the
  environment key to get past it; ask the owner to share.
- An administrator can read a personal credential's metadata, and remove it
  once no configuration, webhook or activation names it, for example when its
  owner leaves. An administrator cannot use it, share it or change its value.
- A name a configuration already uses and nobody has set can be set only with
  the environment key. For a personal credential, have its owner create it
  first, then name it in the configuration.
- No read returns a value, to anyone.

## 5. Select the test sample

Pick the smallest sample that exercises every branch of the flow:

- **Typical**: 2-5 real items of normal size.
- **Largest**: the biggest real item, to check `MaxInlineBytes`, Lambda memory
  and timeouts (inline lookups must fit under the flow's cap).
- **Non-matching**: an object the `Match` must skip (a readme, a wrong
  extension).
- **Duplicate** (file flows with a `LIST`/drop-zone `Ledger` only): the same
  object again, to prove the ledger lands it once.
- **Boundary** (pull flows): a record inside two overlapping windows, to prove
  neither window misses it.
- **Replayed event** (push flows): the same event delivered twice.
- **Broken**: one item the partner or Connect must reject (corrupt PGP, missing
  body, 403 debt) to prove a clean per-item failure and a `PARTIAL` job.
- **Empty**: a run with nothing to fetch.

Rules for the sample:

- Use QA or synthetic identifiers. Never use a real customer for anything that
  sends, pays or writes at the partner.
- Record each item's expected outcome and checksum before running.
- Keep PII out of the report: identifiers and hashes only.
- Put fixtures in the test partner, not in Git, unless they are synthetic.

## 6. Write the configuration

- Start from the closest reference flow and example partner configuration.
  Keep the flow unchanged when it fits; put tenant specifics in the partner
  configuration's `connections` and `parameters`.
- Name one partner configuration per system and vendor,
  `<system>-connect-<vendor>-configuration` (for example
  `sms-connect-quiq-configuration`), with the environment only in its
  `environment` field, and point every `credential` at a dev credential set in
  step 4.
- Put the pull window (or the explicit item ids) in the request, never in a
  value saved by an earlier job, and derive `transaction_id` from the
  configuration, scope and window start.
- Create schedule activations with `"enabled": false` and a cron that never
  fires (`0 5 1 1 ? 2099`); the test enables and fires them explicitly.
- Set `limits` on every new flow, `Concurrency` on every `Map`, and an explicit
  `Overwrite` on every `PUT`.
- When a `CALL` sets `Subject` from `$.request`, pin that field in the flow's
  `parameters` schema with a `pattern` for the allowed users (for example
  `^[^@]+@example\.com$`, or an explicit alternation of the configured
  mailboxes). The pattern is the allowlist; never leave the field open.
- Arrays in `Body` and `Query` are sent literally: `["$.partner.x"]` sends the
  string `$.partner.x`. To send an array, point a whole field at a path that
  resolves to one (`"projects": "$.partner.projects"`) and put the array in the
  partner configuration (`"projects": ["{{parameter:<name>}}"]` with a parameter
  such as `projectGid`; Deploy
  substitutes placeholders in the text, so array elements work). Never split
  one create into create + attach to work around arrays: a failed second call
  leaves an orphan.
- On a create, ask the partner for what the caller needs (Asana
  `opt_fields=gid,permalink_url`) and `Extract.Save` it. `values` is exactly
  `$.vars` without `__` keys, so name saved fields as the caller's contract.
- A flow's `partner_parameters` with `additionalProperties: false` must declare
  every parameter the partner configuration carries, in every flow bound to it,
  used or not.
- `dry_run.response_body` comes back as `values.dry_run`, not as `values`;
  shape it like the flow's real `values`.
- A job stopped by `limits.timeout_seconds` sends no reply (only lookups are
  marked `FAILED` on timeout). For a flow whose caller waits on a callback, the
  flow must end itself first. Size the worst case, including Connect's default
  retries (6 attempts, 2 s × 2ⁿ capped at 60 s, about 2 min per call, and up to
  about 122 s of Lambda service retries):
  `(MaxAttempts − 1) × IntervalSeconds + MaxAttempts × (retries × HTTP timeout
  + retry waits + ~122 s) < limits.timeout_seconds < caller wait − 300 s`.
- A state's own `Retry` is evaluated before Connect's default retries, and Step
  Functions uses only the first matching rule, so an authored rule replaces the
  default for its errors. Keep it short inside a deadline.
- Send through a provider (SMS, email, any `CALL` that makes the partner act)
  at most once: set `Idempotency.KeyPath` to the caller's key, pass that key to
  the vendor where it takes one (Quiq `searchId`), and add
  `"Retry": [{"ErrorEquals": ["Connect.Timeout", "Connect.TransientFailure"], "MaxAttempts": 0}]`.
  Those errors mean the outcome is unknown; the caller never resends
  automatically and checks the vendor by the key first. A vendor may reject
  inside a 2xx answer (Quiq `{valid: false, errorCode: 24002, id: null}`):
  save the whole answer, branch on `accepted`, and never require the message
  id on a rejection. See `provider-send-and-confirm`.
- When the partner addresses resources by multi-segment names (for example
  `conferenceRecords/<id>/transcripts/<id>`), fill one `{+name}` placeholder
  and pin the name's shape in `parameters`; use `{name}` for single segments.
- Validate every document with the Connect repo's spec module (the same
  schema and semantic checks the API applies) before touching dev. Kinds:
  `Flow`, `PartnerConfiguration`, `Activation`, `JobRequest`,
  `ResultManifest`. From the Connect checkout:

```bash
cat > validate.tmp.ts <<'EOF'
import { readFileSync } from "node:fs";
import { checkFlowSemantics, validateDocument } from "./src/spec/index.js";
const [kind, file] = process.argv.slice(2) as ["Flow", string];
const result = validateDocument(kind, JSON.parse(readFileSync(file, "utf8")));
const issues = result.ok ? (kind === "Flow" ? checkFlowSemantics(result.value) : []) : result.issues;
console.log(JSON.stringify(issues, null, 2));
process.exit(issues.length ? 1 : 0);
EOF
npx tsx validate.tmp.ts Flow <flow>.json   # prints [] and exits 0 when valid
rm validate.tmp.ts
```

- Run `npm run check` in the Connect checkout when you add a new flow to
  `contracts/examples/`.

- Add new flows as local proofs first: run them against the stand-ins
  (`npm run fakes`, `npm run test:integration`) until they pass.

## 7. Run it in dev

Follow [dev runtime](reference/dev-runtime.md) for the shared-domain API, its
`x-api-key` and triggers.

1. Confirm the shared domain and key reach Connect: a `GET` of a known
   activation by name answers `200` or `404`, not `403`.
2. **Test only, on your own dev/test stack:** register the flow (`POST /connect/flows`)
   if it is new, then put the partner configuration and activation directly, with
   the source headers ([Configurer delivery](../guide-product-work/SKILL.md#configurer-delivery)). These direct writes
   prove the configuration; they are not its delivery (step 8).
3. Trigger exactly as production will: enable and fire the schedule, drop the
   object in the drop zone, post the partner webhook, or start the job or
   lookup with a verification callback. For a `signed_token` webhook, enable
   the activation before pointing the partner's push at it, then send one real
   signed event; a hand-made token cannot pass.
4. Poll `GET /connect/jobs/{job_id}` until it is terminal. Check:
   - status (`SUCCEEDED` or the expected `PARTIAL`) and per-item errors;
   - the manifest validates against `#/$defs/ResultManifest`;
   - landed files' checksums equal the sample's;
   - the reply arrived and its signature verifies;
   - file flows with a `Ledger`: a rerun lands nothing new;
   - pull flows: the boundary record lands in both overlapping windows, a
     re-run of the same request gives identical content (sha256) and the same
     `transaction_id`, and the duplicates share one downstream identity key;
   - push flows: replaying the same event yields the same `transaction_id`
     and no second run;
   - no credential value appears in the manifest, reply, logs or API responses.
5. Record latencies (p50, p95 for lookups), durations, counts and job ids.
6. Disable the activation, remove test-partner objects, delete test
   credentials no configuration still names, and delete temporary
   infrastructure (Transfer Family servers bill hourly).

When a run fails, read the job's `error_code` and per-item errors from
`GET /connect/jobs/{job_id}` before changing anything. Fix configuration
yourself; hand Connect defects to `lapras` with the execution ARN and the
smallest reproducing sample.

## 8. Hand off and use

- Deliver the configuration as a pull request to the bundle repository created
  from `prismteam-ai/configuration-bundle-template`, following
  [the configuration-bundle handoff](../build-product-deployer/reference/configuration-bundles.md#target-api-and-authoring-handoffs):
  its CI publishes the bundle on merge, Registeel confirms the publish and
  Skarmory subscribes it. Before opening the PR:
  - Deploy `PUT`s each committed activation as-is (only a `flow_version` of a
    flow in the same bundle is replaced). Every activation that runs live uses
    `"enabled": {{parameter:<name>}}` (a parameter such as `activationsEnabled`)
    with default `"false"`;
    Skarmory sets `"true"` in the environments where it must run. A committed
    literal `"enabled": false` disables the live activation of that name.
  - Build requires a `default` on every bundle parameter, and the Marketplace
    review installs the defaults. Give environment-specific values such as a
    `subscriberUrl` a harmless default (for example
    `https://partner.example.invalid`) and list them for Skarmory, who sets the
    real values in the subscription's `configuration`.
- After the install, read each document back by name (Connect has no list
  routes) and compare it with the bundle. Read each activation back and confirm
  `"enabled"` matches the environment. Disable test-only activations the
  bundle does not own; Connect has no delete API.
- Give the product the job contract it calls: route, `configuration_id`,
  request payload, callback or subscriber, the reply shape and file pointers,
  and the error codes it must handle.
- Tell the caller that a repeated `transaction_id` returns the first job and
  neither attaches the new callback nor resends the reply. A caller that
  retries or redrives a WaitForCallback step with the same id waits forever.
  Its wait must cover the flow's `limits.timeout_seconds`, it must not retry on
  its own timeout, and it must use a new id per intended job (open once, then
  one id per await or return round). Connect replies with SendTaskSuccess even
  for `FAILED` jobs, so callers check `status`.
- Add the dev configuration and its test to the Connect repo's dev suite
  (`test/dev/`, `docs/runbooks/dev-verification.md`) so CI keeps proving it.
- List the production steps: production credentials set or imported, partner
  allowlisting of production egress IPs, the production partner configuration
  and activation with the real cron in the bundle, and Skarmory setting
  `activationsEnabled: "true"` in that environment's subscription before the
  placeholder revision installs.

## SES email partner

Email goes out through SES via Connect, in the same AWS account as Connect. Configure it from the reference documents in `skills/build-connect-product/reference/examples/` (`partners/ses-dev.json`, `flows/ses-event-setup.json`, `flows/ses-send.json`, `activations/ses-events-drop.json`); the target Connect must have `aws_sigv4` and its SES roles (Connect main `7bd15e1` or later), or hand the gap to `lapras`.

```text
Transform --HTML text--> System --ses-send job (html inline)--> SES --events--> Firehose --.jsonl--> drop zone ses/events/
                                                                                            |
System subscriber <--signed reply (file pointer)-- partner-drop-receipt job <--activation---+
```

1. **Partner configuration.** Partner `ses`; connections `ses` (`https://email.<region>.amazonaws.com`, `aws_sigv4`, `service: ses`) and `firehose` (`https://firehose.<region>.amazonaws.com`, `aws_sigv4`, `service: firehose`), both with `role_arn` `arn:aws:iam::<account>:role/connect-<stage>-ses`; drop zone `drop` with `prefix: events/`. `parameters`: `configuration_set` and `delivery_stream` (must start `connect-<stage>-`), `event_destination`, `event_types` (every type except `OPEN` and `CLICK` unless asked), `drop_zone_bucket_arn`, `drop_zone_prefix: ses/events/`, `error_prefix: ses/errors/` (outside the events prefix, or failed deliveries reach the subscriber), the two service role ARNs (`connect-<stage>-firehose-drop-zone`, `connect-<stage>-ses-events`) and `buffer_seconds` (60). Get the account, stage and drop-zone bucket name from the person who deployed Connect; do not read stack outputs yourself.
2. **Set up once.** Register `ses-event-setup` and run one job (`request_payload: {}`). It creates the configuration set, the Firehose stream (waits until `ACTIVE`) and the event destination, only when missing; a second run creates nothing. It treats any existing event destination on the set as done, so keep the set for Connect only.
3. **Send.** Register `ses-send`. For each email the caller starts a job with `send_key`, `from` (a verified identity), `to` and `reply_to` (lists), `subject`, `html` (the HTML body as text: a System step passes Transform's rendered output straight in; the whole `request_payload` is limited to 240 KiB), `text`, `headers` (`List-Unsubscribe`, `List-Unsubscribe-Post`) and `tags` (must include `{"Name": "send_key", ...}`). The result's `values.message_id` is SES's id. Errors are Connect codes: `Throttled` (retried; nothing sent), `AuthFailed`, `UnexpectedStatus` (SES's reason, addresses redacted), `Timeout`/`TransientFailure` (outcome unknown, not retried), `ValidationFailed`. A repeated `send_key` returns the first result without calling SES; after an unknown outcome the caller never resends automatically (the provider-send rule in step 6).
4. **Receive events.** Activation on `partner-drop-receipt` (pinned version) with trigger `{type: drop_zone, connection: drop, match: {Pattern: "*.jsonl"}, ledger: {Key: [path, etag]}}` and subscriber `<systemApiUrl>/subscribers/<name>` signed with the `subscriber-signing` credential (System's subscriber secret). Only files that land after it is enabled start jobs. Each file holds several sends and event types and may repeat an event: the System flow splits and dedupes (`message_id`, `eventType`, event timestamp).
5. **Test in dev** with SES mailbox simulator addresses only (`success@`, `bounce@`, `complaint@simulator.amazonses.com`): expect Send and Delivery, Bounce, and Complaint events in the files the subscriber receives, within a few minutes. Keep production off: no production partner configuration, activation or subscription until approved.

## Retire a subject user

`Connect.AuthFailed` `invalid_grant` on an `oauth2_jwt_bearer` token, while
other users in the same domain succeed on the same run, means that one subject
account was deleted, suspended or renamed. Delegation and scopes are fine
(prismteam-ai/connect-google#11). Retire the user:

1. Disable their activations live with `POST /connect/activations/{id}/disable`
   on the IAM Connect API. The route is IAM-only, so an operator with Connect
   IAM access runs it.
2. Set `enabled: false` for the user in `configurations/meet-users.json` in the
   connect-google repo, so a reinstall does not turn them back on.

## Return

Return the run report: classification, data profile, credential sources and
Connect credentials set (names and key names only), sample and expected outcomes, configuration documents with
validation output, dev evidence, cleanup, defects handed to `lapras`, and the
production steps.

## Configuration bundles

Read [the shared configuration-bundle contract](../build-product-deployer/reference/configuration-bundles.md) when this work involves configuration bundles.
Author pinned configuration documents that name credentials and never carry their values; preserve partner validation and keep registration separate from activation and traffic. Deliver them through the bundle PR in step 8; direct API registration is for testing on your own dev/test stack only.

## Configuration provenance

Follow [configuration provenance: repo-linked Deploy installs](../guide-product-work/reference/configuration-provenance.md).
Do not write configuration directly to the Connect API in an environment; ship it
through its configuration repository, Build, Marketplace and Deploy. Expect
400 `PROVENANCE_REQUIRED` where the install sets `ConfigurationProvenance` to
`Enabled`. To test in dev, install through Deploy or set the dev stack to `Warn`.
