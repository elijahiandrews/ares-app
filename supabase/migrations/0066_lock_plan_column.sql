-- Users can edit their own profile, but never their own plan or comped flag: only the server sets those.
-- profiles.plan decides what an account gets once plan limits start (effective_plan), and until now a signed-in
-- user could write it on their own row, so a Homebuyer could move itself to Acq.Desk Pro, or anyone could set
-- 'custom', which needs no subscription. This extends keep_comped (0015) to cover plan the same way.
-- billing-hook writes plan as the service role, so subscribing and changing plans work as before.
create or replace function public.keep_comped()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.comped := false;
      new.plan := 'explore';
    else
      new.comped := old.comped;
      new.plan := old.plan;
    end if;
  end if;
  return new;
end;
$$;
