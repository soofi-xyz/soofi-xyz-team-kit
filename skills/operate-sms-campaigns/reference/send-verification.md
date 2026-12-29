# SMS send verification

## Template gate

Before certifying, check the selected template on templates-inventory `main`:

- Read `schemas/sms-required-variables.json`. Every listed variable (today
  `short_url`) must appear in each language body: `bodies.<language>`, or `body`
  in the older imported format.
- Every variable a body uses (`{{ var | filter }}` and `{% if var ... %}`) must be
  listed in `variables`.

templates-inventory CI enforces the same rules for active templates. The check
still matters here because a send can use a template that was changed outside
CI or reactivated later. A body without `{{short_url}}` renders nothing: the
pipeline drops each text with `Rendered SMS short_url is required for
text-message graph ingest`, and the workflow still ends `SUCCEEDED`.
Pull_forward_offer_12.22 delivered nothing on 2026-12-23 and 2026-12-28 this way.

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

The send failed, and nothing was delivered, when the execution ends at
`HasRenderedCampaignRows` without starting the lifecycle, or when most items
failed. Read the `render_error` values from `render_result.failureManifestS3Uri`
and its `hourlyFailureManifests`, report the cause, and do not mark the send
done.

Report scheduled texts as `generatedItemCount`, with the NY-hour split from
`renderedHourlyCampaigns`.
