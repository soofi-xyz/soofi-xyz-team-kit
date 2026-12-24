# Triage Rules From The M2D Daily Handbook

Use these rules to sort failures and to say what each waiting Asana task needs. Always write down which bucket and why.

## The Failure Buckets

The handbook has three buckets; the Interprose 403 known issue and the last-step throttle on a document already in Interprose sit next to them and are counted separately.

### Temporary glitch

Timeouts, throttling, "service unavailable". The document is fine; the system had a bad moment.

- Next step: retry, carefully. `RERUN_FAILED` restarts the failures from scratch and costs AI money.
- If the document failed at the very last step, the work is already done and a rerun can leave duplicate copies: send it to the M2D engineering owner instead.
- Neptune-writer Lambda throttles that the state machine retried to success are not failures at all.

### Last-step throttle on a document already in Interprose

A slice-level `PartialBundleFailure` (or a failed document) whose error is a Lambda throttle (`TooManyRequests`) on a document Interprose already has (`interproseUploaded` true). It is a glitch at the last step: the upload is done.

- Do not recommend a rerun or `RERUN_FAILED`: a rerun risks a duplicate copy.
- Check whether the Persist vertex for the document is missing, and say so in the report.
- Owner: M2D engineering owner.

### Account not found

The most common failure. M2D could not match the document to one of our accounts, usually because the account's details in Interprose are missing or wrong; sometimes it is an account we never bought.

- Signals: `InterproseAccountNotFound`, "Account N not found in Interprose".
- "Persistence or upload step failed" is not a glitch: it almost always means account not found.
- Next step: check the account in Interprose and fix what is missing. If we do not own it, note it and move on. Apply the seller quirks below.
- Once the account exists, recommend the upload-only replay (run-tracker `replayRunForInterprose`) for documents that still have their saved classification (`classifiedKey`): it reuses the classification and runs no AI. Never recommend `RERUN_FAILED` for a document whose classification was saved; recommend it only for documents without a saved classification, and say that it classifies them again.
- Do not put an Interprose 403 (`InterproseClientError`) here; it has its own known-issue bucket below.

### Known issue: Interprose 403 on a stale duplicate debt

Interprose returned 403 for the debt ID Persist supplied. The cause is a stale duplicate debt in Persist, so M2D sent the wrong debt ID; the account exists.

- Signals: `InterproseClientError` with HTTP 403 on the debt ID taken from Persist.
- Do not count it as account not found or as a glitch, and do not recommend `RERUN_FAILED`: the classification was saved.
- Next step: after the debt fix / Persist data cleanup removes the stale duplicate, recover with the upload-only replay. Owner: M2D engineering owner.

### Something is broken

The file will not decrypt, a setting is wrong, or the run failed before any document was processed.

- Signals and what they really mean:
  - decrypt failures: key or staging config; ask the M2D engineering owner
  - configuration errors, missing staging-config entry, run failed before any document
  - `OpenSearchIndexFailed` / `mapper_parsing_exception` on `[embedding]`: the OpenSearch k-NN circuit breaker tripped (confirm with step 5 health); not a document problem. These documents were classified and QC'd, but the result was not saved (no `classifiedKey`). Do not recommend `RERUN_FAILED` or a DLQ redrive: both pay for AI again. The classification survives only in the document-processing Step Functions logs, which expire after 7 days, so flag the expiry date and send it to the M2D engineering owner for a classification-reuse recovery.
  - neptune-writer `LookupError`: Persist lacked the debt vertex for the account. The document is already in Interprose (`interproseUploaded` true): recommend a Persist-only repair, never a rerun or re-upload.
  - `ValueError: s3Key or classifiedKey is required`: a misleading downstream symptom; find the earlier step that failed for the same document
- Next step: investigate and fix the cause before anything runs again; the signals above say what a safe recovery looks like. Key or config problems go to the M2D engineering owner.

## Seller Quirks

| Seller | What to expect | What to do |
| --- | --- | --- |
| CAP | Media arrives before accounts are boarded, so new files fail at first with account not found. A broken key once went unnoticed for a month because of this. | Confirm the failures say account not found, not a decryption error. Once accounts are boarded, recover with the upload-only replay, not `RERUN_FAILED`. |
| SYF | Sends 200–250 files at once; media is pulled from SharePoint and has been put on the wrong page before. | At most 3 runs at once. If files look mixed up, check where they were pulled from. |
| SF | Documents often carry an old or partial account number. | Failures are normal; add the other account number in Interprose so M2D can match it. |
| GEN / DNF | Now the same seller; a GEN file can be either; files can use any of three account numbers. | M2D tries both automatically; most leftover failures are DNF files. |
| ELE (ELEE, ELER, ELEFW) | The same account number can appear in more than one portfolio; some documents are for accounts we did not buy. | Usually not ours: note it and move on. |

Big batches: never more than 3 runs at once. More concurrent runs cause timeouts in processing functions and the AI step, retries add load, and one failure becomes a chain. A burst of timeouts on a day with many concurrent runs is a batching problem, not a random glitch.

## Waiting Asana Tasks

### "Approval required for run <ID>"

Approving starts AI classification of every document (the most expensive step) and cannot be stopped from Asana. Ignore the cost estimate; it is always wrong.

- Approve when: it has documents ("Expected documents" > 0), it is new (file name not already processed in the Media project or the report), and it is expected (file name starts with the seller code, matches the portfolio, and is a regular delivery or a requested file).
- Reject when: 0 expected documents (empty or unopenable package: also look into why), a repeat (unless someone says why it should run again), or unexpected.
- If the same file is waiting for review, the earlier attempt is not finished: do that review first, then reject the duplicate.
- Repeats do not create duplicate Interprose documents (M2D skips names that "already existed in Interprose"), but every document is classified by AI again.
- Big batches: at most 3 runs at once.

Report the recommendation (approve / reject / ask) and the reason. Do not act on it.

### "Review run <ID>"

The person opens the per-document CSV and sorts failures into the three buckets. Writing `RERUN_FAILED` in the description and completing the task restarts the failures from the very beginning (costs AI again), so the cause must be fixed first (often Interprose data). Completing without that word closes the run. For account-not-found failures that kept their classification, the upload-only replay is cheaper than `RERUN_FAILED`.

Report: failure counts per bucket if readable from the task or run-tracker, and whether a rerun would help yet.

### "Engineering investigation for run <ID>"

Lists each failed document and its error. Someone reads the errors, fixes the cause or escalates to the M2D engineering owner, then completes the task so the run moves on to Review.

Report: the dominant error, its bucket, and who should own it.
