#!/usr/bin/env bash
# M2: the same read-only queries after every phase, so the numbers can be compared. Read-only: the database is opened
# immutable, so nothing is written and a running service is not disturbed (rows written in the last moments may be missing).
# Usage: scripts/ten-day-numbers.sh [days]   (default 10)
set -eu
DAYS="${1:-10}"
DB="file:${OPENCODE_DB:-$HOME/.local/share/opencode/opencode-local.db}?immutable=1"
SINCE="(strftime('%s','now')-${DAYS}*86400)*1000"
echo "last ${DAYS} days, $(date -u +%Y-%m-%dT%H:%MZ)"
sqlite3 "$DB" "
select 'sessions', count(*) from session_v2 where time_created > $SINCE;
select 'orchestration runs', count(*) from orchestration_run where time_created > $SINCE;
select 'run outcome ' || coalesce(outcome,'(none)'), count(*) from orchestration_run where time_created > $SINCE group by outcome;
select 'sessions that ran keel check', count(distinct session_id) from session_part where type='tool' and time_created > $SINCE and data like '%keel check%';
select 'sessions that ran keel use', count(distinct session_id) from session_part where type='tool' and time_created > $SINCE and data like '%keel use%';
select 'sessions compacted (' || ${DAYS} || ' days)', count(distinct session_id) from session_message where type='compaction' and time_created > $SINCE;
select 'open capability blocks', count(*) from session_block where time_resolved is null;
"
