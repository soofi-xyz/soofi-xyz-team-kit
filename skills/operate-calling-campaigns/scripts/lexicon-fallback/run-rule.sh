#!/bin/bash
# run-rule.sh <rule> <sel.tsv> <sql-dir> <out-dir>: run one converted lexicon rule for the selected rows only.
# sel.tsv: debt, phone10, hour, lane (tab-separated). Each spring table the rules read is shadowed by a temp view
# filtered to the selected debts, so the rule touches only those rows. Read-only REPEATABLE READ, 20-min timeout.
# Writes <out-dir>/<rule>.csv (debt, phone or empty, pass) and prints RESULT|rule|rows|fails.
# PHONE_SCOPE=1 also pulls phone-table rows of other debts sharing a selected phone (exact, much slower).
set -uo pipefail
R=$1; SEL=$(cd "$(dirname "$2")" && pwd)/$(basename "$2"); SQL=$3; OUT=$(mkdir -p "$4" && cd "$4" && pwd)
. "$(dirname "$0")/pg-env.sh"
pv(){ if [ "${PHONE_SCOPE:-0}" = 1 ]; then echo "CREATE TEMP VIEW $1 AS SELECT * FROM spring.$1 WHERE debt_id IN (SELECT debt_id FROM seld) UNION ALL SELECT * FROM spring.$1 WHERE phone_number IN (SELECT phone FROM selp) AND debt_id NOT IN (SELECT debt_id FROM seld);"
  else echo "CREATE TEMP VIEW $1 AS SELECT * FROM spring.$1 WHERE debt_id IN (SELECT debt_id FROM seld);"; fi; }
# Phone-level rules return normalized_phone; the rest are debt-level.
PHONE_RULES=" 00 08 23 31 32 33 34 37 "
{ cat <<SQL
SET search_path = spring, public;
CREATE FUNCTION pg_temp.rr(text,text,text) RETURNS text LANGUAGE sql IMMUTABLE AS \$\$ SELECT regexp_replace(\$1,\$2,\$3,'g') \$\$;
CREATE TEMP TABLE sel(debt text, phone text, hr int, lane text);
\copy sel FROM '$SEL' WITH (FORMAT csv, DELIMITER E'\t')
CREATE TEMP TABLE seld AS SELECT DISTINCT debt::bigint AS debt_id FROM sel; ANALYZE seld;
CREATE TEMP TABLE selp AS SELECT DISTINCT phone FROM sel UNION SELECT DISTINCT '1'||phone FROM sel; ANALYZE selp;
SQL
for t in account attorney_representation complaint_tracking consumer_contact debt debt_dispute debt_settlement_agency deceased demographic payment_plan tlo_enrichment_info; do
  echo "CREATE TEMP VIEW $t AS SELECT * FROM spring.$t WHERE debt_id IN (SELECT debt_id FROM seld);"; done
for t in debt_phone_log demographic_phone txt_msg_log; do pv $t; done
cat <<SQL
CREATE TEMP VIEW forward AS SELECT * FROM spring.forward WHERE source_debt_id IN (SELECT debt_id FROM seld) OR target_debt_id IN (SELECT debt_id FROM seld);
CREATE TEMP VIEW letters AS SELECT * FROM spring.letter WHERE debt_id IN (SELECT debt_id FROM seld);
CREATE TEMP TABLE res AS SELECT NULL::text debt, NULL::text phone, NULL::boolean pass WHERE false;
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='20min';
INSERT INTO res SELECT q.debt_identifier::text, $(echo "$PHONE_RULES" | grep -q " ${R%%_*} " && echo "right(q.normalized_phone::text,10)" || echo "NULL"), q.passes_rule FROM (
$(cat "$SQL/$R.sql")
) q WHERE q.debt_identifier::text IN (SELECT debt_id::text FROM seld);
COMMIT;
\copy res TO '$OUT/$R.csv' WITH (FORMAT csv)
SELECT 'RESULT', '$R', count(*), count(*) FILTER (WHERE pass IS NOT TRUE) FROM res;
SQL
} | psql -X -v ON_ERROR_STOP=1 -At -F '|' -q 2>&1 | grep -v '^$' | tail -3
