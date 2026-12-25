-- Plan names (Elijah, Dec 24, 2026): Homebuyer -> Starter, Acq.Desk -> Pro, Acq.Desk Pro -> Ultra.
-- Only the words in four functions' messages change. "Pro" now means the $100 plan, so a message that still said
-- "comes with Acq.Desk Pro" would point people at the wrong plan. Plan keys, limits, prices and grants are untouched
-- (create or replace keeps a function's owner and grants). Safe to re-run: with nothing left to replace it does nothing.
do $$
declare
  f record;
  def text;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('invite_teammate', 'start_bulk', 'approve_intros', 'plan_gate')
      and (p.prosrc like '%Acq.Desk Pro%' or p.prosrc like '%on the Acq.Desk plans.%')
  loop
    def := pg_get_functiondef(f.oid);
    def := replace(def, 'Acq.Desk Pro', 'Ultra');
    def := replace(def, 'on the Acq.Desk plans.', 'on Pro and Ultra.');
    execute def;
  end loop;
end $$;
