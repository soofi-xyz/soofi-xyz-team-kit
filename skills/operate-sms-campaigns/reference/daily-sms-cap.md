# Daily SMS cap in rank order

The Lexicon `daily_sms_limit` rule allows at most 5 SMS per phone number per
day. Follow that rule and nothing stricter. When a phone is eligible for more
texts than it has slots left, keep the higher-ranked SMS types.

## SMS type ranks

Lower rank wins. The source of truth is `sender/src/sms-type-priority.ts` in
`Spring-Oaks-Capital-LLC/sms-workflow` (ADR 0014). The order is payment rate
per text sent, June 1 to November 22, 2026.

| Rank | SMS type |
|---|---|
| 10 | Pay_fail |
| 20 | complete_payment_plan_mms |
| 30 | broken_promise_trigger (broken-promise-no-plan) |
| 35 | payment-reminder-scheduled (upcoming-payment-reminder) |
| 40 | logged_in_bounced_trigger (login-bounced) |
| 50 | started_checkout_reminder (checkout-abandoned) |
| 60 | credit_reporting_trigger (new-account-day-35) |
| 70 | Pre-legal (campaign identifier contains `prelegal`) |
| 80 | Welcome (campaign identifier starts with `welcome`) |
| 90 | post_call_no_conversion_trigger (agent-engaged-no-setup) |
| 100 | clicked_offer_no_login_trigger (offer-click-no-login) |
| 110 | Broadcast: everything else |

## Build today's inventory

Build today's America/New_York provider/admission inventory from lifecycle
executions, selected-action artifacts, dispatch backlog, and active
reservations, with each entry's SMS type rank. Re-run it immediately before
starting SMS when time has passed since the audience was built: campaigns
started later the same day use slots.

- Include running/succeeded and actually admitted/enqueued/submitted
  campaigns.
- Include aborted campaigns when they have real admission/submission.
- Ignore aborted campaigns with zero admission/enqueue/submission.
- Count each normalized phone's used slots: sends plus reservations today.

## Apply the cap

- Process this launch's sets in rank order, earlier sets first within a rank.
- Drop a debt already in today's inventory with the same template (an exact
  repeat, not a cap decision).
- Keep a phone while it has a slot left and take one slot for it; remove
  phones at the cap; drop a debt if no phone remains.
- When a phone is at the cap because of a lower-ranked set that is reserved or
  prepared but not started, re-cut that lower-ranked set instead of dropping
  the higher-ranked one. Never re-cut a set that has started.
- Keep final phones unique within each set.

Record per set: debts and phones in and out, `drop_debt_exact_repeat`,
`drop_phone_at_daily_cap`, `drop_debt_no_phone_left`, and any lower-ranked set
re-cut.

## Timing

Start higher-ranked sets before lower-ranked sets prepared the same day, and
prepare broadcasts after the day's trigger sets when possible: a text already
sent cannot be taken back. Payfail runs on its own schedule through
`DailyPayfailSmsWorkflow`; do not hold it.

Where the SMS workflow's rank ordering and recipient daily cap are enabled, it
also admits higher-ranked chunks first and skips campaign sends past the cap at
send time. This budget still runs so audits match what will be sent and few
sends are skipped.
