-- Homebuyer plan (Elijah, Dec 22, 2026): solo homebuyers at $50 a month, shown as "Homebuyer" (internal key `home`,
-- Stripe lookup key `home_monthly`). What it includes: 7 analyses a day, 3 ZIP scans, Scout, the morning brief and
-- closing checklists; no eight-agent desk, no investor max-offer tools and no free trial. Additive: one row's limits change.
-- No account is on this plan when this is written.
update public.plan_entitlements
   set analyses_per_day = 7,
       zip_scans = 3,
       agents = false,
       scout = true,
       morning_brief = true,
       closing_checklists = true,
       mao_tools = false,
       homebuyer_only = true
 where plan = 'home';
