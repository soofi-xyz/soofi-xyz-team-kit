# SMS send verification

A send is done only when texts were handed to Quiq. Starting the workflow,
`SUCCEEDED`, or a scheduled count does not make it done. On 2026-12-23 the
Pull-forward offer was marked done while 0 of 110 texts rendered; nobody knew
for five days.

## Before scheduling

Run [scripts/sms_preflight.py](scripts/sms_preflight.py) after the final build
and before asking for the go-ahead. It sends nothing.

```bash
python3 scripts/sms_preflight.py --template-id <uuid> \
  --final <certified-final>/parts/results/ --seed <campaign-id> \
  --api-url <Jigglypuff content-generation API>
```

Take the API URL from `jigglypuff.contentGenerationApiUrl` for prod in
sms-workflow `cdk/config/environments.ts`. Pass `--templates-dir` with a fresh
templates-inventory checkout at `main`, or let the script clone it.

It stops (exit 1) with the reason when either part fails:

1. **Template gate.** The template is active on `main`; every variable in
   `schemas/sms-required-variables.json` (today `short_url`) appears in each
   language body (`bodies.<language>`, or `body` in the older imported format);
   every variable a body uses (`{{ var }}`, `{% if var %}`) is listed in
   `variables`.
2. **Audience dry run.** A seeded sample (default 50) of the final debts is
   rendered through Jigglypuff with `dry_run: true`. Any `failed` or
   `missing_data` subject stops the send; the report names the missing fields,
   never customer values.

Both parts are needed. A dry run mints no short links, writes no artifacts and
ingests no `text_message` into the graph, so it skips the check that dropped
the 23 Dec texts (`Rendered SMS short_url is required for text-message graph
ingest`): that template dry-runs as `generated`. The template gate is what
stops it. The dry run catches what the gate cannot: the selected debts lacking
the data the template's query needs (an offer, a balance, a state).

templates-inventory CI enforces the same template rules for active templates.
The gate still runs here because a send can use a template changed outside CI
or reactivated later.

Then show the operator the expected count and wait for the go-ahead: the
script's `expected_texts` (final debts), the dry-run pass count, and the
template commit the dry run rendered (`dry_run.template_source`).

## Final audience files

Publish `parts/results/` as part files for a large audience (for example 200).
Campaign Assignment rejects one large results object with `Filter result object
exceeds configured byte limit`; a single 64 MB file failed on 2026-12-28.
Nothing is assigned or sent by that failure, so a rerun with split files is safe.

## After start

Follow the execution until it reaches `StartCampaignSmsLifecycleWorkflow` and
read the state outputs:

- `campaign_assignment`: `debts_received` equals the final debts and
  `missing_debt_count` is 0.
- `render_result`: `generatedItemCount` is above 0 and `failedItemCount` is 0
  or a handful (a few unexplained failures in a large set are normal).

When every render fails the execution fails with `AllCampaignRendersFailed`
(sms-workflow #167); before that change it ended at `HasRenderedCampaignRows`
without starting the lifecycle. Either way nothing was delivered: read the
`render_error` values from `render_result.failureManifestS3Uri` and its
`hourlyFailureManifests`, report the cause, and report the send failed.

Report scheduled texts as `generatedItemCount`, with the NY-hour split from
`renderedHourlyCampaigns`. Scheduled is not sent.

## Done only when texts went out

Run [scripts/sms_send_verdict.py](scripts/sms_send_verdict.py) with each
execution ARN and its certified final debt count:

```bash
python3 scripts/sms_send_verdict.py --execution-arn <arn> --expected <final debts>
```

It reads rendered texts from `render_result`, and sent texts from the send
lifecycle: the lifecycle's dispatch plan lists its chunks, and each chunk's row
in the SMS dispatch backlog table counts `submittedCount` (handed to Quiq),
`skippedCount` (dropped at send time) and its state.

| Verdict | When | What to do |
| --- | --- | --- |
| `DONE` | every chunk finished, rendered and sent above 0, sent ≥ (1 − tolerance) × expected | report done with the counts |
| `PENDING` | chunks still wait for later NY hours | report "scheduled, not yet sent"; rerun after the last hour (`recipientReleaseAt` of the last chunk) |
| `FAILED` | the run failed before the lifecycle, 0 rendered, nothing handed to Quiq, a chunk expired or timed out with texts unsent, or sent below the floor | report failed with the counts and reason; do not mark the send task done |
| `UNKNOWN` | every dispatch chunk row is gone (the table keeps them 7 days) | the sent count can no longer be read; run the verdict within 7 days of the send |

Tolerance: 10% of expected (`--tolerance 0.10`). Across the 66 SMS runs that
finished between 2026-12-23 and 2026-12-30, sent was 95.8%–100% of the
certified debts (median 98.5%), every rendered text was handed to Quiq, and
none was skipped at send time. The gap is debts the solver did not schedule
plus a few render failures. Every real failure in that window was far outside
the tolerance: the Pull-forward runs of 23 and 28 Dec (0 of 114 and 0 of 113
rendered) and two New Year cohorts of 28 Dec that failed before the lifecycle.

## Record counts on the send task

When the verdict is `DONE` or `FAILED`, write the script's `asana` line
(expected, rendered, sent to Quiq, skipped, verdict) in the send task's
description, with the execution link. Complete the task only on `DONE`. When
the verdict is `PENDING` at the end of your session, write the expected and
rendered counts, say the texts are scheduled, and leave the task open with the
time to recheck.
