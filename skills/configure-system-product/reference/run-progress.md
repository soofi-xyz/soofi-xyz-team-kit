# Run progress and expected completion

System reports how far a running run is and when it is expected to finish
(prismteam-ai/system#122). Use it instead of estimating a long batch by hand.
Nothing is configured per flow: every flow has it.

## Where to read it

| Where | What it holds | How fresh |
| ----- | ------------- | --------- |
| `GET /invocations/{id}/status` (and `GET /invocations/{id}`), field `progress` | One run: its batches and the run's estimate | Read when asked |
| CloudWatch namespace `System/RunProgress`, dimensions `flow` and `stack` | One flow: its running runs added up | Every 2 minutes |
| `progress/<flow>/<invocationId>.json` in System's batch bucket | One running run, as one JSON line | Every 2 minutes; removed when the run ends |

`progress` is present only while `status` is `RUNNING`.

## One run: `progress`

| Field | Meaning |
| ----- | ------- |
| `batches[]` | Each started batch: `total`, `finished`, `succeeded`, `failed`, `pending`, `running` (items being worked on now, the running threads), `maxConcurrency`, `itemsPerMinute`, `remainingSeconds`, `expectedCompletionAt` |
| `remainingSeconds`, `expectedCompletionAt` | The run's estimate |
| `basis` | `throughput` or `history`: what the estimate rests on |
| `typicalSeconds`, `basedOnRuns` | With `history`: the median duration of the flow's newest succeeded runs, and how many (3 to 10) |
| `overdue` | With `history`: the run has taken longer than the typical one, so it has no estimate |

- `throughput` applies while a batch is running: items left divided by the
  rate at which items finish. The run's estimate is that of the running batch
  expected to finish last.
- `history` applies while no batch is running (a flow with no `Batch` step, or
  a run between batches): the typical duration of the flow's recent succeeded
  runs less the time this run has taken.

## One flow: `System/RunProgress`

`RunsInProgress`, `ItemsTotal`, `ItemsFinished`, `ItemsRunning`,
`ItemsPerMinute`, `RemainingSeconds` (the longest estimate among the flow's
runs) and `RunsWithoutProjection`. A flow with no running run publishes
nothing, so treat missing data as "nothing running", not as zero progress.

## Every running run: the `progress/` files

Each file is one JSON line with `invocationId`, `flow`, `executionArn`,
`executionStartedAt`, `asOf`, `runningBatches`, the summed counts of the running
batches, `itemsPerMinute`, `remainingSeconds`, `expectedCompletionAt`, `basis`
and `batches`. The prefix holds running runs only, so a table over it reads one
row per running run. To show expected completion in a report, add an Athena
table over `progress/` with one `line` string column, read the fields with
`json_extract_scalar`, and join on `invocationId`.

## What the estimate does not cover

- With `throughput` it covers the batches running now. Steps after them, and
  batches that have not started, are not in it; a run with several batches gets
  a new estimate when the next one starts.
- With `history` it is the typical time of whole runs. It does not know which
  step the run is in, and a flow with fewer than 3 succeeded runs has none.
- A batch has no estimate until its first item finishes.
- `progress` can be absent from a status answer (no batch started and no
  history, or the counts were not read within 5 seconds). Never make a template
  step or a client depend on the field being there, except a step that counts
  its own run as below, which reads it again and then fails by name.
- The 2-minute reading takes the 100 newest running runs per template; older
  ones keep the file they have.

## Count a run's own items

A `Batch` step's output names its result files, not its item counts, and flow
`metrics` are published only for succeeded runs. To put per-run counts in a
run's output, read the run's own status after its last side effect, while it
is still `RUNNING`:

1. `GET /system/invocations/{id}/status` with `id` from
   `$$.Execution.Input.invocationId`.
2. `progress.batches` lists the run's batches (up to 20) in the order they
   started. Check that the last batch you count is there (`IsPresent` on
   `progress.batches[<n>].total`).
3. If it is missing, `Wait` about 10 seconds and read once more. If it is still
   missing, fail that read with a `FailWhen` and a named error such as
   `COUNT_FAILED`. Every side effect has already happened, so a redrive runs
   only the count again.
4. Pick each batch in a `Set` and map its counts in the template `Output`:

```json
"Batches": {
  "Type": "Set",
  "As": "Batches",
  "Values": { "rows.$": "States.ArrayGetItem($.steps.RunStatus.output.progress.batches, 0)" },
  "Next": "Done"
},
"Done": {
  "Type": "Succeed",
  "Output": { "received.$": "$.steps.Batches.output.rows.total", "refused.$": "$.steps.Batches.output.rows.failed" }
}
```

Never count by reading the batches' result files, which grow by one line per
item, or by sending them to Transform as an S3 input: Transform refuses inputs
outside its approved input scope, and widening it breaks the stateless rule
([Configurer delivery](../../guide-product-work/SKILL.md#configurer-delivery)).

## Verify

Start a flow with a `Batch` of a few hundred items and read `/status` twice, a
few minutes apart: `finished` rises, `running` is at or under `maxConcurrency`,
and `expectedCompletionAt` is close to when the batch really ends. Check that
`progress/<flow>/<invocationId>.json` appears within 2 minutes and is gone
within 2 minutes of the run ending.
