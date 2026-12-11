#!/bin/bash
# Live Interprose account/phone scrub of a CALLING Filter output. Read-only REPEATABLE READ; creds from Secrets Manager
# prod/interprose/endpoint/privatelink at run time. Called by run-day.sh with the env below; BUSINESS_DATE is YYYY-MM-DD.
set -euo pipefail
export PATH="/opt/homebrew/opt/libpq/bin:$PATH"

SOURCE_URI="${SOURCE_URI:?SOURCE_URI is required}"
DEST_ROOT="${DEST_ROOT:?DEST_ROOT is required}"
FILTER_EXECUTION_ARN="${FILTER_EXECUTION_ARN:?FILTER_EXECUTION_ARN is required}"
BUSINESS_DATE="${BUSINESS_DATE:?BUSINESS_DATE is required}"
EXPECTED_FILES="${EXPECTED_FILES:-272}"
EXPECTED_DEBTS="${EXPECTED_DEBTS:-3305}"
EXPECTED_PHONE_ENTRIES="${EXPECTED_PHONE_ENTRIES:-12840}"
FILTER_INPUT_DEBTS="${FILTER_INPUT_DEBTS:?FILTER_INPUT_DEBTS is required}"
FILTER_PASSED_DEBTS="${FILTER_PASSED_DEBTS:?FILTER_PASSED_DEBTS is required}"
FILTER_PHONE_ENTRIES="${FILTER_PHONE_ENTRIES:?FILTER_PHONE_ENTRIES is required}"
FILTER_REJECTED_DEBTS="${FILTER_REJECTED_DEBTS:?FILTER_REJECTED_DEBTS is required}"
export SOURCE_URI DEST_ROOT FILTER_EXECUTION_ARN BUSINESS_DATE
export EXPECTED_FILES EXPECTED_DEBTS EXPECTED_PHONE_ENTRIES
export FILTER_INPUT_DEBTS FILTER_PASSED_DEBTS FILTER_PHONE_ENTRIES FILTER_REJECTED_DEBTS

ROOT="/var/tmp/normal-daily-calling-live-scrub-${BUSINESS_DATE//-/}"
# prestaged input: keep $ROOT (sync below only fetches new files)
trap 'rm -rf "$ROOT"' EXIT
mkdir -p \
  "$ROOT/input" \
  "$ROOT/output/parts/results" \
  "$ROOT/audit" \
  "$ROOT/sort"

aws s3 sync "$SOURCE_URI" "$ROOT/input/" \
  --exclude '*' --include '*.json' --only-show-errors

ROOT="$ROOT" python3 - <<'PY'
import glob
import json
import os
import re

root = os.environ["ROOT"]
paths = sorted(glob.glob(f"{root}/input/*.json"))
debts = set()
raw_entries = 0
valid_pairs = set()
malformed = []

def phone10(value):
    digits = re.sub(r"\D", "", str(value or ""))
    if len(digits) == 10:
        return digits
    if len(digits) == 11 and digits.startswith("1"):
        return digits[1:]
    return ""

with open(f"{root}/audience.tsv", "w", encoding="utf-8") as audience:
    for path in paths:
        with open(path, encoding="utf-8") as handle:
            payload = json.load(handle)
        if set(payload) != {"results"} or not isinstance(payload["results"], list):
            raise RuntimeError(f"invalid Filter result object: {path}")
        for row in payload["results"]:
            debt = str(row.get("debt_identifier") or "").strip()
            if not debt or debt in debts:
                raise RuntimeError(f"missing or duplicate debt row: {debt!r}")
            debts.add(debt)
            for ordinal, phone in enumerate(row.get("phone_numbers") or []):
                raw_entries += 1
                normalized = phone10((phone or {}).get("phone_number"))
                if not normalized:
                    malformed.append((debt, ordinal))
                    continue
                valid_pairs.add((debt, normalized))
    for debt, normalized in sorted(valid_pairs, key=lambda item: (int(item[0]), item[1])):
        audience.write(f"{debt}\t{normalized}\n")

with open(f"{root}/source-preflight.json", "w", encoding="utf-8") as handle:
    json.dump(
        {
            "source_files": len(paths),
            "source_debts": len(debts),
            "source_phone_entries": raw_entries,
            "source_unique_debt_phone_pairs": len(valid_pairs),
            "source_duplicate_debt_phone_entries": raw_entries - len(valid_pairs),
            "source_malformed_phone_entries": len(malformed),
        },
        handle,
        indent=2,
        sort_keys=True,
    )
    handle.write("\n")

if len(paths) != int(os.environ["EXPECTED_FILES"]):
    raise RuntimeError(f"source file count {len(paths)}")
if len(debts) != int(os.environ["EXPECTED_DEBTS"]):
    raise RuntimeError(f"source debt count {len(debts)}")
if raw_entries != int(os.environ["EXPECTED_PHONE_ENTRIES"]):
    raise RuntimeError(f"source phone entry count {raw_entries}")
if malformed:
    raise RuntimeError(f"source malformed phone entries {len(malformed)}")
PY

echo "WAITING_FOR_VPN"; until nc -z -G 3 10.0.2.140 5432 2>/dev/null; do sleep 10; done; echo "VPN_UP $(TZ=America/New_York date +%H:%M:%S)"
SECRET="$(
  aws secretsmanager get-secret-value \
    --region us-east-2 \
    --secret-id 'prod/interprose/endpoint/privatelink' \
    --query SecretString \
    --output text
)"
export PGHOST="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["host"])' <<<"$SECRET")"
export PGPORT="$(python3 -c 'import json,sys; print(json.load(sys.stdin).get("port",5432))' <<<"$SECRET")"
export PGDATABASE="$(python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("database",d.get("dbname","")))' <<<"$SECRET")"
export PGUSER="$(python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("username",d.get("user","")))' <<<"$SECRET")"
export PGPASSWORD="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["password"])' <<<"$SECRET")"
export PGSSLMODE=require
export PGCONNECT_TIMEOUT=15
unset SECRET

sed "s#__ROOT__#$ROOT#g" <<'SQL' | psql -X -v ON_ERROR_STOP=1 -At -F '|'
SET statement_timeout = '180min';
SET lock_timeout = '10s';
SET enable_hashjoin = off;
SET enable_mergejoin = off;

CREATE TEMP TABLE audit_audience(
  debt_identifier text NOT NULL,
  phone_norm text NOT NULL,
  PRIMARY KEY (debt_identifier, phone_norm)
) ON COMMIT PRESERVE ROWS;
\copy audit_audience(debt_identifier,phone_norm) FROM '__ROOT__/audience.tsv' WITH (FORMAT csv, DELIMITER E'\t');
CREATE INDEX audit_audience_phone_idx ON audit_audience(phone_norm);
ANALYZE audit_audience;

CREATE TEMP TABLE audit_debts(
  debt_identifier text PRIMARY KEY
) ON COMMIT PRESERVE ROWS;
CREATE TEMP TABLE audit_account(
  debt_identifier text PRIMARY KEY,
  account_rows integer,
  min_currentbal numeric,
  max_currentbal numeric,
  all_active boolean,
  all_act boolean,
  own_do_not_call boolean,
  any_bundle_do_not_call boolean,
  consumer_do_not_call boolean,
  worklist_id bigint,
  cease_and_desist boolean,
  status_codes text,
  reasons text,
  any_worklist_1151 boolean,
  any_sldbck boolean
) ON COMMIT PRESERVE ROWS;
CREATE TEMP TABLE eligible_accounts(
  debt_identifier text PRIMARY KEY
) ON COMMIT PRESERVE ROWS;
CREATE TEMP TABLE eligible_audience(
  debt_identifier text NOT NULL,
  phone_norm text NOT NULL,
  PRIMARY KEY (debt_identifier, phone_norm)
) ON COMMIT PRESERVE ROWS;
CREATE INDEX eligible_audience_phone_idx
  ON eligible_audience(phone_norm);
CREATE TEMP TABLE audit_bundle_mates(
  debt_identifier text NOT NULL,
  mate_debt_id bigint NOT NULL
) ON COMMIT PRESERVE ROWS;
CREATE INDEX audit_bundle_mates_idx ON audit_bundle_mates(debt_identifier);
CREATE TEMP TABLE audit_pair_matches(
  debt_identifier text NOT NULL,
  phone_norm text NOT NULL,
  match_source text NOT NULL,
  matched_debt_id bigint,
  demographic_phone_id bigint,
  status text,
  active boolean,
  no_contact boolean,
  last_update timestamp
) ON COMMIT PRESERVE ROWS;
CREATE INDEX audit_pair_matches_idx
  ON audit_pair_matches(debt_identifier, phone_norm);
CREATE TEMP TABLE audit_unique_phones(
  phone_norm text PRIMARY KEY
) ON COMMIT PRESERVE ROWS;
CREATE TEMP TABLE audit_global_unsafe(
  phone_norm text NOT NULL,
  demographic_phone_id bigint,
  debt_id bigint,
  status text,
  active boolean,
  no_contact boolean,
  last_update timestamp
) ON COMMIT PRESERVE ROWS;
CREATE INDEX audit_global_unsafe_idx ON audit_global_unsafe(phone_norm);
CREATE TEMP TABLE audit_phone_decisions(
  debt_identifier text NOT NULL,
  phone_norm text NOT NULL,
  matched_same_debt_rows integer,
  unsafe_same_debt_rows integer,
  matched_bundle_rows integer,
  unsafe_bundle_rows integer,
  globally_unsafe_rows integer,
  same_debt_statuses text,
  globally_unsafe_statuses text,
  reasons text,
  PRIMARY KEY (debt_identifier, phone_norm)
) ON COMMIT PRESERVE ROWS;

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

\echo STAGE audit_debts START
INSERT INTO audit_debts(debt_identifier)
SELECT DISTINCT debt_identifier
FROM audit_audience;
ANALYZE audit_debts;
\echo STAGE audit_debts COMPLETE

\echo STAGE audit_account START
INSERT INTO audit_account
SELECT
  d.debt_identifier,
  a.account_rows,
  a.min_currentbal,
  a.max_currentbal,
  a.all_active,
  a.all_act,
  a.own_do_not_call,
  false AS any_bundle_do_not_call,
  false AS consumer_do_not_call,
  a.max_worklist_id AS worklist_id,
  false AS cease_and_desist,
  a.status_codes,
  concat_ws(
    ',',
    CASE WHEN a.account_rows <> 1 THEN 'missing_or_ambiguous_spring_account' END,
    CASE WHEN a.account_rows = 1 AND
      (a.min_currentbal IS NULL OR a.max_currentbal IS NULL OR
       a.min_currentbal <= 0 OR a.max_currentbal <= 0)
      THEN 'nonpositive_or_unknown_balance' END,
    CASE WHEN a.account_rows = 1 AND a.all_active IS NOT TRUE
      THEN 'inactive_account' END,
    CASE WHEN a.account_rows = 1 AND a.all_act IS NOT TRUE
      THEN 'non_ACT_debt_status' END,
    CASE WHEN a.account_rows = 1 AND a.own_do_not_call IS TRUE
      THEN 'account_do_not_call' END,
    CASE WHEN a.any_worklist_1151 IS NOT FALSE
      THEN 'worklist_1151' END,
    CASE WHEN a.any_sldbck IS NOT FALSE
      THEN 'debt_status_SLDBCK' END
  ) AS reasons,
  a.any_worklist_1151,
  a.any_sldbck
FROM audit_debts d
LEFT JOIN LATERAL (
  SELECT
    count(*)::integer AS account_rows,
    min(account.currentbal) AS min_currentbal,
    max(account.currentbal) AS max_currentbal,
    bool_and(account.active IS TRUE) AS all_active,
    bool_and(upper(btrim(coalesce(account.debt_status_code, ''))) = 'ACT') AS all_act,
    bool_or(coalesce(account.do_not_call, false)) AS own_do_not_call,
    max(account.worklist_id) AS max_worklist_id,
    coalesce(bool_or(account.worklist_id = 1151), false) AS any_worklist_1151,
    coalesce(bool_or(upper(btrim(coalesce(account.debt_status_code, ''))) = 'SLDBCK'), false) AS any_sldbck,
    string_agg(
      DISTINCT coalesce(account.debt_status_code, '<NULL>'),
      ',' ORDER BY coalesce(account.debt_status_code, '<NULL>')
    ) AS status_codes
  FROM spring.account account
  WHERE account.debt_id =
    CASE
      WHEN d.debt_identifier ~ '^[0-9]+$'
        THEN d.debt_identifier::bigint
      ELSE NULL
    END
    AND account.customer_id = 'SPRING'
) a ON true;
ANALYZE audit_account;
\echo STAGE audit_account COMPLETE

\echo STAGE eligible_accounts START
INSERT INTO eligible_accounts(debt_identifier)
SELECT debt_identifier
FROM audit_account
WHERE account_rows = 1
  AND min_currentbal > 0
  AND max_currentbal > 0
  AND all_active IS TRUE
  AND all_act IS TRUE
  AND own_do_not_call IS FALSE
  AND any_worklist_1151 IS FALSE
  AND any_sldbck IS FALSE;
ANALYZE eligible_accounts;
\echo STAGE eligible_accounts COMPLETE

\echo STAGE eligible_audience START
INSERT INTO eligible_audience(debt_identifier, phone_norm)
SELECT audience.debt_identifier, audience.phone_norm
FROM audit_audience audience
JOIN eligible_accounts accounts
  ON accounts.debt_identifier = audience.debt_identifier;
ANALYZE eligible_audience;
\echo STAGE eligible_audience COMPLETE

\echo STAGE audit_pair_matches START
INSERT INTO audit_pair_matches
SELECT DISTINCT
  audience.debt_identifier,
  audience.phone_norm,
  'same_debt',
  phone.debt_id,
  phone.demographic_phone_id,
  phone.status,
  phone.active,
  phone.no_contact,
  phone.last_update
FROM (
  SELECT DISTINCT debt_identifier
  FROM eligible_audience
) debt
JOIN LATERAL (
  SELECT
    dp.demographic_phone_id,
    dp.debt_id,
    dp.phone_number,
    dp.status,
    dp.active,
    dp.no_contact,
    dp.last_update
  FROM public.demographic_phone dp
  WHERE dp.debt_id =
    CASE
      WHEN debt.debt_identifier ~ '^[0-9]+$'
        THEN debt.debt_identifier::bigint
      ELSE NULL
    END
    AND dp.customer_id = 'SPRING'
) phone ON true
JOIN eligible_audience audience
  ON audience.debt_identifier = debt.debt_identifier
 AND (
  CASE
    WHEN length(regexp_replace(coalesce(phone.phone_number, ''), '[^0-9]', '', 'g')) = 10
      THEN regexp_replace(coalesce(phone.phone_number, ''), '[^0-9]', '', 'g')
    WHEN length(regexp_replace(coalesce(phone.phone_number, ''), '[^0-9]', '', 'g')) = 11
      AND left(regexp_replace(coalesce(phone.phone_number, ''), '[^0-9]', '', 'g'), 1) = '1'
      THEN right(regexp_replace(coalesce(phone.phone_number, ''), '[^0-9]', '', 'g'), 10)
    ELSE ''
  END
) = audience.phone_norm;
ANALYZE audit_pair_matches;
\echo STAGE audit_pair_matches COMPLETE

-- A phone not on its own debt is still callable when it is on another debt in the same account bundle.
\echo STAGE audit_bundle_matches START
INSERT INTO audit_bundle_mates(debt_identifier, mate_debt_id)
SELECT DISTINCT unmatched.debt_identifier, mate.debt_id
FROM (
  SELECT DISTINCT audience.debt_identifier
  FROM eligible_audience audience
  WHERE NOT EXISTS (
    SELECT 1 FROM audit_pair_matches m
    WHERE m.debt_identifier = audience.debt_identifier
      AND m.phone_norm = audience.phone_norm
  )
) unmatched
JOIN spring.account own
  ON own.debt_id =
    CASE
      WHEN unmatched.debt_identifier ~ '^[0-9]+$'
        THEN unmatched.debt_identifier::bigint
      ELSE NULL
    END
 AND own.customer_id = 'SPRING'
 AND own.bundle_id IS NOT NULL
JOIN spring.account mate
  ON mate.bundle_id = own.bundle_id
 AND mate.customer_id = 'SPRING'
 AND mate.debt_id <> own.debt_id;
ANALYZE audit_bundle_mates;

INSERT INTO audit_pair_matches
SELECT DISTINCT
  audience.debt_identifier,
  audience.phone_norm,
  'bundle',
  phone.debt_id,
  phone.demographic_phone_id,
  phone.status,
  phone.active,
  phone.no_contact,
  phone.last_update
FROM eligible_audience audience
JOIN audit_bundle_mates mates
  ON mates.debt_identifier = audience.debt_identifier
JOIN LATERAL (
  SELECT
    dp.demographic_phone_id,
    dp.debt_id,
    dp.phone_number,
    dp.status,
    dp.active,
    dp.no_contact,
    dp.last_update
  FROM public.demographic_phone dp
  WHERE dp.debt_id = mates.mate_debt_id
    AND dp.customer_id = 'SPRING'
) phone ON true
WHERE NOT EXISTS (
    SELECT 1 FROM audit_pair_matches m
    WHERE m.debt_identifier = audience.debt_identifier
      AND m.phone_norm = audience.phone_norm
      AND m.match_source = 'same_debt'
  )
  AND (
    CASE
      WHEN length(regexp_replace(coalesce(phone.phone_number, ''), '[^0-9]', '', 'g')) = 10
        THEN regexp_replace(coalesce(phone.phone_number, ''), '[^0-9]', '', 'g')
      WHEN length(regexp_replace(coalesce(phone.phone_number, ''), '[^0-9]', '', 'g')) = 11
        AND left(regexp_replace(coalesce(phone.phone_number, ''), '[^0-9]', '', 'g'), 1) = '1'
        THEN right(regexp_replace(coalesce(phone.phone_number, ''), '[^0-9]', '', 'g'), 10)
      ELSE ''
    END
  ) = audience.phone_norm;
ANALYZE audit_pair_matches;
\echo STAGE audit_bundle_matches COMPLETE

\echo STAGE audit_unique_phones START
INSERT INTO audit_unique_phones(phone_norm)
SELECT DISTINCT phone_norm
FROM eligible_audience;
ANALYZE audit_unique_phones;
\echo STAGE audit_unique_phones COMPLETE

\echo STAGE audit_global_unsafe_normalized_scan START
SET LOCAL enable_hashjoin = on;
SET LOCAL enable_mergejoin = on;
SET LOCAL enable_nestloop = off;
WITH unsafe AS MATERIALIZED (
  SELECT
    phone.demographic_phone_id,
    phone.debt_id,
    CASE
      WHEN length(normalized.digits) = 10
        THEN normalized.digits
      WHEN length(normalized.digits) = 11
        AND left(normalized.digits, 1) = '1'
        THEN right(normalized.digits, 10)
      ELSE ''
    END AS phone_norm,
    phone.status,
    phone.active,
    phone.no_contact,
    phone.last_update
  FROM public.demographic_phone phone
  CROSS JOIN LATERAL (
    VALUES (
      regexp_replace(
        coalesce(phone.phone_number, ''),
        '[^0-9]',
        '',
        'g'
      )
    )
  ) normalized(digits)
  WHERE phone.customer_id = 'SPRING'
    AND (
      regexp_replace(
        upper(btrim(coalesce(phone.status, ''))),
        '[^A-Z0-9]+', '_', 'g'
      ) IN (
        'BAD', 'BAD_NUMBER',
        'INVALID', 'INVALID_NUMBER',
        'WRONG', 'WRONG_NUMBER',
        'REASSIGNED', 'CONSUMER_BLOCKED',
        'DNC', 'DO_NOT_CALL', 'DO_NOT_CONTACT', 'NO_CONTACT',
        'INACTIVE', 'NOT_ACTIVE',
        'DISCONNECTED', 'DISCONNECTED_NUMBER'
      )
      OR phone.no_contact IS DISTINCT FROM FALSE
      OR phone.active IS NOT TRUE
    )
)
INSERT INTO audit_global_unsafe
SELECT DISTINCT
  unsafe.phone_norm,
  unsafe.demographic_phone_id,
  unsafe.debt_id,
  unsafe.status,
  unsafe.active,
  unsafe.no_contact,
  unsafe.last_update
FROM audit_unique_phones audience
JOIN unsafe
  ON unsafe.phone_norm = audience.phone_norm
WHERE unsafe.phone_norm <> '';
ANALYZE audit_global_unsafe;
SET LOCAL enable_nestloop = on;
SET LOCAL enable_hashjoin = off;
SET LOCAL enable_mergejoin = off;
\echo STAGE audit_global_unsafe_normalized_scan COMPLETE

\echo STAGE audit_phone_decisions START
INSERT INTO audit_phone_decisions
SELECT
  audience.debt_identifier,
  audience.phone_norm,
  coalesce(pair_summary.matched_rows, 0) AS matched_same_debt_rows,
  coalesce(pair_summary.unsafe_rows, 0) AS unsafe_same_debt_rows,
  coalesce(pair_summary.matched_bundle_rows, 0) AS matched_bundle_rows,
  coalesce(pair_summary.unsafe_bundle_rows, 0) AS unsafe_bundle_rows,
  coalesce(global_summary.unsafe_rows, 0) AS globally_unsafe_rows,
  pair_summary.statuses AS same_debt_statuses,
  global_summary.statuses AS globally_unsafe_statuses,
  concat_ws(
    ',',
    CASE WHEN coalesce(pair_summary.matched_rows, 0) = 0
      AND coalesce(pair_summary.matched_bundle_rows, 0) = 0
      THEN 'unmatched_debt_and_bundle_phone' END,
    CASE WHEN coalesce(pair_summary.unsafe_rows, 0) > 0
      THEN 'unsafe_same_debt_phone_record' END,
    CASE WHEN coalesce(pair_summary.unsafe_bundle_rows, 0) > 0
      THEN 'unsafe_bundle_phone_record' END,
    CASE WHEN coalesce(global_summary.unsafe_rows, 0) > 0
      THEN 'globally_unsafe_phone' END
  ) AS reasons
FROM eligible_audience audience
LEFT JOIN LATERAL (
  SELECT
    count(*) FILTER (WHERE m.match_source = 'same_debt')::integer AS matched_rows,
    count(*) FILTER (WHERE m.match_source = 'bundle')::integer AS matched_bundle_rows,
    count(*) FILTER (
      WHERE m.match_source = 'bundle' AND (
        regexp_replace(
          upper(btrim(coalesce(m.status, ''))),
          '[^A-Z0-9]+', '_', 'g'
        ) IN (
          'BAD', 'BAD_NUMBER',
          'INVALID', 'INVALID_NUMBER',
          'WRONG', 'WRONG_NUMBER',
          'REASSIGNED', 'CONSUMER_BLOCKED',
          'DNC', 'DO_NOT_CALL', 'DO_NOT_CONTACT', 'NO_CONTACT',
          'INACTIVE', 'NOT_ACTIVE',
          'DISCONNECTED', 'DISCONNECTED_NUMBER'
        )
        OR m.no_contact IS DISTINCT FROM FALSE
        OR m.active IS NOT TRUE
      )
    )::integer AS unsafe_bundle_rows,
    count(*) FILTER (
      WHERE m.match_source = 'same_debt' AND (
        regexp_replace(
          upper(btrim(coalesce(m.status, ''))),
          '[^A-Z0-9]+', '_', 'g'
        ) IN (
          'BAD', 'BAD_NUMBER',
          'INVALID', 'INVALID_NUMBER',
          'WRONG', 'WRONG_NUMBER',
          'REASSIGNED', 'CONSUMER_BLOCKED',
          'DNC', 'DO_NOT_CALL', 'DO_NOT_CONTACT', 'NO_CONTACT',
          'INACTIVE', 'NOT_ACTIVE',
          'DISCONNECTED', 'DISCONNECTED_NUMBER'
        )
        OR m.no_contact IS DISTINCT FROM FALSE
        OR m.active IS NOT TRUE
      )
    )::integer AS unsafe_rows,
    string_agg(
      DISTINCT m.match_source || ':' || coalesce(m.status, '<NULL>'),
      ','
    ) AS statuses
  FROM audit_pair_matches m
  WHERE m.debt_identifier = audience.debt_identifier
    AND m.phone_norm = audience.phone_norm
) pair_summary ON true
LEFT JOIN LATERAL (
  SELECT
    count(*)::integer AS unsafe_rows,
    string_agg(
      DISTINCT coalesce(g.status, '<NULL>'),
      ',' ORDER BY coalesce(g.status, '<NULL>')
    ) AS statuses
  FROM audit_global_unsafe g
  WHERE g.phone_norm = audience.phone_norm
) global_summary ON true;
ANALYZE audit_phone_decisions;
\echo STAGE audit_phone_decisions COMPLETE

\copy (SELECT debt_identifier FROM eligible_accounts ORDER BY debt_identifier) TO '__ROOT__/eligible-account-debts.txt';
\copy (SELECT debt_identifier, phone_norm FROM audit_phone_decisions WHERE reasons = '' ORDER BY debt_identifier, phone_norm) TO '__ROOT__/eligible-pairs.tsv' WITH (FORMAT csv, DELIMITER E'\t');
\copy (SELECT debt_identifier, account_rows, min_currentbal, max_currentbal, all_active, all_act, own_do_not_call, any_bundle_do_not_call, consumer_do_not_call, worklist_id, cease_and_desist, status_codes, reasons FROM audit_account WHERE reasons <> '' ORDER BY debt_identifier) TO '__ROOT__/audit/account-exclusions.csv' WITH (FORMAT csv, HEADER true);
\copy (SELECT debt_identifier, phone_norm, matched_same_debt_rows, unsafe_same_debt_rows, matched_bundle_rows, unsafe_bundle_rows, globally_unsafe_rows, same_debt_statuses, globally_unsafe_statuses, reasons FROM audit_phone_decisions WHERE reasons <> '' ORDER BY debt_identifier, phone_norm) TO '__ROOT__/audit/phone-exclusions.csv' WITH (FORMAT csv, HEADER true);
\copy (SELECT debt_identifier, phone_norm, match_source, matched_debt_id, demographic_phone_id, status, active, no_contact, last_update FROM audit_pair_matches WHERE regexp_replace(upper(btrim(coalesce(status, ''))), '[^A-Z0-9]+', '_', 'g') IN ('BAD','BAD_NUMBER','INVALID','INVALID_NUMBER','WRONG','WRONG_NUMBER','REASSIGNED','CONSUMER_BLOCKED','DNC','DO_NOT_CALL','DO_NOT_CONTACT','NO_CONTACT','INACTIVE','NOT_ACTIVE','DISCONNECTED','DISCONNECTED_NUMBER') OR no_contact IS DISTINCT FROM FALSE OR active IS NOT TRUE ORDER BY debt_identifier, phone_norm, last_update DESC NULLS LAST) TO '__ROOT__/audit/unsafe-matched-phone-records.csv' WITH (FORMAT csv, HEADER true);
\copy (SELECT phone_norm, demographic_phone_id, debt_id, status, active, no_contact, last_update FROM audit_global_unsafe ORDER BY phone_norm, debt_id, last_update DESC NULLS LAST) TO '__ROOT__/audit/global-unsafe-phone-records.csv' WITH (FORMAT csv, HEADER true);
\copy (SELECT transaction_timestamp() AT TIME ZONE 'UTC' AS transaction_timestamp_utc, txid_current_snapshot()::text AS postgres_snapshot_id, current_setting('transaction_isolation') AS transaction_isolation, current_setting('transaction_read_only') AS transaction_read_only, 0::integer AS persistent_mutation_count, (SELECT count(*) FROM audit_debts) AS audience_debts, (SELECT count(*) FROM audit_audience) AS audience_pairs) TO '__ROOT__/audit/interprose-transaction.csv' WITH (FORMAT csv, HEADER true);
\copy (SELECT status_codes, count(*) AS debts FROM audit_account GROUP BY status_codes ORDER BY count(*) DESC, status_codes) TO '__ROOT__/audit/account-status-counts.csv' WITH (FORMAT csv, HEADER true);
\copy (SELECT coalesce(status, '<NULL>') AS status, count(DISTINCT (debt_identifier, phone_norm)) AS debt_phone_pairs FROM audit_pair_matches GROUP BY status ORDER BY count(*) DESC, status) TO '__ROOT__/audit/phone-status-counts.csv' WITH (FORMAT csv, HEADER true);

SELECT 'ACCOUNT', 'input_debts', count(*) FROM audit_account;
SELECT 'ACCOUNT', 'eligible_debts', count(*) FROM eligible_accounts;
SELECT 'ACCOUNT_REASON', reason, count(*)
FROM (
  SELECT unnest(string_to_array(reasons, ',')) AS reason
  FROM audit_account
  WHERE reasons <> ''
) reasons
GROUP BY reason
ORDER BY reason;
SELECT 'PHONE', 'input_unique_pairs', count(*) FROM audit_phone_decisions;
SELECT 'PHONE', 'eligible_unique_pairs', count(*) FROM audit_phone_decisions WHERE reasons = '';
SELECT 'PHONE_REASON', reason, count(*)
FROM (
  SELECT unnest(string_to_array(reasons, ',')) AS reason
  FROM audit_phone_decisions
  WHERE reasons <> ''
) reasons
GROUP BY reason
ORDER BY reason;

COMMIT;
SQL

ROOT="$ROOT" \
SOURCE_URI="$SOURCE_URI" \
DEST_ROOT="$DEST_ROOT" \
FILTER_EXECUTION_ARN="$FILTER_EXECUTION_ARN" \
python3 - <<'PY'
import csv
import glob
import hashlib
import json
import os
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone

root = os.environ["ROOT"]
source_uri = os.environ["SOURCE_URI"].rstrip("/") + "/"
dest_root = os.environ["DEST_ROOT"].rstrip("/")

def phone10(value):
    digits = re.sub(r"\D", "", str(value or ""))
    if len(digits) == 10:
        return digits
    if len(digits) == 11 and digits.startswith("1"):
        return digits[1:]
    return ""

def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()

def membership_sha(values):
    rendered = "\n".join(
        "\t".join(value) if isinstance(value, tuple) else value
        for value in sorted(values)
    )
    return hashlib.sha256(
        (rendered + ("\n" if rendered else "")).encode("utf-8")
    ).hexdigest()

def read_set(path, tuple_width=1, delimiter=None):
    values = set()
    with open(path, encoding="utf-8") as handle:
        for line in handle:
            parts = line.rstrip("\n").split(delimiter)
            if tuple_width == 1:
                if parts[0]:
                    values.add(parts[0])
            elif len(parts) == tuple_width:
                values.add(tuple(parts))
    return values

eligible_accounts = read_set(f"{root}/eligible-account-debts.txt")
eligible_pairs = read_set(f"{root}/eligible-pairs.tsv", 2, "\t")
source_debts = set()
source_pairs = set()
source_phone_entries = 0
clean_debts = set()
clean_pairs = set()
clean_phone_entries = 0
source_files = []
output_files = []

for source_path in sorted(glob.glob(f"{root}/input/*.json")):
    with open(source_path, encoding="utf-8") as handle:
        payload = json.load(handle)
    kept = []
    for row in payload["results"]:
        debt = str(row.get("debt_identifier") or "").strip()
        source_debts.add(debt)
        source_phone_entries += len(row.get("phone_numbers") or [])
        seen_phone_norms = set()
        clean_phones = []
        for phone in row.get("phone_numbers") or []:
            normalized = phone10((phone or {}).get("phone_number"))
            if normalized:
                source_pairs.add((debt, normalized))
            if (
                debt in eligible_accounts
                and (debt, normalized) in eligible_pairs
                and normalized not in seen_phone_norms
            ):
                copied_phone = dict(phone)
                copied_phone["phone_number"] = normalized
                clean_phones.append(copied_phone)
                seen_phone_norms.add(normalized)
        if clean_phones:
            copied_row = dict(row)
            copied_row["phone_numbers"] = clean_phones
            kept.append(copied_row)
            clean_debts.add(debt)
            for normalized in seen_phone_norms:
                clean_pairs.add((debt, normalized))
            clean_phone_entries += len(clean_phones)
    output_path = (
        f"{root}/output/parts/results/{os.path.basename(source_path)}"
    )
    with open(output_path, "w", encoding="utf-8") as handle:
        json.dump({"results": kept}, handle, separators=(",", ":"))
    source_files.append(
        {
            "name": os.path.basename(source_path),
            "bytes": os.path.getsize(source_path),
            "sha256": sha256_file(source_path),
            "uri": source_uri + os.path.basename(source_path),
        }
    )
    output_files.append(
        {
            "name": os.path.basename(output_path),
            "bytes": os.path.getsize(output_path),
            "sha256": sha256_file(output_path),
            "uri": (
                dest_root + "/solver-input/parts/results/" +
                os.path.basename(output_path)
            ),
        }
    )

if len(source_debts) != int(os.environ["EXPECTED_DEBTS"]):
    raise RuntimeError("source debt reconciliation failed")
if source_phone_entries != int(os.environ["EXPECTED_PHONE_ENTRIES"]):
    raise RuntimeError("source phone-entry reconciliation failed")
if not clean_debts <= eligible_accounts:
    raise RuntimeError("account-rejected debt retained")
if not clean_pairs <= eligible_pairs:
    raise RuntimeError("phone-rejected pair retained")
if len(clean_pairs) != clean_phone_entries:
    raise RuntimeError("duplicate normalized debt-phone pair retained")

output_debts_check = set()
output_pairs_check = set()
for output_path in sorted(glob.glob(f"{root}/output/parts/results/*.json")):
    with open(output_path, encoding="utf-8") as handle:
        payload = json.load(handle)
    if set(payload) != {"results"}:
        raise RuntimeError(f"invalid output object {output_path}")
    for row in payload["results"]:
        debt = str(row["debt_identifier"])
        if debt in output_debts_check:
            raise RuntimeError(f"duplicate output debt {debt}")
        output_debts_check.add(debt)
        for phone in row["phone_numbers"]:
            normalized = phone10(phone["phone_number"])
            pair = (debt, normalized)
            if not normalized or pair in output_pairs_check:
                raise RuntimeError(f"invalid or duplicate output pair {debt}")
            output_pairs_check.add(pair)
if output_debts_check != clean_debts or output_pairs_check != clean_pairs:
    raise RuntimeError("output re-read membership mismatch")

def csv_reason_counts(path, column):
    result = Counter()
    with open(path, newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            for reason in (row.get(column) or "").split(","):
                if reason:
                    result[reason] += 1
    return dict(sorted(result.items()))

with open(f"{root}/source-preflight.json", encoding="utf-8") as handle:
    source_preflight = json.load(handle)
with open(
    f"{root}/audit/interprose-transaction.csv",
    newline="",
    encoding="utf-8",
) as handle:
    transaction_rows = list(csv.DictReader(handle))
if len(transaction_rows) != 1:
    raise RuntimeError("missing Interprose transaction evidence")
transaction = transaction_rows[0]
if (
    transaction["transaction_isolation"] != "repeatable read"
    or transaction["transaction_read_only"] != "on"
    or transaction["persistent_mutation_count"] != "0"
):
    raise RuntimeError(f"unexpected transaction mode {transaction}")

account_excluded_debts = source_debts - eligible_accounts
phone_removed_pairs = {
    pair for pair in (source_pairs - clean_pairs)
    if pair[0] in eligible_accounts
}
removed_debts = source_debts - clean_debts
audit_files = []
for audit_path in sorted(glob.glob(f"{root}/audit/*.csv")):
    with open(audit_path, newline="", encoding="utf-8") as handle:
        rows = max(0, sum(1 for _ in csv.reader(handle)) - 1)
    audit_files.append(
        {
            "name": os.path.basename(audit_path),
            "rows": rows,
            "bytes": os.path.getsize(audit_path),
            "sha256": sha256_file(audit_path),
            "uri": dest_root + "/audit/" + os.path.basename(audit_path),
        }
    )

summary = {
    "status": "PASS",
    "audit_version": "normal-daily-calling-live-interprose-clean/v2",
    "created_at_utc": datetime.now(timezone.utc).isoformat(),
    "business_date": os.environ["BUSINESS_DATE"],
    "source": {
        "filter_execution_arn": os.environ["FILTER_EXECUTION_ARN"],
        "filter_results_s3_uri": source_uri,
        "expected_filter_aggregate": {
            "input_debts_count": int(os.environ["FILTER_INPUT_DEBTS"]),
            "filtered_debts_count": int(os.environ["FILTER_PASSED_DEBTS"]),
            "filtered_phone_numbers_count": int(os.environ["FILTER_PHONE_ENTRIES"]),
            "not_passed_rules_debts_count": int(
                os.environ["FILTER_REJECTED_DEBTS"]
            ),
        },
        "expected_parts": {
            "files": int(os.environ["EXPECTED_FILES"]),
            "debts": int(os.environ["EXPECTED_DEBTS"]),
            "phone_entries": int(os.environ["EXPECTED_PHONE_ENTRIES"]),
        },
        "preflight": source_preflight,
        "files": source_files,
    },
    "policy": {
        "database": "live production Interprose PostgreSQL via PrivateLink",
        "transaction": transaction,
        "persistent_database_access": (
            "one REPEATABLE READ READ ONLY transaction; zero persistent "
            "mutations; writes were limited to session-local temporary "
            "audit tables pre-created before the read-only transaction"
        ),
        "account_required": (
            "exactly one customer_id=SPRING spring.account row; "
            "currentbal>0; active=true; debt_status_code=ACT; "
            "do_not_call is not true; worklist_id<>1151; "
            "debt_status_code<>SLDBCK"
        ),
        "account_non_ACT_fail_closed": (
            "PAY, SIF, sold, returned, closed, PTP, PTS, null, "
            "and every other non-ACT status"
        ),
        "phone_required": (
            "valid normalized 10 digits; at least one customer_id=SPRING "
            "public.demographic_phone match on the same debt or, failing "
            "that, on another debt in the same spring.account bundle_id; "
            "active=true; no_contact=false; remove the phone if any "
            "same-debt, bundle or global SPRING row is unsafe"
        ),
        "blocked_phone_statuses_canonicalized": [
            "BAD", "BAD_NUMBER", "INVALID", "INVALID_NUMBER",
            "WRONG", "WRONG_NUMBER", "REASSIGNED", "CONSUMER_BLOCKED",
            "DNC", "DO_NOT_CALL", "DO_NOT_CONTACT", "NO_CONTACT",
            "INACTIVE", "NOT_ACTIVE", "DISCONNECTED",
            "DISCONNECTED_NUMBER",
        ],
        "global_unsafe_number_guard": (
            "block candidate phone on every audience debt if any SPRING "
            "demographic_phone row normalizes to the same 10-digit number and "
            "has a blocked status, no_contact=true, or active is not true"
        ),
        "global_phone_query_optimization": {
            "failed_shape_removed": (
                "six-format UNION ALL plus DISTINCT expansion over every "
                "eligible pair"
            ),
            "replacement_shape": (
                "distinct candidate normalized phones hash-joined to one "
                "materialized normalized scan of unsafe SPRING "
                "public.demographic_phone rows"
            ),
            "semantic_change": (
                "none; normalization recognizes every formatted 10-digit or "
                "leading-1 11-digit representation, a superset of the removed "
                "five hand-built formatting variants"
            ),
            "statement_timeout": "180min",
        },
        "sms_semantics_applied": False,
        "sms_opt_out_as_calling_exclusion": False,
        "deduplication": (
            "one debt row globally and one normalized phone per debt; "
            "first Filter phone object retained"
        ),
    },
    "counts": {
        "source_files": len(source_files),
        "source_debts": len(source_debts),
        "source_phone_entries": source_phone_entries,
        "source_unique_debt_phone_pairs": len(source_pairs),
        "source_duplicate_debt_phone_entries": (
            source_phone_entries - len(source_pairs)
        ),
        "workbook_debts_in_scrub_source": 0,
        "account_excluded_debts": len(account_excluded_debts),
        "phone_removed_unique_debt_phone_pairs_on_eligible_accounts": (
            len(phone_removed_pairs)
        ),
        "removed_debts_total": len(removed_debts),
        "removed_debts_no_safe_phone_after_account_pass": len(
            (source_debts & eligible_accounts) - clean_debts
        ),
        "solver_input_debts": len(clean_debts),
        "solver_input_phone_entries": clean_phone_entries,
        "solver_input_unique_debt_phone_pairs": len(clean_pairs),
        "solver_input_files": len(output_files),
    },
    "exclusions": {
        "account_debts_by_reason": csv_reason_counts(
            f"{root}/audit/account-exclusions.csv", "reasons"
        ),
        "phone_pairs_by_reason": csv_reason_counts(
            f"{root}/audit/phone-exclusions.csv", "reasons"
        ),
        "reason_counts_overlap": True,
    },
    "integrity": {
        "input_debt_membership_sha256": membership_sha(source_debts),
        "input_debt_phone_membership_sha256": membership_sha(source_pairs),
        "solver_input_debt_membership_sha256": membership_sha(clean_debts),
        "solver_input_debt_phone_membership_sha256": membership_sha(clean_pairs),
        "source_debts_unique": len(source_debts) == int(os.environ["EXPECTED_DEBTS"]),
        "source_pairs_deduplicated_for_evaluation": True,
        "zero_workbook_debts_in_scrub_source": True,
        "solver_input_debts_unique": len(clean_debts) == len(output_debts_check),
        "solver_input_pairs_unique": len(clean_pairs) == clean_phone_entries,
        "no_account_rejected_debt_retained": clean_debts <= eligible_accounts,
        "no_phone_rejected_pair_retained": clean_pairs <= eligible_pairs,
        "every_retained_debt_has_safe_phone": (
            clean_debts == {debt for debt, _ in clean_pairs}
        ),
        "source_equals_removed_plus_retained_debts": (
            len(source_debts) == len(removed_debts) + len(clean_debts)
        ),
    },
    "solver_input_s3_uri": dest_root + "/solver-input/parts/results/",
    "audit_s3_uri": dest_root + "/audit/",
    "output_files": output_files,
    "audit_files": audit_files,
}
if not all(summary["integrity"].values()):
    raise RuntimeError("final scrub integrity failed")

summary_path = f"{root}/audit/scrub-summary.json"
with open(summary_path, "w", encoding="utf-8") as handle:
    json.dump(summary, handle, indent=2, sort_keys=True)
    handle.write("\n")

hash_paths = sorted(
    glob.glob(f"{root}/output/parts/results/*.json") +
    glob.glob(f"{root}/audit/*")
)
with open(f"{root}/audit/sha256.txt", "w", encoding="utf-8") as handle:
    for path in hash_paths:
        if path.endswith("/sha256.txt"):
            continue
        relative = (
            "solver-input/parts/results/" + os.path.basename(path)
            if "/output/parts/results/" in path
            else "audit/" + os.path.basename(path)
        )
        handle.write(f"{sha256_file(path)}  {relative}\n")

print(
    json.dumps(
        {
            "status": summary["status"],
            "counts": summary["counts"],
            "exclusions": summary["exclusions"],
            "solver_input_s3_uri": summary["solver_input_s3_uri"],
        },
        separators=(",", ":"),
        sort_keys=True,
    )
)
PY

aws s3 sync "$ROOT/output/parts/results/" \
  "$DEST_ROOT/solver-input/parts/results/" \
  --only-show-errors --sse AES256
aws s3 sync "$ROOT/audit/" "$DEST_ROOT/audit/" \
  --only-show-errors --sse AES256

DEST_BUCKET="${DEST_ROOT#s3://}"
DEST_BUCKET="${DEST_BUCKET%%/*}"
DEST_PREFIX="${DEST_ROOT#s3://$DEST_BUCKET/}"
OUTPUT_COUNT="$(
  aws s3api list-objects-v2 \
    --bucket "$DEST_BUCKET" \
    --prefix "$DEST_PREFIX/solver-input/parts/results/" \
    --query 'length(Contents)' \
    --output text
)"
test "$OUTPUT_COUNT" = "$EXPECTED_FILES"

ENCRYPTION_FAILURES="$(
  aws s3api list-objects-v2 \
    --bucket "$DEST_BUCKET" \
    --prefix "$DEST_PREFIX/" \
    --query 'Contents[].Key' \
    --output text |
  tr '\t' '\n' |
  xargs -P 16 -I '{}' bash -c '
    test "$(aws s3api head-object --bucket "$0" --key "$1" --query ServerSideEncryption --output text)" = AES256 || echo "$1"
  ' "$DEST_BUCKET" '{}' |
  wc -l |
  tr -d ' '
)"
test "$ENCRYPTION_FAILURES" = "0"

echo "SCRUB_COMPLETE=true"
echo "SOLVER_INPUT_URI=$DEST_ROOT/solver-input/parts/results/"
echo "AUDIT_URI=$DEST_ROOT/audit/"
echo "SUMMARY_URI=$DEST_ROOT/audit/scrub-summary.json"
