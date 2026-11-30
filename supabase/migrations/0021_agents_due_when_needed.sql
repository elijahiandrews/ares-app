-- Scale Plan fix A, step 3 (2026-11-29): run an account only when it has something to do.
-- An account is due every 15 minutes while it has work waiting; otherwise it gets a check-in every 3 hours,
-- so tasks that come from time passing (an offer with no answer for 3 days, a deal at title for 3 weeks) still appear.
-- Work waiting means any of:
--   leads to value; leads that fit the buy box but aren't in the pipeline yet; an unread text;
--   Scout due (daily); the morning brief due (6 am to noon Detroit, not written today);
--   an active deal due a re-check (no saved county sales, or over a week old).
-- With thousands of accounts most are idle at any moment, so this cuts function calls by about 10x.

create index if not exists leads_fit_waiting on public.leads (user_id)
  where fits_box is true and status in ('new','saved') and priced_at is not null;

create or replace function public.agents_due(n integer)
returns table (id uuid)
language sql stable security definer set search_path = public as $$
  with detroit as (select (now() at time zone 'America/Detroit') as t)
  select p.id
  from public.profiles p, detroit
  where p.onboarded_at is not null
    and p.markets <> '{}'
    and (p.agents_ran_at is null or p.agents_ran_at < now() - interval '15 minutes')
    and public.has_agent_access(p.id)
    and (
      p.agents_ran_at is null
      or p.agents_ran_at < now() - interval '3 hours'
      or p.scout_ran_at is null or p.scout_ran_at < now() - interval '20 hours'
      or (extract(hour from detroit.t) >= 6 and extract(hour from detroit.t) < 12
          and (p.brief_on is null or p.brief_on < detroit.t::date))
      or exists (select 1 from public.leads l where l.user_id = p.id and l.priced_at is null and l.status in ('new','saved'))
      or exists (select 1 from public.leads l where l.user_id = p.id and l.fits_box is true and l.status in ('new','saved') and l.priced_at is not null and l.max_offer > 0)
      or exists (select 1 from public.sms_threads t where t.user_id = p.id and t.unread > 0 and not t.opted_out)
      or exists (select 1 from public.deals d where d.user_id = p.id
                   and d.stage in ('lead','analyzing','offer_sent','under_contract','marketing','assigned','at_title')
                   and (d.priced_at is null or d.priced_at < now() - interval '7 days'
                        or (d.answer is null and d.priced_at < now() - interval '1 hour')))
    )
  order by p.agents_ran_at asc nulls first
  limit greatest(1, least(n, 500));
$$;
revoke all on function public.agents_due(integer) from public, anon, authenticated;
grant execute on function public.agents_due(integer) to service_role;
