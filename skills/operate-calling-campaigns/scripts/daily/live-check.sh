#!/bin/bash
# live-check.sh <dir> <lookback YYYY-MM-DD>: live Interprose check of the scheduled rows in <dir>/today.tsv
# (debt, phone10, hour, lane; tab-separated). Writes <dir>/fast-remove.csv (debt, phone, reasons).
# Removes a debt for: account not single/active/ACT/positive balance, account DNC, worklist 1151, phone neither on
# the debt nor on another debt in its account bundle, or unsafe anywhere in SPRING, 7+ outbound calls since lookback, DC/MA >=2, WA >=3, and for the
# india (offshore) lane a PRIMARY state in NV/CT/NC/MN/MD/IL. Lookback = business date minus 6 days.
set -euo pipefail
export AWS_PROFILE="${AWS_PROFILE:?set AWS_PROFILE to the verified prod profile}" AWS_REGION=us-east-2 PATH=$HOME/.local/bin:/opt/homebrew/opt/libpq/bin:$PATH
W=$(cd "${1:?dir with today.tsv}" && pwd); LOOKBACK=${2:?lookback date YYYY-MM-DD}
S=$(aws secretsmanager get-secret-value --secret-id prod/interprose/endpoint/privatelink --query SecretString --output text)
eval "$(python3 -c 'import json,sys,shlex; d=json.loads(sys.argv[1]); print("export PGHOST=%s PGPORT=%s PGDATABASE=%s PGUSER=%s PGPASSWORD=%s" % tuple(shlex.quote(str(x)) for x in (d["host"], d.get("port",5432), d.get("database",d.get("dbname")), d.get("username",d.get("user")), d["password"])))' "$S")"; unset S
export PGSSLMODE=require
psql -X -v ON_ERROR_STOP=1 -At -F '|' <<SQL
CREATE TEMP TABLE t(debt text, phone text, hr int, lane text);
\copy t FROM '$W/today.tsv' WITH (FORMAT csv, DELIMITER E'\t')
CREATE TEMP TABLE d AS SELECT DISTINCT debt::bigint AS debt_id FROM t; ANALYZE d; ANALYZE t;
CREATE TEMP TABLE p AS SELECT DISTINCT phone FROM t; ANALYZE p;
CREATE TEMP TABLE out(debt text, phone text, reasons text);
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='15min';
SELECT 'TXN', transaction_timestamp() AT TIME ZONE 'UTC', txid_current_snapshot();
INSERT INTO out
WITH acct AS (
  SELECT a.debt_id, count(*) n, min(a.currentbal) minbal, bool_and(a.active IS TRUE) act, bool_and(upper(btrim(coalesce(a.debt_status_code,'')))='ACT') isact,
         string_agg(DISTINCT a.debt_status_code, ',') st, bool_or(coalesce(a.do_not_call,false)) dnc, bool_or(a.worklist_id=1151) wl
  FROM spring.account a JOIN d USING (debt_id) WHERE a.customer_id='SPRING' GROUP BY 1),
calls AS (
  SELECT l.debt_id, count(*) c FROM spring.debt_phone_log l JOIN d USING (debt_id)
  WHERE l.customer_id='SPRING' AND l.source_type='OUTBOUND' AND l.call_date >= TIMESTAMPTZ '$LOOKBACK 00:00 America/New_York' GROUP BY 1),
state AS (
  SELECT DISTINCT ON (dm.debt_id) dm.debt_id, upper(btrim(dm.state)) s FROM spring.demographic dm JOIN d USING (debt_id)
  WHERE dm.customer_id='SPRING' AND dm.demographic_type='PRIMARY' ORDER BY dm.debt_id, dm.last_update DESC NULLS LAST),
unsafe AS (
  SELECT dp.debt_id, right(dp.phone_number,10) phone,
    (regexp_replace(upper(btrim(coalesce(dp.status,''))),'[^A-Z0-9]+','_','g') IN ('BAD','BAD_NUMBER','INVALID','INVALID_NUMBER','WRONG','WRONG_NUMBER','REASSIGNED','CONSUMER_BLOCKED','DNC','DO_NOT_CALL','DO_NOT_CONTACT','NO_CONTACT','INACTIVE','NOT_ACTIVE','DISCONNECTED','DISCONNECTED_NUMBER') OR dp.no_contact IS DISTINCT FROM FALSE OR dp.active IS NOT TRUE) bad
  FROM public.demographic_phone dp
  WHERE dp.customer_id='SPRING' AND (dp.phone_number IN (SELECT phone FROM p) OR dp.phone_number IN (SELECT '1'||phone FROM p))),
same AS (SELECT t.debt, t.phone, count(u.*) m, count(u.*) FILTER (WHERE u.bad) b FROM t LEFT JOIN unsafe u ON u.debt_id=t.debt::bigint AND u.phone=t.phone GROUP BY 1,2),
bundle AS (
  SELECT t.debt, t.phone, count(u.*) m, count(u.*) FILTER (WHERE u.bad) b FROM t
  JOIN spring.account own ON own.debt_id=t.debt::bigint AND own.customer_id='SPRING' AND own.bundle_id IS NOT NULL
  JOIN spring.account mate ON mate.bundle_id=own.bundle_id AND mate.customer_id='SPRING' AND mate.debt_id<>own.debt_id
  JOIN unsafe u ON u.debt_id=mate.debt_id AND u.phone=t.phone GROUP BY 1,2),
glob AS (SELECT phone, count(*) b FROM unsafe WHERE bad GROUP BY 1)
SELECT t.debt, t.phone, concat_ws(',',
  CASE WHEN coalesce(acct.n,0)<>1 THEN 'account_rows_'||coalesce(acct.n,0) END,
  CASE WHEN acct.minbal IS NULL OR acct.minbal<=0 THEN 'nonpositive_balance' END,
  CASE WHEN acct.act IS NOT TRUE THEN 'inactive_account' END,
  CASE WHEN acct.isact IS NOT TRUE THEN 'non_ACT:'||coalesce(acct.st,'NULL') END,
  CASE WHEN acct.dnc THEN 'account_dnc' END,
  CASE WHEN acct.wl THEN 'worklist_1151' END,
  CASE WHEN same.m=0 AND coalesce(bundle.m,0)=0 THEN 'phone_not_on_debt_or_bundle' END,
  CASE WHEN same.b>0 THEN 'phone_unsafe_same_debt' END,
  CASE WHEN bundle.b>0 THEN 'phone_unsafe_bundle' END,
  CASE WHEN glob.b>0 THEN 'phone_unsafe_any_spring_debt' END,
  CASE WHEN state.s IN ('DC','MA') AND coalesce(calls.c,0)>=2 THEN 'state_weekly_cap_'||state.s END,
  CASE WHEN state.s='WA' AND coalesce(calls.c,0)>=3 THEN 'state_weekly_cap_WA' END,
  CASE WHEN coalesce(calls.c,0)>=7 THEN 'seven_in_seven' END,
  CASE WHEN t.lane='india' AND state.s IN ('NV','CT','NC','MN','MD','IL') THEN 'offshore_excluded_state_'||state.s END)
FROM t LEFT JOIN acct ON acct.debt_id=t.debt::bigint LEFT JOIN calls ON calls.debt_id=t.debt::bigint LEFT JOIN state ON state.debt_id=t.debt::bigint
 LEFT JOIN same ON same.debt=t.debt AND same.phone=t.phone LEFT JOIN bundle ON bundle.debt=t.debt AND bundle.phone=t.phone
 LEFT JOIN glob ON glob.phone=t.phone;
COMMIT;
SELECT 'REMOVE', reasons, count(*) FROM out WHERE reasons<>'' GROUP BY 2 ORDER BY 3 DESC;
SELECT 'KEEP', count(*) FROM out WHERE reasons='';
\copy (SELECT debt, phone, reasons FROM out WHERE reasons<>'') TO '$W/fast-remove.csv' WITH (FORMAT csv, HEADER true)
SQL
echo FAST_DONE
