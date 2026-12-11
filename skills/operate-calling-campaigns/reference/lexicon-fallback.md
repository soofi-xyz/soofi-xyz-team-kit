# Lexicon-rule fallback (no fresh Filter)

Use this only when today's Filter is missing, failed, or late and calling hours are about to open, and the
user asks for it. It re-checks the **previous day's final schedule** against live Interprose with the deployed
lexicon rule SQL. It works hour by hour, so the first hours can be uploaded while the normal flow runs for the
later ones. The scripts are in [`../scripts/lexicon-fallback/`](../scripts/lexicon-fallback/).

It ran on 2026-12-08 for hours 8–11, using the 12-07 schedule:

| Hour | Rows uploaded | Campaigns |
|---|---|---|
| 8 | 73,094 | 7 |
| 9 | 85,458 | 8 |
| 10 | 123,347 | 11 |
| 11 | 127,303 | 11 |

A new Filter then fed the normal flow for hours 12–21.

## Which rules

Filter matches a ruleset only when every selector in the ruleset's context is in the request. For
`{call-solver, PHONE, NORMAL_DAILY, HOURLY}`, only the active ruleset `phone-interactions` matches: context
`{"channel":"PHONE"}`, 38 rules, each with a `.sql`. The SQL is Spark-style, so `build-sql.py` converts it for
PostgreSQL:
- fills the date placeholders for the business date
- `AS STRING` becomes `AS text`
- `RLIKE` becomes `~`
- `INSTR` becomes `strpos`
- `INTERVAL n unit` becomes `INTERVAL 'n unit'`
- `regexp_replace` becomes a replace-all function
- `\\` becomes `\`

Rules 00, 08, 23, 31, 32, 33, 34 and 37 are phone-level, keyed on (debt, phone). The rest are debt-level.

| Rules | How they run |
|---|---|
| Most rules | `run-rule.sh`, 8 at a time. Every `spring` table is shadowed by a temp view limited to the selected debts |
| 06 not_out_of_statute_restricted_states | `direct-rules.sh`. Rewritten with the same logic, and matched the original exactly on hour 8. **Important — never skip** |
| 31 no_open_formal_complaint_on_phone_number | `direct-rules.sh`. Same complaint types and statuses as the rule |
| 32 no_business_phone_number | `direct-rules.sh`, **reduced** to `demographic_phone.location_type = 'WORK'`. Report this |
| 08, 21, 22, 23, 33 | Too slow at hour scale. The live check covers active/unsafe phones, account status, DNC and 7-in-7 |
| 00 has_single_version_2_phone_owner | Skipped. It's a graph-only check that the previous day's Filter already passed |

## Steps

```bash
export AWS_PROFILE=<selected-profile>
F=<skill>/scripts/lexicon-fallback
PREV=calling-work/<previous-date>      # run-day.sh folder with final-<lane>/, summ/, solver.txt
LEX=calling-work/<date>/lex; mkdir -p $LEX
# 1. Rule SQL from the deployed lexicon release (Spring-Oaks-Capital-LLC/lexicon, origin/main)
git -C <lexicon-checkout> fetch -q && git -C <lexicon-checkout> archive origin/main src/data/rulesets | tar -x -C $LEX
python3 $F/build-sql.py $LEX/src/data/rulesets <date> $LEX/sql
# 2. One hour at a time, earliest first
bash $F/prep-hour.sh $LEX $PREV <date> 8      # prints LIVE_CHECK_DONE, DIRECT_DONE, one line per rule, HOUR_8_RULES_DONE
python3 $F/combine.py $LEX/h8 $PREV           # kept rows per lane
bash $F/stage.sh $LEX/h8 $PREV <date>         # prints IDENTICAL per lane and STAGED <root>
# 3. Only after explicit approval
aws stepfunctions start-execution --state-machine-arn arn:aws:states:us-east-2:014948052063:stateMachine:IntegrateStateMachineB1356213-dpT20t8jRQE8 \
  --name <weekday>-call-lexicon-h8-$(date -u +%Y%m%dT%H%M%SZ) --input "{\"input_s3_uri\":\"$(cat $LEX/h8/dest.txt)/scheduled_calls/\"}"
```

On 12-08 an hour of about 75–130k rows took 10–25 minutes. Start the next hour while the current one uploads.

## Limits to tell the user

- The rows are the previous day's Solver assignments: same debts, phones, hours and lanes. They have no new
  inventory and no rescheduling.
- Rule 32 is reduced, and the slow rules rely on the live check. On 12-08, the uploaded hour-8 rows still had 2
  debts with an open formal complaint and 8 business-phone pairs, found only after upload. Check the
  `DIRECT_DONE` counts before uploading.
- If a rule fails or times out, `combine.py` reports it as missing from `rules` (`no_row` counts). Never upload
  an hour while rule 06 or the live check is missing.
- Each statement has a 20-minute timeout. If an hour runs longer than you estimated, stop and tell the user.
