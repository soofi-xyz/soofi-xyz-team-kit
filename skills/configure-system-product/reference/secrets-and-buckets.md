# Step secrets, readable buckets and writable prefixes

Three install-level facts decide whether a flow can run at all: which secrets its
steps may send, which buckets its runs may read, and where they may write. All
are install parameters of the System stack. Record them as install prerequisites in the
configuration bundle, so Deploy sets them before the flow is installed. Do not
patch them by hand after a run fails.

## Give a step a secret value

Never put a secret value where System or a product keeps it:

- invocation input;
- flow binding `parameters`;
- template literals;
- a parameters file staged in S3 for each run.

Each of these copies the value into execution state and history, a bucket, or a
log.

Use `Secrets` on a shared-domain api step (`"Invoke": "api"`, no `Product` or
`Binding`, method POST, PUT or PATCH). System's product-call function reads the
secret when it sends the request and puts the value into the body at the dotted
path:

```json
"StartRun": {
  "Type": "Product",
  "Invoke": "api",
  "Request": { "Method": "POST", "Path": "/transform/runs" },
  "Parameters": { "contractVersion": 2, "run_id.$": "$.input.runId" },
  "Secrets": {
    "parameters.postbackAuth": {
      "SecretArn": "<ARN of the Secrets Manager secret voapps-postback-basic>",
      "JsonKey": "basic"
    }
  },
  "Next": "WaitForRun"
}
```

- **What the run keeps:** only the ARN appears in the template, the run's state,
  history and logs. A value the product echoes back is replaced with
  `[REDACTED]`.
- **Install prerequisite:** the ARN must be listed in the install's
  `StepSecretArns` parameter, as a comma-separated list of full ARNs including
  the six-character suffix. A template naming an unlisted ARN is refused at save
  (`TEMPLATE_INVALID`). A secret removed from the list later fails the step as
  `Product.NotConfigured`. A secret encrypted with a customer-managed KMS key
  also needs that key policy to let System's product-call role decrypt.
- **Steps that cannot carry `Secrets`:** workflow steps (`"Invoke": "workflow"`),
  function steps and signed api steps (`Product` or `Binding`), because
  Step Functions builds those requests itself. Start the product through its
  shared-domain API instead, for example `POST /transform/runs` rather than the
  Transform state machine.
- **Paths:** a secret path may not replace a value that `Parameters` sets.
- **Verify on the deployment:**
  1. Check that the System stack has the `StepSecretArns` parameter;
     prismteam-ai/system#89 adds it. An older System refuses `Secrets` as an
     unknown field.
  2. Run the flow once and confirm that the execution history shows the ARN and
     no value.
  3. Confirm that a template naming an unlisted ARN is refused at save.

## Readable buckets

A run can read objects (`Batch` `ItemsFile`, `ReadObject`) only in System's
own batch bucket and the buckets the install lists in `ReadableBuckets`
(Marketplace install parameter; a live deploy's `readableBuckets` in
`cdk/config.ts`). Any other read is denied by S3 when the run reaches the step.

- **List every bucket the flow reads:**
  - literal `Uri` and `PrefixUri` values;
  - the bucket behind every runtime `Uri.$` and `PrefixUri.$`, such as the
    Transform data bucket a batch reads Transform's output from.

  Put the list in the bundle's install prerequisites. Deploy, through Skarmory,
  updates the System stack's `ReadableBuckets` binding before installing the
  flow.
- **Read the save `warnings`:** with prismteam-ai/system#89, `PUT /templates`
  and `PUT /flows` answer `warnings` when a step reads a bucket outside the
  list, or reads a bucket named only at run time while the list is empty. The
  save still succeeds. Treat any warning as a failed install check.
- **Runtime reads are not checked:** a bucket named at run time while the list
  is not empty cannot be checked at save. Name it in the prerequisites anyway,
  and prove it with a run that reaches the read.

## Writable prefixes and WriteObject

A `WriteObject` step (prismteam-ai/system#134) writes text as UTF-8 to one S3
object and sets `$.steps.<Step>.output` to a Connect file reference
`{ s3Uri, sha256, size }`: `sha256` is the lowercase hex SHA-256 of the stored
bytes and `size` their count in bytes, not characters. Pass that output
unchanged into a Connect FileRef, such as `ses-send`'s `html`.

A run can write only under the object ARN patterns the install lists in
`WritablePrefixes` (Marketplace install parameter, empty by default: a run
writes nowhere). Any other write is denied by S3 when the run reaches the step.

- **Build a per-row key in a `Set` step.** `Uri.$` takes a plain path only; an
  intrinsic there is refused at save. Format the URI first and point `Uri.$` at
  it:

  ```json
  "Target": {
    "Type": "Set",
    "Values": { "uri.$": "States.Format('s3://<bucket>/uploads/<partner>/{}.html', $.input.send_key)" },
    "Next": "SaveHtml"
  },
  "SaveHtml": {
    "Type": "WriteObject",
    "Uri.$": "$.steps.Target.output.uri",
    "Body.$": "$.steps.Render.output.html",
    "ContentType": "text/html; charset=utf-8",
    "Next": "Send"
  }
  ```

  Template paths read `$.input.*` (`$.item.*` and `$.context.*` in batch item
  steps), never a bare `$.send_key`.
- **List every prefix the flow writes** in the bundle's install prerequisites,
  as an object ARN pattern such as
  `arn:aws:s3:::<connect-landing-bucket>/uploads/ses/*`. Deploy, through
  Skarmory, updates the System stack's `WritablePrefixes` binding before
  installing the flow. A Connect landing bucket's own upload area accepts a
  same-account write with this grant alone; no Connect change is needed.
- **Read the save `warnings`:** `PUT /templates` and `PUT /flows` warn when a
  `WriteObject` names an object outside the list, when the literal start of the
  `States.Format` that builds its URI lies outside it, or when it writes an
  object named only at run time while the list is empty. The save still
  succeeds. Treat any warning as a failed install check.
- **Size and errors:** a body over `MaxBytes` (default 262,144, at most
  5,242,880 bytes) fails the step with `WriteObject.TooLarge`, and a target
  that is not an `s3://` URI with `WriteObject.Rejected`, before anything is
  written; a write outside `WritablePrefixes` fails with `AccessDenied`.
  A run's state is limited to 256 KB, input and earlier results included, so
  that is the practical limit.
- **Reruns overwrite:** the same key gets the same object again, so a rerun or
  redrive of a row is safe. Pair it with an idempotent downstream key, such as
  Connect's `send_key`.
- **Verify on the deployment:** check that the System stack has the
  `WritablePrefixes` parameter set, run the flow once, and confirm that the
  object's size and `ChecksumSHA256` (`aws s3api head-object --checksum-mode ENABLED`)
  match the step output.
