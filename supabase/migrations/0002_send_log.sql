-- Users can record what they approved and sent (the Auditor's trail).
create policy "write own audit log" on public.audit_log
  for insert with check (user_id = auth.uid() and approved_by_user = true);
