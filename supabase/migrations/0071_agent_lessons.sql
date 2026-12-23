-- The agents' lesson file, one per account (Elijah, 2026-12-23: "Update every agent run so they keep a lesson file …
-- enforce this in the engine code as well so its in the app code"). Engine `lessons.ts`; the `agents` function reads
-- it before a run's first step and writes it back at the end.
--
-- One row per account, step and kind of failure: how many runs hit it, and how many in a row. It holds kinds and
-- counts only: never an error message, an address, a name or an id. A clean run of a step sets its streaks to 0;
-- the function deletes a row nobody has hit for 30 days. Service role only (row-level security on, no policies).
-- Additive: nothing else reads it, and the function treats a missing table as an empty file.
create table if not exists public.agent_lessons (
  user_id uuid not null references auth.users on delete cascade,
  step text not null check (step in ('scout', 'analyst', 'deals', 'envoy', 'logger')),
  kind text not null check (kind in ('timeout', 'county_error', 'database', 'out_of_time', 'other')),
  seen integer not null default 1 check (seen >= 1),
  streak integer not null default 1 check (streak >= 0),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (user_id, step, kind)
);
alter table public.agent_lessons enable row level security;
revoke all on public.agent_lessons from anon, authenticated;

comment on table public.agent_lessons is 'Per-account lesson file for the agent runtime: kinds and counts of step failures (engine lessons.ts). No messages, addresses or names.';
