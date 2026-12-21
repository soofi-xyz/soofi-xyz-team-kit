# Step Functions JSONata facts

System compiles some states (`ReadObject`, `WriteObject`, JSONata `Set`,
`FailWhen`) to JSONata. Step Functions' JSONata differs from the `jsonata` npm
package, and large strings hit limits the package does not have. These were
measured with `aws stepfunctions test-state` in us-east-2 in December 2026 while
building `WriteObject` (prismteam-ai/system#134).

- **`aws-sdk:s3:putObject` JSON-encodes a string `Body`** in both JSONata and
  JSONPath states: `<p>José "q"⏎</p>` is stored as `"<p>José \"q\"\n</p>"`,
  quotes and escapes included (UTF-8 kept). Step Functions cannot write raw
  text to S3; `WriteObject` writes through the product-call function instead.
- **`$hash(value, "SHA-256")`** returns the lowercase hex digest of the UTF-8
  bytes and takes a body up to the 256 KB state limit (checked at 213,750
  bytes). Only the JSONPath intrinsic `States.Hash` stops at about 10,000
  characters.
- **`$base64encode`** encodes the UTF-8 bytes in Step Functions. The npm
  package encodes Latin-1 code units, so its byte counts differ for non-ASCII
  text.
- **`$replace`** over a string of a few tens of KB fails with
  `Expression evaluation memory limit exceeded`; `$encodeUrlComponent`,
  `$hash` and `$base64encode` do not at the same size. Avoid `$replace`,
  `$split` and similar whole-string rewrites on bodies.
- **Check before relying on an expression:** run it as a JSONata Pass state
  with `aws stepfunctions test-state --definition ... --input ...` (a Pass
  state needs no role) on the largest realistic input. A Task state needs a
  `--role-arn` that may make the call.
- **Unit tests:** when evaluating compiled JSONata with the npm package, bind
  `hash` (missing from the package) and `base64encode` to Step Functions'
  UTF-8 behaviour, and say in the test which TestState run that behaviour was
  checked against.
