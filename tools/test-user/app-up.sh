#!/usr/bin/env bash
# A fresh private copy of AcqDesk at 7:30 AM on day 1, for the AI test user (README, "Through the real app"). Everything is
# on 127.0.0.1. Needs Postgres 16, Google Chrome, python playwright, `npm i pg` in $TEST_USER_DIR and libfaketime.so.1 beside
# the clock file. Build the site first: npx expo export --platform web --output-dir /tmp/dist, then apps/site/build.sh /tmp/dist.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; export TEST_USER_DIR="${TEST_USER_DIR:-/tmp/sim}"; PGROOT="${PGROOT:-/tmp/simpg}"; export CLOCK_FILE="$PGROOT/clock"
for f in server browser; do [ -f "$TEST_USER_DIR/$f.pid" ] && kill "$(cat "$TEST_USER_DIR/$f.pid")" 2>/dev/null; done; sleep 1
echo "+0" > "$CLOCK_FILE"
if ! pg_isready -q -h /tmp -p 5499; then
  su postgres -c "LD_PRELOAD=$PGROOT/libfaketime.so.1 FAKETIME_TIMESTAMP_FILE=$CLOCK_FILE FAKETIME_NO_CACHE=1 FAKETIME_DONT_FAKE_MONOTONIC=1 /usr/lib/postgresql/16/bin/pg_ctl -D $PGROOT/d -l $PGROOT/log -w -o '-p 5499 -k /tmp -c listen_addresses=127.0.0.1 -c autovacuum=off -c fsync=off' start" >/dev/null
fi
P="psql -h /tmp -p 5499 -U postgres -v ON_ERROR_STOP=1 -q"
$P -f "$HERE/app-db.sql" >/dev/null 2>&1 || { echo "the database didn't start"; exit 1; }
for f in "$HERE"/../../supabase/migrations/0*.sql; do
  case "$f" in */0028_*|*/0056_*) continue ;; esac # never applied to the live database
  $P -d app -c "set search_path=public,extensions" -f <(grep -viE "create extension" "$f") >"$TEST_USER_DIR/migrate.log" 2>&1 || { echo "failed: $f"; grep -m3 ERROR "$TEST_USER_DIR/migrate.log"; exit 1; }
done
echo "+$(( $(date -ud '2027-01-04 12:30:00' +%s) - $(date +%s) ))" > "$CLOCK_FILE"
cd "$HERE/../.." && TSX=node_modules/.bin/tsx
$TSX tools/test-user/app-seed.mts || exit 1
rm -rf "$TEST_USER_DIR"/{server.log,chrome,shots,downloads,app.log,life.log}
nohup setsid $TSX tools/test-user/app-server.mts > "$TEST_USER_DIR/server.out" 2>&1 & echo $! > "$TEST_USER_DIR/server.pid"; sleep 7
nohup setsid env -u HTTPS_PROXY -u HTTP_PROXY python3 tools/test-user/browser.py > "$TEST_USER_DIR/browser.out" 2>&1 & echo $! > "$TEST_USER_DIR/browser.pid"; sleep 5
$TSX tools/test-user/outside.mts new "${SEED:-7}"; cat "$TEST_USER_DIR/server.out"
