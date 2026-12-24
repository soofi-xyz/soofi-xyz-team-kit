#!/bin/bash
# start-integrate.sh <day-dir> [name-suffix]: start Integrate on the staged root in <day-dir>/dest.txt.
# Run ONLY after the user explicitly approved this upload. Uploads to LiveVox.
set -euo pipefail
export AWS_PROFILE="${AWS_PROFILE:?set AWS_PROFILE to the verified prod profile}" AWS_REGION=us-east-2
D=$(cd "${1:?day dir}" && pwd); ROOT=$(cat "$D/dest.txt"); . "$D/day.env"
# A LiveVox SmartReach day runs 04:00-03:59 ET: campaigns scheduled before 04:00 ET belong to the previous
# SmartReach day and stay SCHEDULED_UNBUILT (happened 2026-12-23 with a 03:29 ET upload).
ET=$(TZ=America/New_York date +%H%M)
[ "$((10#$ET))" -ge 405 ] || { echo "refusing to start Integrate at $(TZ=America/New_York date +%H:%M) ET: wait until 04:05 ET (LiveVox SmartReach day starts at 04:00 ET)"; exit 1; }
[ "$(aws sts get-caller-identity --query Account --output text)" = 014948052063 ] || { echo "wrong AWS account"; exit 1; }
[ "$(aws ssm get-parameter --name /integrate/lane-campaigns-enabled --query Parameter.Value --output text)" = true ] || { echo "/integrate/lane-campaigns-enabled is not true"; exit 1; }
NAME=$(echo "$DAY" | tr '[:upper:]' '[:lower:]')-call-live-zip-clean-lanes${2:+-$2}-$(cat "$D/r.txt")
aws stepfunctions start-execution \
  --state-machine-arn arn:aws:states:us-east-2:014948052063:stateMachine:IntegrateStateMachineB1356213-dpT20t8jRQE8 \
  --name "$NAME" --input "{\"input_s3_uri\":\"$ROOT/scheduled_calls/\"}" --query executionArn --output text | tee "$D/integrate-arn.txt"
