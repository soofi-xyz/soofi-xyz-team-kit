# Human waits and Connect callbacks

Read this before a template waits on a person (a review task) or on any Connect
job through `WaitForCallback`.

## Chain products step to step

Chain leaf products step to step in one template: a Transform result feeds the
next step's Connect request, and Connect's result feeds the Transform answer
route. Do not hand off through EventBridge; the run then owns ordering, retries
and redrive.

Unbound shared-domain api calls fail with `Product.Unavailable` (429 and 5xx) or
`Product.Rejected` (every other 4xx); only bound calls use `ApiGateway.<status>`.
Catch `Product.Rejected` to handle a 409, 422 or 400, then read the resource to
tell which.

## Connect waits and redrive

Connect returns the stored job for a repeated `transaction_id` and neither
attaches a new `callback.task_token` nor resends the reply. So:

- A `WaitForCallback` Connect step never retries `States.Timeout` or 5xx; retry
  only `ApiGateway.429`, which happens before a job exists.
Choose each step's transaction id by what its side effect allows, and state
that choice for every `WaitForCallback` Connect step in the flow's README:

- **Must happen at most once** (sending a message, opening a ticket): keep a
  stable id from the business key, such as the message's interaction id. A
  rerun or redrive then gets the stored job and never repeats the side effect,
  even after a timeout or 5xx that may already have reached the partner. Connect
  does not call back again for a stored job, so check before the step whether
  it already happened (for a send, the message's status in the graph) and skip
  it by name. If such a step must be retried, that needs a Connect change; hand
  it to `zygarde` and `lapras`.
- **Dry run of such a step**: give it its own id per run, chosen in a `Choice`
  on the dry-run flag, for example `States.Format('{}-dry-{}', <business key>, $.input.runId)`.
  A repeated dry run then gets a new job and a callback instead of waiting
  until its timeout on a stored one, and never takes the real send's id.
- **Safe to repeat** (a poll, a round of a human wait): change the id on
  redrive: `States.Format('{}-{}', <base>, $$.Execution.RedriveCount)`. That
  needs JSONPath, so the step cannot carry `FailWhen`. Check its status in a
  following `Set` whose `FailWhen` adds
  `{ "Variable": "$$.Execution.RedriveCount", "NumericEqualsPath": "$.steps.<RoundSet>.output.redrive" }`:
  it fails the first time, and after a redrive it lets a `Choice` route back to
  the Connect step with a fresh id.

In the mock proof, run each such step twice as a dry run and twice as a real
send with the same business key: the second dry run finishes, and the second
real send sends nothing.

## Wait in rounds

Templates are capped at `TimeoutSeconds` 604800 (7 days), and a `Batch` item inherits it.
Await a person in rounds shorter than the run: each round is a fresh Connect job
(round and redrive count in the transaction id) whose poll ends with
`PollExhausted` before the step's `TimeoutSeconds`. Treat `PollExhausted` and
`States.Timeout` (a recovering catch) as "start the next round".

A pending review leaves the run `TIMED_OUT`: it must be redriven daily, and Step
Functions refuses a redrive 14 days after the run stopped. With
`ToleratedFailurePercentage` 0, one failed item stops every sibling's wait; the
redrive resumes them.

## Optional body fields

An absent `.$` path is dropped from a request body only when the step compiles
to JSONata (it has `FailWhen`); in a JSONPath step it fails the run with
`States.Runtime`. Use `FailWhen`, or compute the body in an earlier step, when a
body has optional fields. Read the compiled ASL to confirm which one a step got.
