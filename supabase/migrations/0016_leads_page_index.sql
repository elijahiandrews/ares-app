-- The Leads screen loads 100 at a time, best first (server paging).
create index if not exists leads_user_score on public.leads (user_id, score desc, id) where status <> 'dismissed';
