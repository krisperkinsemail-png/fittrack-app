-- Only a message's sender may replace its encrypted text.
alter table public.encrypted_messages add column edited_at timestamptz;
grant update (ciphertext) on public.encrypted_messages to authenticated;
create policy "encrypted_messages_update_own" on public.encrypted_messages
  for update to authenticated
  using (sender_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())))
  with check (sender_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));

create function public.mark_encrypted_message_edited() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.edited_at := clock_timestamp();
  return new;
end;
$$;
create trigger encrypted_message_edited before update of ciphertext on public.encrypted_messages
  for each row execute function public.mark_encrypted_message_edited();
