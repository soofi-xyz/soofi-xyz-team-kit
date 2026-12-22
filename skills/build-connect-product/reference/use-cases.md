# Connect — use cases and reuse evidence

This catalog maps the inbound paths observed in three Spring-Oaks-Capital-LLC
products to Connect flows. It is the acceptance set for the block catalog: every
in-scope path must be expressible with the verbs, drivers and options in
[blocks.md](blocks.md), and every out-of-scope path must stay out.

Evidence comes from reading the repositories on 2026-09-24 (no live AWS checks):
`sms-workflow` (SMS, codename Kadabra), `claydol-agent` (DSA workflows), and
`m2d-pipeline` with `seller-media-transfer-workflow`,
`seller-media-transfer-m2d-trigger` and `seller-media-upload-workflow` (M2D).
Interprose table ingestion (the `stage` lineage) is specified in
[table-ingestion/PRD.md](table-ingestion/PRD.md).

## 1. In scope: external systems

| Product | Path today | Flow | Connection types | Trigger |
| --- | --- | --- | --- | --- |
| SMS | Quiq delivery webhook `POST /quiq/feedback` | [partner-webhook-receipt](examples/flows/partner-webhook-receipt.json) (batched), or [provider-send-and-confirm](examples/flows/provider-send-and-confirm.json) if Connect also sends | `http` | `webhook` / `api` |
| SMS | Interprose account check for the LiveVox payment link (p95 < 1 s) | [interprose-account-lookup](examples/flows/interprose-account-lookup.json) | `http` | `api` (lookup) |
| SMS | Quiq BI JSON exports written to an S3 bucket | [partner-drop-receipt](examples/flows/partner-drop-receipt.json) | `drop_zone` | `drop_zone` |
| DSA | Partner spreadsheets in Azure Blob, one container per DSA, hourly poller with etag ledger and cutoff | [partner-file-intake](examples/flows/partner-file-intake.json) | `azure_blob` | `schedule` |
| DSA | Interprose reads and write-backs (account form, payment plans, notes) | `CALL` flows with `Idempotency` | `http` | `api` |
| DSA | Delivery of results to partner SFTP and Azure `FROM_SOC` | [partner-file-delivery](examples/flows/partner-file-delivery.json) on the partner's `outbox` connection | `sftp`, `azure_blob` | `api` |
| M2D | Interprose documents per account/debt (list, then base64 document bodies) | [interprose-debt-documents](examples/flows/interprose-debt-documents.json) | `http` | `api` |
| M2D | Operator document-ID list | Same flow; M2D passes the IDs in `request_payload` | `http` | `api` |
| M2D | Interprose customer S3 bucket via cross-account role | [partner-bucket-objects](examples/flows/partner-bucket-objects.json) | `s3` (`assume_role`) | `api` |
| M2D | Seller SFTP drops, PGP-encrypted | [encrypted-file-intake](examples/flows/encrypted-file-intake.json) | `sftp` | `schedule` |
| M2D | Elevate Azure Blob container | [partner-file-intake](examples/flows/partner-file-intake.json) with [elevate-prod](examples/partners/elevate-prod.json) | `azure_blob` | `schedule` |
| M2D | Upload of classified files back to Interprose and to seller Azure reporting | `CALL` (`RequestFormat: multipart`) / [partner-file-delivery](examples/flows/partner-file-delivery.json) | `http`, `azure_blob` | `api` |
| Email | Set up SES event delivery in Connect's account: configuration set, Firehose stream into the `ses` drop zone (`ses/events/`), event destination; creates only what is missing | [ses-event-setup](examples/flows/ses-event-setup.json) with [ses-dev](examples/partners/ses-dev.json) | `http` (`aws_sigv4`) | `api` |
| Email | Send one prepared email through SES; the caller passes the HTML as text in the request (for example Transform's render output, passed on by a System step); message id back | [ses-send](examples/flows/ses-send.json) with [ses-dev](examples/partners/ses-dev.json) | `http` (`aws_sigv4`) | `api` |
| Email | Hand each landed SES event file (newline-delimited JSON, mixed event types, possible repeats) to the System subscriber | [partner-drop-receipt](examples/flows/partner-drop-receipt.json) with [ses-events-drop](examples/activations/ses-events-drop.json) | `drop_zone` | `drop_zone` |

The two Azure intakes share one flow. Claydol and `seller-media-transfer-workflow`
each hand-built that poller today; Connect replaces both with configuration.

## 2. Out of scope: internal systems

| Product | Path | Owner |
| --- | --- | --- |
| SMS | Persist Gremlin enrichment reads | Product, through the Persist skill |
| SMS | Transactional Postgres templates → GitHub PR | Product |
| SMS | Campaign CSV intake that starts orchestration | Product |
| SMS | Parsing Quiq events, SendContext correlation, `GraphFactProduced` publication | Product (after Connect's reply) |
| DSA | Jigglypuff content-generation callback | Product (internal service) |
| DSA | S3 ObjectCreated trigger after DataSync | Replaced by the Azure intake flow |
| DSA | Layout detection, Bedrock Input QC, SSN hashing, Filter, offers | Product |
| M2D | `ElevateMediaLanded` EventBridge event and M2D start | Product reacts to the subscriber reply |
| M2D | Persist classification reuse | Product |
| M2D | Archive unpacking, text extraction, Textract, Bedrock classification | Product |

## 3. Reuse test

Use these as design checks when changing the catalog. Each must stay at the
listed cost.

| Next use case | Cost |
| --- | --- |
| New DSA on Azure Blob | Partner configuration + activation |
| New DSA on SFTP instead of Azure | Partner configuration + activation ([dsa-sftp-prod](examples/partners/dsa-sftp-prod.json)) |
| New seller with PGP drops on SFTP or Azure | Partner configuration with a `keys.transfer` reference |
| Another SMS or dialer provider with status webhooks | New flow from existing verbs |
| Partner API returning paged JSON | `CALL` + `Paginate` |
| Seller on Box, Google Drive or FTPS | One driver; every file verb and flow works with it |
| Partner with unusual signed-request auth | One auth profile on `http` |
| Partner API acting for a user (refresh token or service account with delegation) | Partner configuration with `oauth2_refresh_token` or `oauth2_jwt_bearer` (§5) |
| Partner pushing self-contained events with a signed OIDC token (for example Pub/Sub push) | Partner configuration with a `signed_token` webhook + webhook activation (§5) |
| Partner that creates webhooks through its own API and gives each one a secret in a handshake (for example Asana) | Partner configuration with an `hmac_sha256_handshake` webhook + webhook activation (§5) |
| Mailbox or API source whose push carries only a change cursor (for example Gmail) | Memoryless overlapping-window pull: partner configuration + schedule activation (§5) |

## 4. Known product-side follow-ups

Adopting Connect moves these responsibilities into products; list them in the
migration plan for each product rather than into Connect:

- Kadabra consumes batched Quiq webhook and drop-zone replies and keeps its own
  pending-event correlation.
- Claydol receives landed file pointers from the intake activation and keeps
  layout checks and Input QC.
- M2D subscribes to seller and Elevate intake replies and starts its own
  preprocessing; unpacking stays in M2D.

## 5. Generic patterns

These patterns are tenant-neutral. The Google Workspace examples use fake
values; they show the configuration shape, not an observed deployment.

### OAuth2 delegated sign-in

A partner API returns data that belongs to one user, so Connect must call it as
that user. Implemented in Connect main (PR #29); no live run is recorded here.

| Situation | Auth profile | Credential keys | Connection settings |
| --- | --- | --- | --- |
| One user granted access once (consent screen) | `oauth2_refresh_token` | `client_id`, `client_secret`, `refresh_token` | `token_url`; leave `scopes` off for Google |
| An administrator delegated scopes to a service account for the domain | `oauth2_jwt_bearer` | `client_email`, `private_key`, `private_key_id` (the service-account key file's names) | `token_url`, `scopes`, default `subject`; optional `audience` |

Example: Google Workspace APIs with domain-wide delegation. The partner
configuration [workspace-meet-prod](examples/partners/workspace-meet-prod.json)
binds the Meet API with `oauth2_jwt_bearer`; the flow
[meeting-transcript-entries](examples/flows/meeting-transcript-entries.json)
reads one transcript's entries as the user named in the job request
(`Subject: "$.request.user"`), with the user pinned to the domain by the flow's
`parameters` schema. It takes the transcript's full resource name
(`conferenceRecords/<id>/transcripts/<id>`, as the event carries it) in one
`{+transcript}` path placeholder (Connect main, PR #26), so the consumer passes
the name through unchanged.

- Keep the connection's `scopes` within the scopes granted to the service
  account's client id in the domain-wide-delegation grant; a scope outside the
  grant fails the token request (`AuthFailed`, `unauthorized_client`).
- Connect does not restrict which subject a job may name. Pin the user field in
  the flow's `parameters` schema; an engine-level subject allowlist is a
  Connect builder follow-up.

### Signed-token push source

A partner pushes events to Connect and proves its identity with a signed bearer
token (OIDC) instead of a shared secret. Implemented in Connect main (PR #30)
as the `signed_token` webhook scheme; no live run is recorded here.

Example: Google Workspace Events (for example Meet
`google.workspace.meet.transcript.v2.fileGenerated`) published to a Pub/Sub
topic, delivered by a **push** subscription to
`POST /connect/webhooks/workspace-meet-prod/events`:

- Create the push subscription with payload unwrapping
  (`--push-no-wrapper --push-no-wrapper-write-metadata`) and push
  authentication by a dedicated service account, so the body is the event JSON
  itself and the `Authorization` header carries a Google-signed OIDC token.
- Configure the webhook with `signed_token`: issuer, Google's JWKS, the push
  audience and `required_claims` pinning the push service account's `email`
  and `email_verified` ([workspace-meet-prod](examples/partners/workspace-meet-prod.json)).
- Run the reference [partner-webhook-receipt](examples/flows/partner-webhook-receipt.json)
  flow unchanged through a batched webhook activation
  ([workspace-transcript-events](examples/activations/workspace-transcript-events.json)).
  The subscriber parses each event, dedupes and calls
  [meeting-transcript-entries](examples/flows/meeting-transcript-entries.json)
  with the transcript name from the event and the subscription's user.
- Pub/Sub acknowledges on any 2xx. While the activation is enabled, the flow's
  webhook answers `202` for every authorized event; with no enabled activation
  Connect answers `404`. A `404`, `401` (bad token) or `503` (key endpoint
  down) makes Pub/Sub redeliver, so enable the activation before creating the
  push subscription and attach a dead-letter topic.

Caveats:

- With unwrapping, the event type and message id move to `ce-*` and
  `x-goog-pubsub-*` headers. Connect uses webhook headers only for auth, so
  trigger events do not carry them: filter on the body's shape and dedupe in
  the consuming product.
- Confirm in one dev run that push authentication still sends the token with
  unwrapping enabled, and record the `iss` value Google sends.

Pull subscriptions are not supported for this source today: a pulled Pub/Sub
message carries the event as base64 in `message.data`, and Connect has no step
that decodes an inline base64 field to JSON, no `[*]` array projection in
`Extract.Save` to collect the `ackId`s, and so no way to acknowledge. Both
gaps belong to the Connect builder; do not work around them in a flow.

### Handshake-secret push source

A partner creates webhooks through its own API and hands each one its own
secret in an unsigned handshake. Implemented in Connect main (PR #50) as the
opt-in `hmac_sha256_handshake` webhook scheme
([flow-spec.md](flow-spec.md) §2). connect-slowking (partner
`asana-slowking`) is the first configuration; its live dev run is pending.

Example: Asana story and task events for a set of projects.

- Set the registration token through the credentials API as a `webhook_secret`
  credential (for example `asana-slowking-registration`) and name it in the
  partner configuration's `webhooks.events.auth`. Connect writes each per-hook
  secret itself on handshake; never set those by hand.
- In the flow, set `webhooks.events.response` to
  `{"accepted_status": 200, "unmatched_status": 200}` and land the delivery
  body unchanged; enable a webhook activation before registering hooks.
- Register one Asana webhook per project (and one per workspace for new
  projects), each with target
  `.../connect/webhooks/asana-slowking/events?registration=<token>&hook=<name>`
  and a distinct hook name (for example `p-<project gid>`, `w-<workspace gid>`).
  Every handshake needs the token; there is no first-hook exception.
- Creating the webhook is an Asana `POST` whose body carries that target, so
  it carries the token, and Connect cannot put a credential value into a body
  ([known gaps](#6-known-connect-gaps), a). Run creation as an operator
  script that reads the token from the credential owner's terminal and never
  prints it. Connect flows list and delete webhooks.
- Asana sends a heartbeat delivery with no events; the flow fails it as an
  ignored event and the subscriber drops it. Asana deliveries carry no
  timestamp or nonce, so the consuming product dedupes by event identity.

### Memoryless window pull

Use this when a source's push is only a change signal. Gmail push carries just
`{emailAddress, historyId}`, needs the previous `historyId` and a watch renewed
every 7 days, so it would need memory between jobs; Connect configurations are
memoryless, so reject it.

- A schedule activation runs every 30 minutes; each job queries the last 60
  minutes (window at least twice the interval) with the source's time filter
  (Gmail `after:`/`before:`, `modified_since`, `updated_min`) for every mailbox
  in the configured list, which the `parameters` pattern also pins.
- `transaction_id` derives from configuration, mailbox and window start, so a
  re-run lands identical content under the same id.
- Overlapping windows land some messages twice by design; the product writes
  them to Persist by identity (`Message-ID` + mailbox).
- Backfill is the same request with a larger window. Alternatively, a
  source-side full-content copy (a Workspace routing copy to SES → S3) is read
  by an `s3` connection.

## 6. Known Connect gaps

Found while building connect-slowking (Slowking on Prism), (g, h) while adding SES through Connect, and (i–m) while moving Quiq SMS sends onto Connect. Each belongs to the
Connect builder; until it ships, configurations use the workaround and record
it in the bundle README. Do not add a partner-specific verb to close one.

| Gap | Blocks | Workaround |
| --- | --- | --- |
| a. A request body cannot include a credential value, except an `api_key` in a top-level JSON field (`auth.body_field`, Connect PR #67) | Creating a GitHub webhook with its `config.secret`; creating an Asana webhook whose target URL carries the registration token | Connect flows list and verify hooks; an operator script run by the credential owner creates them, reading the value from their terminal. A scheduled list-and-poll flow covers sources whose hook is missing |
| b. No RFC 2047 header encoding (the base64 half is closed by `FileContent` with `Encoding: base64`/`base64url` on a landed file, Connect branch `feat/aws-sigv4-ses`) | Non-ASCII email subjects | The caller sends the subject already encoded and the flow's `parameters` pattern accepts printable ASCII only. For Gmail `raw`, land the MIME message as a file and use `FileContent` (`base64url`), or keep the binary upload endpoint |
| c. Compiled default retries may resend a non-idempotent `POST` | Gmail or SES send can deliver the same email twice; SMS (Quiq notify) can send the same text twice | Put `"Retry": [{"ErrorEquals": ["Connect.Timeout", "Connect.TransientFailure"], "MaxAttempts": 0}]` on the send state (it is placed before the defaults, so throttling still retries); see `ses-send`. The side-effect ledger with an explicit `Idempotency.KeyPath` stops a repeated job with the same key, but is at-least-once if a worker dies between the call and the record: the calling product owns sending at most once |
| d. Google token-endpoint `access_denied` surfaces as `AuthFailed` without the OAuth error code | Telling a revoked or missing delegation grant from other credential failures | Treat every `AuthFailed` as a credential incident (not retryable) and check the grant and scopes by hand |
| e. Webhook intake cannot filter heartbeats or drop redeliveries, and event and delivery-id headers (`X-GitHub-Event`, `X-GitHub-Delivery`, `ce-*`, `x-goog-pubsub-*`) do not reach the flow | Ignoring Asana heartbeats and GitHub pings at the edge; deduping redeliveries | Branch on the body's shape in the flow and fail the ignorable case with a named error the subscriber drops; dedupe in the consuming product by event identity |
| f. `Choice` has no string pattern match | Finding a hook by URL inside a flow | Land the list as a file and let the caller or operator script match it |
| g. Paths inside JSON arrays are not resolved (arrays stay literal) | SES `Destination.ToAddresses`, `EmailTags`, `Content.Simple.Headers`; SMS (Quiq notify) `notifications`; any API whose list items need request values | The caller passes the whole list in the request and the flow binds it with one path (`"ToAddresses": "$.request.to"`); the `parameters` schema constrains the items (`ses-send` requires a `send_key` tag with `contains`) |
| h. A `Fail` state carries a fixed `Cause`, so a flow cannot rename a caught error and keep the provider's reason | Named send errors (`message_rejected`, `account_sending_paused`) with SES's message | Let Connect's codes through (`Throttled`, `AuthFailed`, `UnexpectedStatus` with `ErrorBody`, `Timeout`/`TransientFailure`) and map them in the flow description and the consuming product |
| i. `Retry-After` does not change the `Connect.Throttled` backoff. Closed by Connect PR #69 once deployed: the worker waits for `Retry-After`, at most 60 s, before the next attempt. Still open: an authored `RetryRule` cannot set `MaxDelaySeconds` or `JitterStrategy` | Until #69 is deployed, waiting as long as the partner asks after a 429 (Quiq); after it, only tuning a flow's own throttle backoff without losing the 60 s cap | Keep the compiled throttle defaults. Connect change: `MaxDelaySeconds` and `JitterStrategy` on `RetryRule` |
| j. No per-partner rate limit. Closed by Connect PR #69 once deployed: `rate_limit: {max_requests, window_seconds}` on an `http` connection of a partner configuration refuses requests over the limit as `Connect.Throttled` without sending. Still open: the window is fixed, so up to twice the limit can pass across a boundary, and the count is per configuration, not shared across configurations or between DEV and PROD | A partner account limit such as Quiq's 120,000 send attempts an hour | Until #69 is deployed, the calling product caps its rate (batch concurrency, hourly slices) and treats the partner's 429 as the backstop. After it, set `rate_limit` on the provider connection (Quiq: `{"max_requests": 120000, "window_seconds": 3600}`) and keep the partner's 429 as the backstop |
| k. `ThrottleWhen` reads only rejected statuses (400-599), so a rejection or throttling inside a 2xx answer cannot fail or retry the call. Quiq notify rejects inside a 2xx: `{"valid": false, "errorCode": 24002, "id": null}`, and the job ends `SUCCEEDED`. Whether Quiq also throttles this way is unconfirmed | Failing or retrying a send that the partner refused in a 2xx answer | Save the outcome with `Extract` (`accepted` from `valid`, the provider id and the result) and have the calling product branch on `accepted`; it classifies and retries. Connect change: `ThrottleWhen` on accepted responses |
| l. A failed send releases its idempotency claim: after a 5xx or timeout nothing is recorded, so a later job with the same key calls the partner again. A 2xx answer, including a rejection inside it (gap k), is recorded, and a repeated key returns it without calling the partner | Stopping a repeated job from resending after an unknown outcome (Gmail, SES, Quiq) | The calling product never resends automatically after an unknown outcome; it reconciles from the partner's records or delivery events first, and passes its key to the partner where the API takes one (Quiq `searchId`). Connect change: an opt-in "outcome unknown" marker so a repeated key fails fast instead of sending |
| m. A dry run skips `Extract`: it returns the raw mock body as `values.dry_run`, not the values the flow saves | Testing a caller against the real answer shape; callers branch on two shapes | Test answer handling with a real job against a fake provider; use dry runs only to check the request payload and credential permissions. Connect change: apply `Extract.Save` to the mocked body |
