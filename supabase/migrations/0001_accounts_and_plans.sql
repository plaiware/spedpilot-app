-- SpedPilot: accounts and plans only.
-- IEPs, evaluations, notes and children's names NEVER go in this database; they stay on the parent's device.

create table if not exists public.profiles (
  id               uuid primary key references auth.users (id) on delete cascade,
  plan             text not null default 'free' check (plan in ('free', 'pro')),
  plan_source      text check (plan_source in ('monthly', 'annual', 'case_pass', 'scholarship', 'manual')),
  plan_expires_at  timestamptz,               -- null = no end date (subscription managed by billing)
  ai_reviews_used  integer not null default 0, -- lifetime count, for free-tier limits and cost tracking
  ai_reviews_month integer not null default 0, -- resets monthly (see reset function below)
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Parents can read their own row. Nobody can write through the public API:
-- plan changes come only from server code using the service-role key (billing webhook, admin).
drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles for select to authenticated using (auth.uid() = id);

-- Create a profile automatically when someone signs up.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end; $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Is this account Pro right now? (handles expired Case Passes)
create or replace function public.is_pro(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select plan = 'pro' and (plan_expires_at is null or plan_expires_at > now()) from public.profiles where id = uid), false);
$$;

-- Atomically count one AI review; returns the new monthly count. Called by the server only.
create or replace function public.count_ai_review(uid uuid) returns integer
language sql security definer set search_path = public as $$
  update public.profiles
     set ai_reviews_used = ai_reviews_used + 1, ai_reviews_month = ai_reviews_month + 1, updated_at = now()
   where id = uid
  returning ai_reviews_month;
$$;
revoke all on function public.count_ai_review(uuid) from public, anon, authenticated;

-- Run monthly (Supabase cron or a Vercel cron): select public.reset_monthly_ai_reviews();
create or replace function public.reset_monthly_ai_reviews() returns void
language sql security definer set search_path = public as $$ update public.profiles set ai_reviews_month = 0; $$;
revoke all on function public.reset_monthly_ai_reviews() from public, anon, authenticated;

-- Explicit permissions (needed when "Grant API access to new tables automatically" is off).
grant usage on schema public to anon, authenticated, service_role;
grant select on public.profiles to authenticated;
grant all on public.profiles to service_role;
revoke all on function public.is_pro(uuid) from public, anon, authenticated;
grant execute on function public.is_pro(uuid) to service_role;
grant execute on function public.count_ai_review(uuid) to service_role;
grant execute on function public.reset_monthly_ai_reviews() to service_role;
