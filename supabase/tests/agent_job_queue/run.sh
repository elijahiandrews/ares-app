#!/usr/bin/env bash
# Tests migration 0073 (the agents' job queue, with 0079's and 0082's changes) on a throwaway Postgres 15+; never point it at Supabase.
#   PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/agent_job_queue/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
case "${PGHOST:-}" in *supabase*) echo "This is for a throwaway local database only." >&2; exit 1;; esac
db="queue_test_$$"
psql -q -d postgres -c "create database $db"
trap 'psql -q -d postgres -c "drop database $db"' EXIT
run() { PGOPTIONS='--client-min-messages=notice' psql -q -t -v ON_ERROR_STOP=1 -d "$db" -f "$1"; }
sed -E 's/^create role ([a-z_]+);/do $x$ begin create role \1; exception when duplicate_object then null; end $x$;/; s/create role (authenticated|service_role);/do $x$ begin create role \1; exception when duplicate_object then null; end $x$;/g' "$here/stub.sql" | psql -q -v ON_ERROR_STOP=1 -d "$db" >/dev/null
# twice: running it again must change nothing
for _ in 1 2; do psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/../../migrations/0073_agent_job_queue.sql" >/dev/null 2>"/tmp/$db.err" || { cat "/tmp/$db.err" >&2; exit 1; }; done
psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/../../migrations/0079_leads_into_deals.sql" >/dev/null 2>&1
psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/../../migrations/0082_repairs_follow_the_house.sql" >/dev/null 2>&1
run "$here/test.sql" 2>&1 | grep -E 'ok |FAIL|ERROR' | sed 's/.*NOTICE:  //'
