# Daily Check Report Template

Write for a non-engineer. One line per area, plain words, no JSON, stack traces, ARNs, account IDs, or queue URLs. Use logical names (portfolio code, run ID, file name). Show times in UTC, with local time in brackets when the user's time zone is known.

## Result

```text
M2D daily check — <D> (UTC day) · environment: <label> · checked at <time UTC> (<local>)

1. Media transfer report: <OK | Needs attention | Could not check> — <refresh runs N/24 succeeded; latest generated <time>, data through <time>; transfers <s> ok / <f> failed; "Needs attention" <n> (<+/-> vs yesterday), or "check the report page" when the JSON cannot give it>
2. Media pickups: <...> — <scan and Capital One poller ran; files landed; missing: <file names> because <reason>>
3. Processing failures: <...> — <n> documents failed in <runs>; glitch <a>, account not found <b>, broken <c>, Interprose 403 on stale debt <d>, last-step throttle already in Interprose <e>; <one line per notable group>
4. Queues: <...> — <processing queues draining / stuck>; DLQs <total> (<+/-> since last check); oldest message <age>
   DLQ depth: <queue name> <n> (<+/-> vs <previous count> | no previous count), oldest <age>, expires <date UTC>; <next queue> ...
5. System health: <...> — <OpenSearch, Neptune (name the cluster checked), Lambda, run-tracker table in one or two sentences; say "throttles were retried, not failures" when true>
6. Asana: <n> approvals, <n> reviews, <n> engineering tasks waiting — <one line each with the recommendation>

Costs (if quoted): <amount> recorded by run-tracker; this overstates Titan embedding cost about 1000× (recorded at $0.02 per 1K tokens, real price $0.00002 per 1K).
```

Mark an area "Could not check" with the reason (expired credentials, no permission, resource not found) instead of leaving it out. If the day is still in progress, say "so far (until <time> UTC)". Always write the per-queue DLQ depth line, one entry per DLQ (including empty ones), so the next day's check can compare against this report without opening another thread.

## Open Follow-Ups

Sort every follow-up into one of two lists:

- **On us:** work the team can do itself, in the GitHub repositories it operates (such as m2d-pipeline and this team kit) or with M2D's own tools: a code or configuration fix, an upload-only replay whose blocker is gone, an approval or review assigned to the user, a failing report refresh.
- **Waiting on others:** work that needs someone outside the team first: a seller re-drop (for example Capital One re-sending parts 1 and 26), an account someone else must load into Interprose, a task assigned to another person or team. Name who it waits on. These never block closing the day.

When a problem can be fixed with a pull request to a repository the team operates, put it under "On us" even if it did no harm today. Name the repository, the file or component when known, and the fix in one line, so the user can open the PR. Do not open it yourself; this check is read-only.

```text
On us
- PR to <repository>: <fix in one line> because <problem and evidence>
- <portfolio> <n> account-not-found failures in run <ID>, accounts now in Interprose: run the upload-only replay (classification was saved, no AI cost); never RERUN_FAILED for documents with a saved classification
- Approval for run <ID>: recommend <approve/reject> because <reason>

Waiting on others
- <seller> to re-drop <file> (not extractable on their side) — waits on: <seller>
- <portfolio> account <n> not found in Interprose — waits on: <who loads accounts>; then it moves to On us as an upload-only replay
```

## Today

End the report with one verdict line:

- When "On us" is empty: `Nothing to do today. You can close the daily subtask.` Add `Waiting on others: <n> item(s), listed above.` when that list is not empty.
- Otherwise: `To do today:` followed by the "On us" items, most urgent first, then `Close the daily subtask after these.`

Lucario only says the subtask can be closed; it never closes it.
