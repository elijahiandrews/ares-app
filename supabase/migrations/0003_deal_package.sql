-- Deal package: the seller-signed contract and the user's photos, shared with buyers by short link.
alter table public.deals
  add column if not exists contract_path text,
  add column if not exists photo_paths text[] not null default '{}',
  add column if not exists share_id text unique default substr(md5(gen_random_uuid()::text), 1, 10);

-- Private bucket; each user can only touch files under their own folder (<user id>/...).
insert into storage.buckets (id, name, public, file_size_limit)
values ('deal-files', 'deal-files', false, 20971520)
on conflict (id) do nothing;

create policy "own deal files read" on storage.objects for select to authenticated
  using (bucket_id = 'deal-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own deal files write" on storage.objects for insert to authenticated
  with check (bucket_id = 'deal-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own deal files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'deal-files' and (storage.foldername(name))[1] = auth.uid()::text);
