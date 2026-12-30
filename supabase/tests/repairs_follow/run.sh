#!/usr/bin/env bash
# Tests migration 0082 on a throwaway Postgres 15+; never point it at Supabase.
#   PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/repairs_follow/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
case "${PGHOST:-}" in *supabase*) echo "This is for a throwaway local database only." >&2; exit 1;; esac
db="repairs_test_$$"
psql -q -d postgres -c "create database $db"
trap 'psql -q -d postgres -c "drop database $db"' EXIT
sed -E 's/create role ([a-z_]+);/do $x$ begin create role \1; exception when duplicate_object then null; end $x$;/g' "$here/../agent_job_queue/stub.sql" | psql -q -v ON_ERROR_STOP=1 -d "$db" >/dev/null
psql -q -v ON_ERROR_STOP=1 -d "$db" -c "alter table leads add rehab int; alter table deals add rehab int, add max_offer int, add buyer_price int" >/dev/null
for m in 0073_agent_job_queue 0079_leads_into_deals 0082_repairs_follow_the_house 0082_repairs_follow_the_house; do psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/../../migrations/$m.sql" >/dev/null 2>"/tmp/$db.err" || { cat "/tmp/$db.err" >&2; exit 1; }; done
psql -q -t -v ON_ERROR_STOP=1 -d "$db" -f "$here/test.sql" 2>&1 | grep -E 'ok |FAIL|ERROR' | sed 's/.*NOTICE:  //'
