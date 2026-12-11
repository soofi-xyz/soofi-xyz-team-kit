#!/bin/bash
# direct-rules.sh <sel.tsv> <out-dir> <YYYY-MM-DD>: fast hand-written versions of rules whose lexicon SQL times out.
#  06 not_out_of_statute_restricted_states: fail when the primary residential state (demographic PRIMARY>ORIGINAL,
#     primary account in a bundle, address/city/state present) is WI/NC/MS and sol_date is not after the business date.
#     Same logic as the lexicon rule; matched it exactly on a 73k-row sample.
#  31 no_open_formal_complaint_on_phone_number: fail when the debt has a BBB/CFPB/AG/LAWSUIT/WRITTEN DEMAND/COUNTERCLAIM
#     complaint whose status is open / pending feedback / existing matter new info / fails complaint definition.
#  32 no_business_phone_number: REDUCED to demographic_phone location_type WORK for the same debt+phone
#     (the lexicon rule's debt_phone_log part timed out). Say so when reporting.
# Each rule runs in its own read-only REPEATABLE READ transaction (12-min timeout) so one timeout does not lose the others.
set -uo pipefail
SEL=$1; OUT=$(mkdir -p "$2" && cd "$2" && pwd); DATE=$3; T=$(mktemp -d)
cut -f1 "$SEL" | sort -u > "$T/debts.txt"; cut -f1,2 "$SEL" > "$T/pairs.tsv"
. "$(dirname "$0")/pg-env.sh"
txn(){ echo "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='12min';"; }
psql -X -v ON_ERROR_STOP=0 -At -q <<SQL
CREATE TEMP TABLE sd(debt_id bigint PRIMARY KEY);
\copy sd FROM '$T/debts.txt'
CREATE TEMP TABLE sp(debt_id bigint, phone text);
\copy sp FROM '$T/pairs.tsv' WITH (FORMAT csv, DELIMITER E'\t')
ANALYZE sd; ANALYZE sp;
CREATE TEMP TABLE r06(debt text, phone text, pass boolean); CREATE TEMP TABLE r31(debt text, phone text, pass boolean); CREATE TEMP TABLE r32(debt text, phone text, pass boolean);
$(txn)
INSERT INTO r06
WITH rd AS (SELECT d.debt_id, UPPER(TRIM(d.state)) st, TRIM(d.address1) a1, TRIM(d.city) city,
    ROW_NUMBER() OVER (PARTITION BY d.debt_id ORDER BY CASE UPPER(TRIM(COALESCE(d.demographic_type,''))) WHEN 'PRIMARY' THEN 0 WHEN 'ORIGINAL' THEN 1 ELSE 2 END, d.demographic_id) rk
  FROM spring.demographic d JOIN sd USING (debt_id) WHERE d.demographic_id IS NOT NULL),
prs AS (SELECT rd.debt_id, rd.st FROM rd JOIN spring.account a ON a.debt_id=rd.debt_id WHERE rd.rk=1 AND a.debt_id=a.primary_debt_id AND a.bundle_id IS NOT NULL
    AND NULLIF(rd.a1,'') IS NOT NULL AND NULLIF(rd.city,'') IS NOT NULL AND NULLIF(rd.st,'') IS NOT NULL),
ls AS (SELECT DISTINCT ON (d.debt_id) d.debt_id, d.sol_date FROM spring.debt d JOIN sd USING (debt_id) WHERE d.sol_date IS NOT NULL ORDER BY d.debt_id, d.last_update DESC NULLS LAST, d.sol_date DESC)
SELECT sd.debt_id::text, NULL, (prs.st IS NULL OR prs.st NOT IN ('WI','NC','MS') OR (ls.sol_date IS NOT NULL AND ls.sol_date > DATE '$DATE'))
FROM sd LEFT JOIN prs USING (debt_id) LEFT JOIN ls USING (debt_id);
COMMIT;
$(txn)
INSERT INTO r31
SELECT sp.debt_id::text, sp.phone, ofc.debt_id IS NULL FROM sp LEFT JOIN (SELECT DISTINCT ct.debt_id FROM spring.complaint_tracking ct JOIN sd USING (debt_id)
  WHERE UPPER(TRIM(COALESCE(ct.complaint_type, ct.category, ''))) IN ('BBB','CFPB','AG','LAWSUIT','WRITTEN DEMAND','COUNTERCLAIM')
    AND LOWER(TRIM(COALESCE(ct.status_of_complaint, ''))) IN ('existing matter new info','fails complaint definition','pending feedback','open')) ofc USING (debt_id);
COMMIT;
$(txn)
INSERT INTO r32
SELECT sp.debt_id::text, sp.phone, w.debt_id IS NULL FROM sp LEFT JOIN (SELECT DISTINCT dp.debt_id, regexp_replace(dp.phone_number,'\D','','g') phone
  FROM spring.demographic_phone dp JOIN sd USING (debt_id) WHERE UPPER(TRIM(COALESCE(dp.location_type,'')))='WORK') w ON w.debt_id=sp.debt_id AND w.phone=sp.phone;
COMMIT;
\copy (SELECT debt, phone, CASE WHEN pass THEN 't' ELSE 'f' END FROM r06) TO '$OUT/06_not_out_of_statute_restricted_states.csv' WITH (FORMAT csv)
\copy (SELECT debt, phone, CASE WHEN pass THEN 't' ELSE 'f' END FROM r31) TO '$OUT/31_no_open_formal_complaint_on_phone_number.csv' WITH (FORMAT csv)
\copy (SELECT debt, phone, CASE WHEN pass THEN 't' ELSE 'f' END FROM r32) TO '$OUT/32_no_business_phone_number.csv' WITH (FORMAT csv)
SELECT 'R06 rows', count(*), 'fails', count(*) FILTER (WHERE NOT pass) FROM r06;
SELECT 'R31 rows', count(*), 'fails', count(*) FILTER (WHERE NOT pass) FROM r31;
SELECT 'R32 rows', count(*), 'fails', count(*) FILTER (WHERE NOT pass) FROM r32;
SQL
rm -rf "$T"
