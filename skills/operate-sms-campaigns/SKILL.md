---
name: operate-sms-campaigns
description: Prepares, certifies, and starts SOCAPITAL SMS campaigns through the mandatory standard or payfail Filter contract, live Interprose SMS cleanup (including person-level bankruptcy, SLDBCK, worklist 1151, and SMS opt-out/STOP history), PRIMARY ZIP validation, operator opt-out suppression lists with Quiq opt-outs after the list cut-off, the daily SMS cap applied in SMS type rank order, final-build DNT recount, template checks, reservation, and SMS orchestration. Use for bulk SMS, trigger SMS, credit-reporting sets, portfolio SMS, payfail SMS, suppression-list scrubs, workflow payloads, or SMS send readiness.
---

# Operate SMS campaigns

Prepare every SMS campaign as:

```text
source membership
  -> mandatory SMS Filter contract
  -> live Interprose SMS scrub (incl. person bankruptcy, SLDBCK, worklist 1151, opt-out/STOP)
  -> live PRIMARY ZIP gate
  -> opt-out suppression list + Quiq after list cut-off (when a list is supplied)
  -> operator-requested debt removals
  -> daily SMS cap (5 per phone) in SMS type rank order
  -> final build: Quiq refresh + read-only account DNT recount
  -> template/campaign collision checks
  -> encrypted final audience + reservation + payload
  -> SMS workflow only with explicit approval
```

Use the AWS profile selected by the operator. Set it explicitly on every
command, use `us-east-2`, and stop unless STS returns account
`014948052063`. Never hardcode a developer profile name.

## Choose exactly one Filter contract

Classify the campaign before starting Filter:

- **Payfail SMS:** its audience is selected because a payment or payment-plan
  installment failed/returned. Use the payfail contract.
- **Every other SMS campaign:** use the standard contract.

Do not call a non-payfail campaign `payfail-*` merely to obtain dispatch
priority. If classification is ambiguous, ask before running Filter.

Never combine the standard and payfail contracts. Never remove a rule because
the source audience appears to satisfy it already.

## Hand off local workbooks and files

A path such as `/Users/<name>/Downloads/...` works only for an agent on that
machine. Do not use a developer-specific local path as a shared campaign
contract.

For another operator, remote agent, or later run:

1. Upload the untouched source workbook/file to an isolated campaign S3
   prefix using AES256.
2. Publish a source manifest with original filename, byte count, SHA256, sheet
   names, per-sheet row counts, parsed debt counts, duplicate counts, uploader
   timestamp, and S3 URI.
3. Parse every required sheet and reconcile source rows to unique debts.
4. Publish normalized Filter input files with the exact `debt_id` header under
   a separate `filter-input/` prefix.

Treat the workbook as immutable source evidence, not direct Filter input.
Never assume a team member can access the original local path.

## Standard SMS contract

Every non-payfail SMS campaign MUST pass the exact ordered contract proven by
the following execution, minus the rules removed in [PR #914](https://github.com/Spring-Oaks-Capital-LLC/lexicon/pull/914), plus the Quiq rules from [PR #921](https://github.com/Spring-Oaks-Capital-LLC/lexicon/pull/921) and [PR #1012](https://github.com/Spring-Oaks-Capital-LLC/lexicon/pull/1012):

`arn:aws:states:us-east-2:014948052063:execution:FilterStateMachine2E447DC0-TPcQCbFc1gAN:credit-reporting-set-08-sms-deployed-bal25-rerun-20260923T081620Z`

The 54 ordered rule IDs are:

1. `has_single_version_2_phone_owner`
2. `not_in_bankruptcy`
3. `not_with_forward_vendor`
4. `not_with_debt_settlement_agency`
5. `not_uncollectable`
6. `not_out_of_statute_restricted_states`
7. `not_account_level_dnc`
8. `has_active_phone_number`
9. `no_1099c_sent`
10. `demand_letter_attempted`
11. `person_not_deceased`
12. `not_sold_back`
13. `not_represented_by_attorney`
14. `no_active_payment_plan`
15. `not_litigious`
16. `no_compliance_hold`
17. `no_open_complaint`
18. `no_operational_hold`
19. `no_creditor_request_hold`
20. `next_work_date_due`
21. `in_current_inventory`
22. `max_7_attempts_in_7_days`
23. `not_do_not_call`
24. `max_1_rpc_in_7_days`
25. `no_cease_and_desist`
26. `no_open_dispute`
27. `ma_max_2_attempts_per_week`
28. `wa_max_3_attempts_per_week`
29. `respect_preferred_calling_times`
30. `dc_max_2_attempts_per_week`
31. `no_open_formal_complaint_on_phone_number`
32. `no_business_phone_number`
33. `latest_phone_status_is_callable`
34. `max_3_calls_per_phone_per_day`
35. `sms_opt_in`
36. `do_not_text`
37. `not_account_level_dnt`
38. `cease_and_desist`
39. `sms_curfew`
40. `daily_sms_limit`
41. `state_restriction_MA`
42. `state_restriction_WA`
43. `state_restriction_DC`
44. `nyc_zip_restriction`
45. `oos_restrictions`
46. `represented_by_attorney`
47. `in_bankruptcy`
48. `third_party_placement`
49. `phone_has_no_quiq_invalid_destination`
50. `phone_has_no_quiq_delivery_error`
51. `phone_has_no_repeated_quiq_24019_24007_failure`
52. `has_valid_10_digit_phone_number`
53. `has_single_bundle_for_ssn_identity`
54. `balance_over_25`

The standard contract intentionally:

- includes `balance_over_25`;
- excludes `balance_over_250`;
- excludes `has_single_assigned_address`;
- excludes `sms_frequency_5_in_7`, `daily_account_contact_limit_2` and
  `has_single_debt_for_person_owner`. Lexicon removed them in
  [PR #914](https://github.com/Spring-Oaks-Capital-LLC/lexicon/pull/914) with
  business sign-off, so their rule prefixes no longer exist and Filter fails a
  run that names any of them.
- includes the three Quiq failure-code phone rules: 24002 and 24008 from
  [PR #921](https://github.com/Spring-Oaks-Capital-LLC/lexicon/pull/921), and two 24019/24007 failures in a row from
  [PR #1012](https://github.com/Spring-Oaks-Capital-LLC/lexicon/pull/1012).

Resolve each rule ID to its current canonical deployed URI, then compare the
ordered IDs against this list. Fail closed on any missing, additional,
duplicate, reordered, stale, or inactive rule.

## Payfail SMS contract

Use the exact 52-rule contract proven by the following corrected execution,
minus the rules removed in [PR #914](https://github.com/Spring-Oaks-Capital-LLC/lexicon/pull/914), plus the Quiq rules from [PR #921](https://github.com/Spring-Oaks-Capital-LLC/lexicon/pull/921) and [PR #1012](https://github.com/Spring-Oaks-Capital-LLC/lexicon/pull/1012):

`arn:aws:states:us-east-2:014948052063:execution:FilterStateMachine2E447DC0-TPcQCbFc1gAN:payfail-sms-recovery-20260923-20260923T161906Z`

The ordered rule IDs are:

1. `has_failed_or_returned_transaction_today`
2. `not_in_bankruptcy`
3. `not_with_forward_vendor`
4. `not_with_debt_settlement_agency`
5. `not_uncollectable`
6. `not_out_of_statute_restricted_states`
7. `not_account_level_dnc`
8. `has_active_phone_number`
9. `no_1099c_sent`
10. `demand_letter_attempted`
11. `person_not_deceased`
12. `not_sold_back`
13. `not_represented_by_attorney`
14. `not_litigious`
15. `no_compliance_hold`
16. `no_open_complaint`
17. `no_operational_hold`
18. `no_creditor_request_hold`
19. `next_work_date_due`
20. `in_current_inventory`
21. `max_7_attempts_in_7_days`
22. `not_do_not_call`
23. `no_cease_and_desist`
24. `no_open_dispute`
25. `ma_max_2_attempts_per_week`
26. `wa_max_3_attempts_per_week`
27. `respect_preferred_calling_times`
28. `dc_max_2_attempts_per_week`
29. `no_open_formal_complaint_on_phone_number`
30. `no_business_phone_number`
31. `latest_phone_status_is_callable`
32. `max_3_calls_per_phone_per_day`
33. `sms_opt_in`
34. `do_not_text`
35. `not_account_level_dnt`
36. `cease_and_desist`
37. `sms_curfew`
38. `daily_sms_limit`
39. `state_restriction_MA`
40. `state_restriction_WA`
41. `state_restriction_DC`
42. `nyc_zip_restriction`
43. `oos_restrictions`
44. `represented_by_attorney`
45. `in_bankruptcy`
46. `third_party_placement`
47. `phone_has_no_quiq_invalid_destination`
48. `phone_has_no_quiq_delivery_error`
49. `phone_has_no_repeated_quiq_24019_24007_failure`
50. `has_single_version_2_phone_owner`
51. `has_valid_10_digit_phone_number`
52. `has_single_bundle_for_ssn_identity`

The payfail contract intentionally omits:

- `has_single_assigned_address`;
- `balance_over_25` and `balance_over_250`;
- `no_active_payment_plan`;
- `max_1_rpc_in_7_days`.

It also excludes the three rules removed from the standard contract:
`sms_frequency_5_in_7`, `daily_account_contact_limit_2` and
`has_single_debt_for_person_owner`.

### Exact standard versus payfail difference

The contracts share 51 rule IDs.

Standard-only rules:

- `no_active_payment_plan` — excludes accounts with an active payment plan;
- `max_1_rpc_in_7_days` — applies the standard recent-RPC frequency gate;
- `balance_over_25` — requires balance greater than $25.

Payfail-only rule:

- `has_failed_or_returned_transaction_today` — requires the qualifying
  failed/returned payment or failed-installment event.

Therefore `54 - 3 + 1 = 52`. Both contracts omit
`has_single_assigned_address` and `balance_over_250`; omission means those two
rules do not block the campaign. This comparison is limited to the reviewed
standard and payfail contracts, not every rule that exists in Lexicon.

For historical payfail dates, back-date the canonical payfail selector's
runtime Eastern-day bounds against the underlying event source. Do not pretend
a daily Filter output exists for a date when it does not.

## Prepare and run Filter

Use:

```json
{
  "input_s3_uri": "s3://<source>/",
  "rule_s3_uris": ["<exact ordered canonical contract>"],
  "save_rules_reports": false,
  "skip_report_metrics": true
}
```

- Require CSV header `debt_id`.
- For a large source, create exactly 200 balanced input files—200 files, not
  200 debts per file. For a small source, use the minimum safe nonempty count.
- Use AES256 and publish source object hashes.
- Use a deterministic execution name and collision-check before starting.
- Reuse prior output only when its exact input, ordered rule contract, business
  date/freshness, and object hashes match this campaign.

Certify the top-level execution and every Distributed Map child. Require zero
failures, pending/running children, timeouts, aborts, and pending redrives.
Prove:

```text
input = passed + rejected + not_loaded
```

Also prove source/pass/reject membership, no gaps or duplicates, expected file
totals, nonempty aggregate output, and AES256.

The Filter Distributed Map tolerates failed items, so a top-level `SUCCEEDED`
execution can omit an input file (for example a Neptune `503` after retries).
Treat any failed child or `failed_files_count > 0` in
`aggregated-statistics.json` as a certification failure. A succeeded execution
cannot be redriven: rerun only the failed input file(s) as a separate Filter
execution with the same ordered contract and business date, then certify the
merge. Require the original's only failures to be exactly those files, the
retry to be fully clean, both runs' inputs to cover the source exactly once,
and the merged totals to reconcile to the full source.

## Run live Interprose SMS scrub

Run after Filter through production PrivateLink in one read-only
`REPEATABLE READ` transaction. Connect as described in
[reference/interprose-sms-scrub.md](reference/interprose-sms-scrub.md#connect-to-interprose).
Never write to Interprose through SQL.

Retain a debt only when:

- exactly one current SPRING account exists;
- neither `debt_status_code` nor `last_status_code` is `SLDBCK` (sold back);
- the debt is not on sell-back worklist `1151`: check both
  `spring.account.worklist_id` and `spring.worklist_debt`, because either can
  be set without the other;
- no SPRING debt of the same person (same `bundle_id` or PRIMARY
  `national_id_hash`), in or outside the campaign, has an active bankruptcy;
- account `active=true`, `debt_status_code=ACT`, `currentbal>0`;
- `do_not_txt` and `do_not_call` are not true;
- at least one supplied phone same-debt matches current
  `demographic_phone`;
- phone is valid US 10 digits, `active=true`, and `no_contact=false`;
- phone status is `NEW`, `VERIFIED`, or `ACTIVE`, and no same-debt/global
  SPRING row marks it bad, invalid, wrong, reassigned, consumer-blocked, DNC,
  do-not-call/contact, inactive, or disconnected;
- no same-debt or global SPRING `demographic_phone` row has
  `txt_msg_status=OPTED_OUT` or a `txt_msg_opt_out_date`;
- `spring.txt_msg_log` holds no STOP-style reply or opt-out result for that
  debt and phone.

Apply the person-bankruptcy, SLDBCK and worklist 1151 checks to every SMS
campaign, standard or payfail, even when Filter's `not_in_bankruptcy`,
`in_bankruptcy` and `not_sold_back` rules passed. Interprose records bankruptcy
on one debt and Filter checks only that debt, so a bankrupt person's other
debts pass Filter; keep this gate until Lexicon blocks bankruptcy per person.
Report their hit counts separately from the other account reasons (bankruptcy
split by `same_debt`, `same_bundle`, `same_ssn_hash_only`) so they stay
visible when a debt would fail another gate anyway.

Remove unsafe phones and drop debts left with no safe SMS phone. Publish
account/phone exclusion evidence, counts, hashes, and transaction proof. See
[reference/interprose-sms-scrub.md](reference/interprose-sms-scrub.md) for the
query shapes, gate order, and STOP-word rule.

## Require live PRIMARY ZIP

Read current production Interprose `spring.demographic` rows whose type is
`PRIMARY`. Require exactly one valid ZIP and normalize to ZIP5. Do not use
Persist/Graph ZIP, residential/mailing unions, or `interprose_current`
snapshots for this gate.

`ZIP5` means the first five numeric digits of a US postal code. Normalize
`12345`, `12345-6789`, or `123456789` to `12345`; reject missing values or
values with fewer than five digits.

## Apply opt-out suppression lists

When the operator supplies a phone suppression list (for example an incident
`combined-suppression-<date>/union_suppression.csv` with its `summary.json`),
apply it after the PRIMARY ZIP gate and before the daily cap. Do not skip it because
Filter and the Interprose scrub already removed opt-outs; the list carries
sources neither reads.

1. Record the list's SHA-256, row count, and last-modified time. Require one
   unique 10-digit `phone` per row; fail closed on any other value.
2. Remove every audience phone whose last 10 digits are on the list. Drop
   debts left with no phone.
3. Close the gap after the list was built: read Quiq
   `CustomerOptOutStatusChanged` events after the list's Quiq cut-off and also
   remove phones whose latest SMS event is `optedOut=true`. Opt-ins never
   remove a number from suppression.
4. Prove 0 final overlap with the list and those Quiq opt-outs.

Take the list's Quiq cut-off from its newest `refresh_*` block
(`quiq_delta.latest_event_included_utc`), not the older top-level window in
`summary.json`. Publish an opt-out summary with debts/phones in and out,
`phones_removed_by_source` (`list`, `quiq_after_list`), and debts dropped. Keep
phone-level removal detail local only. See
[reference/optout-suppression.md](reference/optout-suppression.md).

## Apply operator-requested removals

Remove debts the operator names after the suppression step and before the daily cap,
so a removed debt cannot keep a shared phone that another debt needed. Confirm
every requested debt was present, record counts in a final-build audit, and
never echo the debt ids into shared reports.

## Apply the daily SMS cap in rank order

Follow the Lexicon `daily_sms_limit` rule: at most 5 SMS per phone number per
day. Do not add a stricter same-day rule such as zero overlap. When a phone is
eligible for more texts than it has slots left, keep the higher-ranked SMS
types: payment-recovery triggers first, then the other triggers, then
pre-legal and welcome, broadcast last.

Build today's provider/admission inventory with each entry's SMS type rank,
count each phone's used slots, process this launch's sets in rank order, and
remove phones at the cap. Re-cut a lower-ranked set that is prepared but not
started rather than dropping a higher-ranked one. Start higher-ranked sets
first. Follow [reference/daily-sms-cap.md](reference/daily-sms-cap.md) for the
rank table, inventory rules, and per-set audit counts.

## Run the final build

After the daily cap, and again whenever the audience is rebuilt:

- re-read Quiq opt-out events since the suppression step's read and remove any
  matching final phones;
- recount in a fresh read-only `REPEATABLE READ` Interprose transaction over
  the final debts: accounts with `do_not_txt=true` and final phones currently
  SMS opted out on any SPRING debt must both be 0;
- prove unique final debts and phones within each set, 0 overlap with the
  suppression list, and no final phone above the daily cap counting today's
  inventory;
- write a debt-phone reservation and a counts-only final-build audit.

## Certify template, campaign, and payload

Verify the Git-backed template is active on `main` and its ID/name/channel
match. A template ID that exists only in an open pull request fails this gate.
Check the campaign identifier against Step Functions, lifecycle, backlog, send
context, and reservations. Choose the campaign identifier independently of the
template so a template chosen late does not change identifiers already
recorded in evidence.
When the workflow prepares Campaign Assignment, validate the `campaign` object
and pass it unchanged. Required parameter keys come from the selected
template's `has('parameter_key', ...)` query plus its variables listing.

Run the [pre-scheduling check](reference/send-verification.md#before-scheduling) (template gate plus audience dry run); stop on any reason it gives.

When the selected template declares `last_day_to_prevent_placement`:

- place the optional field inside `campaign.parameters` as
  `"last_day_to_prevent_placement": {"type": "DATE", "value": "YYYY-MM-DD"}`
- reject flat `campaign.last_day_to_prevent_placement` and any top-level
  `last_day_to_prevent_placement` form
- use the same `campaign.parameters` container for SMS and email launches;
  email dry runs keep `submit_to_arda: false`
- require the DATE value to be strictly after the run day in
  `America/New_York`
- on a new campaign launch, collect and pass the value before starting SMS
- on a reused campaign identifier, require Persist to already hold the same
  parameter value when the operator omits it
- never change the value for an existing campaign: the same date is idempotent,
  a different date fails closed

If the template does not declare the variable, omit the key from
`campaign.parameters` or omit `parameters` entirely.

Publish:

- final nonempty `parts/results/`, in part files for a large audience (see send-verification.md);
- account/phone/ZIP/provider audits;
- debt-phone reservation;
- SHA256 manifest and AES256 proof;
- final certification;
- SMS orchestration payload.

Keep the launch-by-S3 plus inline `campaign` contract; the campaign-only by-ID
rework is dropped.

Use:

```json
{
  "input_s3_uri": "s3://<certified-final>/parts/results/",
  "template_identifier": "<active-template-id>",
  "steps_to_skip": ["filter"],
  "campaign": {
    "name": "<unique-campaign-id>",
    "campaign_identifier": "<unique-campaign-id>",
    "purpose": "<business purpose>",
    "parameters": {
      "last_day_to_prevent_placement": {
        "type": "DATE",
        "value": "2026-11-30"
      }
    }
  }
}
```

The workflow validates `campaign.parameters` and passes the whole `campaign`
object to Campaign Assignment. Omit the
`last_day_to_prevent_placement` key when the selected template does not use it.

Do not use `steps_to_skip:["filter"]` until Filter and every downstream
certification gate above have passed.

Campaign identifiers beginning with `payfail` automatically enter the SMS
`PRIORITY` dispatch lane. Within a lane, the workflow orders work by the SMS
type rank of the template and campaign identifier. There is no supported
priority input field.

## Start only with approval

Preparing or returning a payload does not authorize starting SMS. Ask with the expected texts
and dry-run result; start `SmsOrchestrationWorkflowStateMachine` only after the user explicitly says to
start/send. Verify `RUNNING` and return the execution link. Do not separately
start assignment, rendering, dispatch, or provider sending.
`SUCCEEDED` does not mean texts were sent: [check render counts](reference/send-verification.md#after-start), then
call a send done only on a `DONE` [verdict](reference/send-verification.md#done-only-when-texts-went-out), with its counts on the send task.

When the operator requires the SMS Do-Not-Text compliance page, submit the
send record as the last scrub step, following hoothoot-agent
`docs/sms-dnt-compliance-source-contract.md`, and wait for the send to show
`PASS` before asking for approval. Submit a new revision when the audience
changes, unless the operator explicitly waives it.

## Report

Return source, Filter pass/reject/not-loaded (and any part retry), Interprose
exclusions including person-bankruptcy (same debt, same bundle, same SSN
hash), SLDBCK and worklist 1151 counts, safe phones, ZIP
exclusions, suppression-list and Quiq removals, operator removals, daily-cap
drops by set and any re-cut lower-ranked sets, account DNT recount, final debt/phone counts, rule
contract name/count, execution links, final/audit/reservation URIs, payload,
whether SMS was started, assigned/generated/failed renders, and the send verdict with expected/rendered/sent.
