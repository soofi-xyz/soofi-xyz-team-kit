# Source me. Exports PG* for Interprose from Secrets Manager without printing anything.
: "${AWS_PROFILE:?set AWS_PROFILE to the verified prod profile}"; export AWS_REGION=us-east-2 PATH=/opt/homebrew/opt/libpq/bin:$PATH
S=$(aws secretsmanager get-secret-value --secret-id prod/interprose/endpoint/privatelink --query SecretString --output text)
eval "$(python3 -c 'import json,sys,shlex; d=json.loads(sys.argv[1]); print("export PGHOST=%s PGPORT=%s PGDATABASE=%s PGUSER=%s PGPASSWORD=%s" % tuple(shlex.quote(str(x)) for x in (d["host"], d.get("port",5432), d.get("database",d.get("dbname")), d.get("username",d.get("user")), d["password"])))' "$S")"; unset S
export PGSSLMODE=require
