-- Each browser stores its own subscription; only its owner may manage it.
create table public.message_push_subscriptions (
  endpoint text primary key check (char_length(endpoint) between 1 and 4096),
  user_id uuid not null references public.messaging_access(user_id) on delete cascade,
  p256dh text not null check (char_length(p256dh) between 1 and 1024),
  auth_key text not null check (char_length(auth_key) between 1 and 1024),
  muted boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.message_push_subscriptions enable row level security;
revoke all on public.message_push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.message_push_subscriptions to authenticated;
grant select, delete on public.message_push_subscriptions to service_role;
create policy "push_read_own" on public.message_push_subscriptions for select to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));
create policy "push_insert_own" on public.message_push_subscriptions for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));
create policy "push_update_own" on public.message_push_subscriptions for update to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));
create policy "push_delete_own" on public.message_push_subscriptions for delete to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.messaging_access where user_id = (select auth.uid())));

create extension if not exists pg_net with schema extensions;
-- Vault values are configured separately; neither the secret nor a message body is committed or sent in the webhook.
create function public.notify_new_encrypted_message() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  endpoint_url text;
  webhook_secret text;
begin
  select decrypted_secret into endpoint_url from vault.decrypted_secrets where name = 'message_push_function_url';
  select decrypted_secret into webhook_secret from vault.decrypted_secrets where name = 'message_push_webhook_secret';
  if endpoint_url is not null and webhook_secret is not null then
    perform net.http_post(url := endpoint_url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', webhook_secret),
      body := jsonb_build_object('message_id', new.id), timeout_milliseconds := 5000);
  end if;
  return new;
exception when others then
  -- Delivery must never prevent a message from being saved.
  raise warning 'Could not queue a new-message notification';
  return new;
end;
$$;
revoke all on function public.notify_new_encrypted_message() from public, anon, authenticated;
create trigger encrypted_message_push after insert on public.encrypted_messages
  for each row execute function public.notify_new_encrypted_message();
