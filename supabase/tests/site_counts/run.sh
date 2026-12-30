#!/usr/bin/env bash
# Tests migration 0081 (the homepage counts) on a throwaway Postgres 15+; never point it at Supabase.
#   PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/site_counts/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
case "${PGHOST:-}" in *supabase*) echo "This is for a throwaway local database only." >&2; exit 1;; esac
db="site_counts_test_$$"
psql -q -d postgres -c "create database $db"
trap 'psql -q -d postgres -c "drop database $db"' EXIT
run() { PGOPTIONS='--client-min-messages=notice' psql -q -t -v ON_ERROR_STOP=1 -d "$db" -f "$1"; }
psql -q -d "$db" -c "do \$x\$ declare r text; begin foreach r in array array['anon','authenticated','service_role'] loop if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I', r); end if; if r = 'service_role' then alter role service_role bypassrls; end if; end loop; end \$x\$"
psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/stub.sql" >/dev/null
# twice: running it again must change nothing
for _ in 1 2; do for m in 0067_sales_analysis 0081_site_counts; do psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/../../migrations/$m.sql" >/dev/null 2>"/tmp/$db.err" || { cat "/tmp/$db.err" >&2; exit 1; }; done; done
run "$here/test.sql" 2>&1 | grep -E 'ok |FAIL|ERROR' | sed 's/.*NOTICE:  //'
