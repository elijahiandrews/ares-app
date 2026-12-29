#!/usr/bin/env bash
# Tests migrations 0074 (the prediction ledger) and 0076 (grading) on a throwaway Postgres 15+; never point it at Supabase.
#   PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/predictions/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
case "${PGHOST:-}" in *supabase*) echo "This is for a throwaway local database only." >&2; exit 1;; esac
db="predictions_test_$$"
psql -q -d postgres -c "create database $db"
trap 'psql -q -d postgres -c "drop database $db"' EXIT
run() { PGOPTIONS='--client-min-messages=notice' psql -q -t -v ON_ERROR_STOP=1 -d "$db" -f "$1"; }
psql -q -d "$db" -c "do \$x\$ declare r text; begin foreach r in array array['anon','authenticated','service_role'] loop if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I', r); end if; if r = 'service_role' then alter role service_role bypassrls; end if; end loop; end \$x\$"
psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/stub.sql" >/dev/null
# twice: running it again must change nothing
for _ in 1 2; do for m in 0074_predictions 0076_grade_predictions 0077_fulton_market 0078_city_markets; do psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/../../migrations/$m.sql" >/dev/null 2>"/tmp/$db.err" || { cat "/tmp/$db.err" >&2; exit 1; }; done; done
run "$here/test.sql" 2>&1 | grep -E 'ok |FAIL|ERROR' | sed 's/.*NOTICE:  //'
run "$here/grade.sql" 2>&1 | grep -E 'ok |FAIL|ERROR' | sed 's/.*NOTICE:  //'
