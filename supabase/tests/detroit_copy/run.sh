#!/usr/bin/env bash
# Tests migration 0080 (Detroit copy) on a throwaway Postgres 15+; never point it at Supabase.
#   PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/detroit_copy/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
case "${PGHOST:-}" in *supabase*) echo "This is for a throwaway local database only." >&2; exit 1;; esac
db="detroit_copy_test_$$"
psql -q -d postgres -c "create database $db"
trap 'psql -q -d postgres -c "drop database $db"' EXIT
sql() { PGOPTIONS='--client-min-messages=notice' psql -q -t -v ON_ERROR_STOP=1 -d "$db" "$@"; }
sql -f "$here/stub.sql"
# twice: running it again must change nothing
for _ in 1 2; do sql -f "$here/../../migrations/0080_detroit_copy.sql" 2>/dev/null; done
sql -f "$here/test.sql" 2>&1 | grep -E 'ok |FAIL|ERROR' | sed 's/.*NOTICE:  //'
