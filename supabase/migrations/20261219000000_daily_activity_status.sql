create table public.daily_activity_status (
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  food_logged boolean not null,
  workout_logged boolean not null,
  created_at timestamptz not null default now(),
  unique (user_id, date)
);

alter table public.daily_activity_status enable row level security;
revoke all on public.daily_activity_status from anon, authenticated;
grant select on public.daily_activity_status to authenticated;
grant select, insert, update on public.daily_activity_status to service_role;
create policy "daily_activity_status_select_own"
  on public.daily_activity_status for select to authenticated
  using (auth.uid() = user_id);

-- One database statement covers every auth user, including users without profiles.
create function public.record_daily_activity_status(check_date date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  rows_written integer;
begin
  if check_date is null then
    raise exception 'check_date is required';
  end if;

  insert into public.daily_activity_status (user_id, date, food_logged, workout_logged)
  select u.id, check_date,
    exists (select 1 from public.food_entries f where f.user_id = u.id and f.date = check_date),
    exists (select 1 from public.workout_entries w where w.user_id = u.id and w.date = check_date)
  from auth.users u
  on conflict (user_id, date) do update
    set food_logged = excluded.food_logged, workout_logged = excluded.workout_logged;
  get diagnostics rows_written = row_count;
  return rows_written;
end;
$$;
revoke all on function public.record_daily_activity_status(date) from public, anon, authenticated;
grant execute on function public.record_daily_activity_status(date) to service_role;
