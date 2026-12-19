-- Explicit, administrator-managed allowlist for the private messaging feature.
-- Populate this separately with the two approved auth.users IDs; no client can edit it.
create table public.messaging_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.messaging_access enable row level security;
revoke all on public.messaging_access from public, anon, authenticated;
grant select on public.messaging_access to authenticated;
grant select, insert, delete on public.messaging_access to service_role;

create policy "messaging_access_select_own"
  on public.messaging_access for select to authenticated
  using (auth.uid() = user_id);

-- The existing accounts selected by the owner. Email changes do not transfer access.
insert into public.messaging_access (user_id) values
  ('93080db9-0dbd-4a90-a79e-5a756c4cb1ea'),
  ('d872aa4a-4a52-44bb-b6bc-8140ab4ca76e');

create table public.messaging_public_keys (
  user_id uuid primary key references public.messaging_access(user_id) on delete cascade,
  public_key text not null,
  created_at timestamptz not null default now()
);
create table public.messaging_private_keys (
  user_id uuid primary key references public.messaging_access(user_id) on delete cascade,
  password_key text not null,
  recovery_key text not null,
  created_at timestamptz not null default now()
);
create table public.encrypted_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.messaging_access(user_id),
  ciphertext text not null check (char_length(ciphertext) between 1 and 50000),
  created_at timestamptz not null default now()
);
create index encrypted_messages_created_at_idx on public.encrypted_messages (created_at desc, id desc);

alter table public.messaging_public_keys enable row level security;
alter table public.messaging_private_keys enable row level security;
alter table public.encrypted_messages enable row level security;
revoke all on public.messaging_public_keys, public.messaging_private_keys, public.encrypted_messages from public, anon, authenticated;
grant select, insert on public.messaging_public_keys, public.messaging_private_keys, public.encrypted_messages to authenticated;
revoke insert on public.encrypted_messages from authenticated;
grant insert (sender_id, ciphertext) on public.encrypted_messages to authenticated;
grant update (password_key) on public.messaging_private_keys to authenticated;

grant select, insert on public.messaging_access to service_role;

create policy "messaging_public_keys_read" on public.messaging_public_keys for select to authenticated
  using (exists (select 1 from public.messaging_access where user_id = (select auth.uid())));
create policy "messaging_public_keys_insert_own" on public.messaging_public_keys for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));
create policy "messaging_private_keys_read_own" on public.messaging_private_keys for select to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));
create policy "messaging_private_keys_insert_own" on public.messaging_private_keys for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));
create policy "messaging_private_keys_update_own" on public.messaging_private_keys for update to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));
create policy "encrypted_messages_read" on public.encrypted_messages for select to authenticated
  using (exists (select 1 from public.messaging_access where user_id = (select auth.uid())));
create policy "encrypted_messages_insert_own" on public.encrypted_messages for insert to authenticated
  with check (sender_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));

-- Register both key records atomically, so a failed setup cannot strand a user.
revoke insert on public.messaging_public_keys, public.messaging_private_keys from authenticated;
create function public.register_messaging_keys(public_value text, password_value text, recovery_value text)
returns void language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid();
begin
  if not exists (select 1 from public.messaging_access where user_id = current_user_id) then
    raise exception 'Messaging access denied';
  end if;
  insert into public.messaging_private_keys (user_id, password_key, recovery_key)
    values (current_user_id, password_value, recovery_value);
  insert into public.messaging_public_keys (user_id, public_key)
    values (current_user_id, public_value);
end;
$$;
revoke all on function public.register_messaging_keys(text, text, text) from public, anon, authenticated;
grant execute on function public.register_messaging_keys(text, text, text) to authenticated;
