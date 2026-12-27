#!/usr/bin/env bash
# Tests migration 0075 (deal closeouts) on a throwaway Postgres 15+; never point it at Supabase.
#   PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/deal_closeouts/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
case "${PGHOST:-}" in *supabase*) echo "This is for a throwaway local database only." >&2; exit 1;; esac
db="closeout_test_$$"
psql -q -d postgres -c "create database $db"
trap 'psql -q -d postgres -c "drop database $db"' EXIT
sql() { PGOPTIONS='--client-min-messages=notice' psql -q -t -v ON_ERROR_STOP=1 -d "$db" "$@"; }
sql -f "$here/stub.sql"
sed -n '/^create or replace function public.record_outcome/,/^end \$\$;/p' "$here/../../migrations/0046_team_roles.sql" | sql -f -
# twice: running it again must change nothing
for _ in 1 2; do sql -f "$here/../../migrations/0075_deal_closeouts.sql" 2>/dev/null; done
sql -f "$here/test.sql" 2>&1 | grep -E 'ok |FAIL|ERROR' | sed 's/.*NOTICE:  //'
