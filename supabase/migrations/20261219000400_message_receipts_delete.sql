-- Only the sender may remove a message. Deletion applies to both participants.
grant delete on public.encrypted_messages to authenticated;
create policy "encrypted_messages_delete_own" on public.encrypted_messages for delete to authenticated
  using (sender_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));

-- Preference is per account and enabled unless the user chooses otherwise.
create table public.message_read_preferences (
  user_id uuid primary key references public.messaging_access(user_id) on delete cascade,
  enabled boolean not null default true
);
alter table public.message_read_preferences enable row level security;
revoke all on public.message_read_preferences from public, anon, authenticated;
grant select, insert, update on public.message_read_preferences to authenticated;
create policy "read_preferences_select_own" on public.message_read_preferences for select to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));
create policy "read_preferences_insert_own" on public.message_read_preferences for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));
create policy "read_preferences_update_own" on public.message_read_preferences for update to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));

-- A receipt may only be created by the other participant, for a message actually received.
create table public.message_read_receipts (
  message_id uuid primary key references public.encrypted_messages(id) on delete cascade,
  reader_id uuid not null references public.messaging_access(user_id) on delete cascade,
  message_edited_at timestamptz,
  read_at timestamptz not null default now()
);
alter table public.message_read_receipts enable row level security;
revoke all on public.message_read_receipts from public, anon, authenticated;
grant select on public.message_read_receipts to authenticated;
create policy "read_receipts_select" on public.message_read_receipts for select to authenticated
  using (exists (select 1 from public.messaging_access where user_id = (select auth.uid())));

-- Only the recipient can mark a specific version as read; the server sets the time.
create function public.record_messages_read(items jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid();
begin
  if not exists (select 1 from public.messaging_access where user_id = current_user_id)
     or not coalesce((select enabled from public.message_read_preferences where user_id = current_user_id), true) then
    raise exception 'Read receipts are unavailable';
  end if;
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) > 100 then
    raise exception 'Invalid receipt batch';
  end if;
  insert into public.message_read_receipts (message_id, reader_id, message_edited_at)
  select m.id, current_user_id, m.edited_at
  from jsonb_to_recordset(items) as item(message_id uuid, message_edited_at timestamptz)
  join public.encrypted_messages m on m.id = item.message_id
    and m.sender_id <> current_user_id and m.edited_at is not distinct from item.message_edited_at
  on conflict (message_id) do update set message_edited_at = excluded.message_edited_at, read_at = now()
    where public.message_read_receipts.reader_id = current_user_id
      and public.message_read_receipts.message_edited_at is distinct from excluded.message_edited_at;
end;
$$;
revoke all on function public.record_messages_read(jsonb) from public, anon, authenticated;
grant execute on function public.record_messages_read(jsonb) to authenticated;

-- An edit must be viewed again before the corrected text is marked read.
create function public.reset_message_receipt_on_edit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.ciphertext is distinct from old.ciphertext then
    delete from public.message_read_receipts where message_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.reset_message_receipt_on_edit() from public, anon, authenticated;
create trigger encrypted_message_reset_receipt after update of ciphertext on public.encrypted_messages
  for each row execute function public.reset_message_receipt_on_edit();
