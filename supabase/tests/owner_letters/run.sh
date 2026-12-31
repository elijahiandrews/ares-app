#!/usr/bin/env bash
# Tests migration 0084 on a throwaway Postgres 15+; never point it at Supabase.
#   PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/owner_letters/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
case "${PGHOST:-}" in *supabase*) echo "This is for a throwaway local database only." >&2; exit 1;; esac
db="letters_test_$$"
psql -q -d postgres -c "create database $db"
trap 'psql -q -d postgres -c "drop database $db"' EXIT
psql -q -v ON_ERROR_STOP=1 -d "$db" >/dev/null <<'SQL'
do $x$ begin create role anon; exception when duplicate_object then null; end $x$;
do $x$ begin create role authenticated; exception when duplicate_object then null; end $x$;
do $x$ begin create role service_role bypassrls; exception when duplicate_object then null; end $x$;
create function my_desk() returns uuid language sql stable as $$select nullif(current_setting('test.desk', true), '')::uuid$$;
create table leads(id uuid primary key default gen_random_uuid(), user_id uuid, parcel_id text, address text, zip text, owner text, owner_mailing text, signals text[], max_offer int, fits_box boolean, market text default 'off', status text default 'new');
create table deals(id uuid primary key default gen_random_uuid(), user_id uuid, address text, zip text, stage text default 'lead');
create table deal_events(id uuid primary key default gen_random_uuid(), user_id uuid, deal_id uuid, agent text, kind text, body text);
alter table leads enable row level security; alter table deals enable row level security; alter table deal_events enable row level security;
create policy a on leads using (user_id = my_desk()) with check (user_id = my_desk());
create policy a on deals using (user_id = my_desk()) with check (user_id = my_desk());
create policy a on deal_events using (user_id = my_desk()) with check (user_id = my_desk());
grant usage on schema public to anon, authenticated, service_role; grant all on all tables in schema public to authenticated, service_role;
SQL
for i in 1 2; do psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/../../migrations/0084_owner_letters.sql" >/dev/null 2>&1; done
psql -q -t -v ON_ERROR_STOP=1 -d "$db" -f "$here/test.sql" 2>&1 | grep -E 'ok |FAIL|ERROR' | sed 's/.*NOTICE:  //'
