# Daily normal calling runbook

How one operator runs the SOCAPITAL daily calling list from a finished CALLING Filter to a staged four-lane
Integrate root, with the scripts in [`../scripts/daily/`](../scripts/daily/). The steps are the ones that ran on
2026-12-07 and 2026-12-08.

## Safety rules

- Never start Integrate or upload anything to LiveVox without explicit approval from the user. One approval
  covers only the run it names.
- Never start Integrate before 04:05 ET (10:05 CET). `start-integrate.sh` refuses to. See "LiveVox SmartReach
  day" below.
- Never print or commit Interprose or LiveVox secrets. The scripts read Interprose credentials from Secrets
  Manager `prod/interprose/endpoint/privatelink` at run time. Only Integrate uses LiveVox credentials.
- Never change calling hours or campaign config on your own. Ask first.
- Interprose reads are read-only `REPEATABLE READ` transactions.
- The scrub drops `worklist_id = 1151` and `SLDBCK` accounts. Keep that.
- Don't run heavy steps nobody asked for. If a step takes longer than expected, stop and tell the user right away.
- Change Filter map concurrency only when the user asks.

## Prerequisites

- An AWS profile for prod account `014948052063`, region `us-east-2`. Export it as `AWS_PROFILE=<selected-profile>`.
  Every script refuses to run without it, and the main ones check the account.
- Network access to the Interprose PrivateLink endpoint. That means a VPN that routes to it, or VPC-connected
  compute. `scrub.sh` waits on `nc -z -G 3 10.0.2.140 5432` and prints `WAITING_FOR_VPN` until that succeeds.
  `-G` is the macOS netcat flag; use `-w` on Linux.
- `psql` (libpq), `python3` 3.9+, AWS CLI v2. The scripts add `/opt/homebrew/opt/libpq/bin` and
  `~/.local/bin` to `PATH`.
- SSM `/solver/lane-campaigns-allowed` and `/integrate/lane-campaigns-enabled` must both be `true`.

## Flow

| Step | Command | What it does |
|---|---|---|
| 1. Filter | Nightly job at 00:00 ET, or the ARN the user gives you | CALLING Filter, rule_context `{consumer: call-solver, channel: PHONE, calling_lane: NORMAL_DAILY, campaign: HOURLY}` |
| 2. Prepare | `prepare-day.sh <date> <filter-arn> [hours]` | Checks the Filter is SUCCEEDED, reads its stats, writes `calling-work/<date>/day.env`. Starts nothing |
| 3. Run | Detached launch below, with `ENABLE_BACKUP_CAMPAIGNS=1` when backup campaigns are wanted | Scrub, then Solver, then ZIP per lane, live check, final rows, staged root |
| 4. Watch and report | Follow `run.log` until `STAGED` or a `*_FAILED` marker | Report to the user and wait |
| 5. Integrate | `start-integrate.sh calling-work/<date>` | **Only after explicit approval** |

Set `WORK=<dir>` to keep day folders somewhere other than `./calling-work`.

Launch `run-day.sh` in its own session. A plain `nohup … &` dies when the agent session or the app restarts,
and a run killed mid-scrub has to start over:

```bash
python3 -c 'import os,sys
if os.fork(): sys.exit(0)
os.setsid()
if os.fork(): os._exit(0)
fd=os.open(sys.argv[2], os.O_WRONLY|os.O_CREAT|os.O_TRUNC, 0o644); os.dup2(fd,1); os.dup2(fd,2)
os.execvp("bash", ["bash", sys.argv[1], sys.argv[3]])' "$SKILL/scripts/daily/run-day.sh" "$WORK/<date>/run.log" "$WORK/<date>"
```

Then watch `run.log` for the whole run, not only at the end. On 12-11 a Solver failure sat unnoticed for three
hours. Never edit `run-day.sh` while a run is using it: bash reads the script as it goes.

### What `run-day.sh` does

1. **Live Interprose scrub** (`scrub.sh`). This is one read-only transaction over the Filter output. It drops
   debts whose account isn't a single active `ACT` account with a positive balance, or that is DNC, worklist
   1151 or `SLDBCK`. It also drops unsafe phones. A phone is kept when it is on the debt's own
   `demographic_phone` rows or, failing that, on another debt in the same account bundle
   (`spring.account.bundle_id`), and no same-debt, bundle or global SPRING row marks it unsafe. Since 12-11 this
   keeps about 93k debts a day that the same-debt-only rule removed. A debt is removed only when no safe phone
   remains. Output goes
   to `s3://filterstack-outputbucket7114eb27-iy8s5yb537tj/manual-inputs/normal-daily-calling/<date>/<R>/live-interprose-scrub/`.
2. **Solver**, state machine `SolverWorkflowD77833FE-W3ZkCVfoMZko`, with this input:
   ```json
   {"input_s3_uri": "<scrub>/solver-input/parts/results/", "enrichment_source": "graph_catalog",
    "payfail_autodetect": true, "enable_score_tiers": true, "tier_size": 15000,
    "selected_day_of_week": "<DAY>", "schedule_hours": [8, 9, ..., 21],
    "enable_phone_rotation": false, "enable_coverage_pools": false, "enable_lane_campaigns": true}
   ```
   With `ENABLE_BACKUP_CAMPAIGNS=1`, `run-day.sh` adds `"enable_backup_campaigns": true`. Each lane hour is then
   split into `window=fixed` (legal only in that hour) and `window=flex` (legal until the lane closes) folders;
   `zip.py` keeps the split and drops any flex row no longer legal for its whole window, and staging fails if a
   lane file lacks `window=`. With `LANE_SCHEDULE_TABLE_S3_URI=s3://…/<table>.json`, `run-day.sh` adds
   `"lane_schedule_table_s3_uri"`, so that run's lanes are sized by that table (for example a one-day holiday roster)
   instead of the deployed `config/lane_schedules.json`; no Solver deploy or revert is needed. Validate the table with
   Solver's `load_lane_schedule_table` first. `SOLVER_DONE` is preceded by a `SCHEDULE <version> <uri>` line, and a
   reused Solver run that used a different table stops the run (rerun with `NEW_SOLVER=1`). Don't pass `enable_offshore_split`, because the lane Solver refuses it. Always pass `schedule_hours`
   explicitly. Output goes to `snf-jobs/<N>/lanes/<lane>/{scheduled_calls,run_summaries}`. The root summary has
   `lane_campaigns_enabled: true`, `campaign_lane: "all"` and `lane_outputs`, and its own `scheduled_calls` is
   empty.
3. **Live PRIMARY ZIP correction** (`zip.py`). It runs for each lane in parallel, with that lane's
   `hour_capacities`. It reads the latest Interprose PRIMARY ZIP and re-checks legal hours.
4. **Live check** (`live-check.sh`). It runs in parallel with ZIP, on the Solver rows. It checks the account,
   worklist 1151, unsafe phones, and 7 calls in 7 days. It also applies weekly call caps by state: DC and MA at 2
   or more calls, WA at 3 or more. For the `india` lane only, it excludes states NV/CT/NC/MN/MD/IL. Removals apply
   to the whole debt.
5. **Final rows** are the ZIP-corrected rows minus the debts the live check removed, uploaded to
   `actual-call-filtered-<lane>/`.
6. **Stage**: `s3://solverstack-solveroutputbucketfc58893f-ikin9jpa7mnl/manual-integrate-ready/<weekday>-daily-interprose-clean-live-zip-actual-calls-lanes/<date>/<N>/`
   - `run_summaries/run-summary.json`: the root summary, with `lane_outputs` rewritten to the staged lanes and
     to the final counts
   - `lanes/<lane>/scheduled_calls/` and `lanes/<lane>/run_summaries/run-summary.json`

   It re-downloads the root and requires `IDENTICAL` for each lane, and an empty root `scheduled_calls/`. The
   path is saved to `dest.txt`.

### Lanes and Integrate

| Lane | Solver lane | LiveVox service | Campaign name segment |
|---|---|---|---|
| Specialty | `specialty` | 1144469 | `_SPECIALTY` |
| First 120 days | `first_120_days` | 1141600 | `_F120` |
| High-yield cuspy | `high_yield_cuspy` | 1048109 | `_HYC` |
| India (offshore) | `india` | 1143008 | `_INDIA` |

Integrate takes `<root>/scheduled_calls/` and reads the run summary from the sibling `run_summaries/`. It
judges each lane against that lane's own capacity, and `runDateEastern` is the execution time. Campaign names
look like `FOUNDRY_SOLVER_F120_20261208_08_QC`. Read the result from the execution output, or from
`get-execution-history --reverse-order` (`metrics.campaignsUploaded`, `campaignsFailed`, `rowsUploaded`).

### LiveVox SmartReach day

A SmartReach day starts at 04:00 AM ET and ends at 03:59 AM ET. So anything scheduled between 00:00 AM ET and
03:59 AM ET with the `nextDay` flag set to `true` runs at 04:00 AM ET, and anything scheduled after 04:00 AM ET
with `nextDay` set to `true` runs on the following day.

Start Integrate at 04:05 ET or later. On 2026-12-23 Integrate ran at 03:29 ET: all 142 campaigns uploaded with
`scheduled: true`, but stayed `SCHEDULED_UNBUILT` (`buildDate` 0) past their start times, and pressing Play did
not build them. Every upload from 04:24 ET on built normally.

## Monitoring and restarts

- Progress: `tail -f calling-work/<date>/run.log`. The markers are `SCRUB_DONE`, `SOLVER_STARTED`,
  `SOLVER_DONE`, `CAP_<lane>`, `ZIP_DONE_<lane>`, `CHECK_DONE`, `READY`, `IDENTICAL <lane>`, `STAGED`.
- On 12-08 the Filter took about 40 minutes, and the Solver (hours 12–21) took 48 minutes.
- `run-day.sh` can be rerun safely. It reuses a finished scrub (`scrub.log` has `SCRUB_COMPLETE`) and the
  Solver run in `solver.txt`. Set `NEW_SOLVER=1` to start a new Solver.
- Glue can fail writing parquet with S3 `503 Slow Down`. Rerun with `NEW_SOLVER=1`.
- Filter map concurrency, only when asked: run `aws stepfunctions list-map-runs --execution-arn <filter-arn>`,
  then `aws stepfunctions update-map-run --map-run-arn <arn> --max-concurrency 8`.

## Hours

| Day | Hours (start hour of each campaign) |
|---|---|
| Mon–Thu | 8–21 (standard since 2026-11-19; the Solver rejects 22) |
| Friday | 8–17 |
| Saturday | Ask the user every week |
| Sunday | No run |

If calling has already started when the list is ready, pass only the remaining hours, for example `12,13,...,21`.
Ask the user first, and cover the earlier hours with the
[lexicon fallback](./lexicon-fallback.md) if they want them.

## Nightly schedule

EventBridge Scheduler `OrchestateWorkflowStack-NightlyDownstreamSchedule1-13Z884IJR2YO` runs at
`cron(0 0 * * ? *)` America/New_York. Its chain:

1. The schedule invokes the Lambda `OrchestateWorkflowStack-NightlyDownstreamStarterFu-JVzyxeALp8zT`.
2. The Lambda starts `NightlyDownstreamStateMachineF73808C2-9cOaTWgiylFm`, with execution name
   `nightly-downstream-YYYY-MM-DD`.
3. That state machine runs: PublishGraphReadyEvent → StartFilterWorkflow → ComputeScheduleHours →
   StartSolveWorkflow.

We stage our own Solver run on the scrubbed input, not the nightly one.

## Report

Report the following, then wait for approval:
- Filter input, passed and rejected counts
- Scrub kept count, with account exclusions by reason and phone exclusions
- Solver scheduled and unscheduled counts per lane
- ZIP mismatches and moves
- Live-check removals by reason
- Final rows per lane and hour
- The staged root URI
