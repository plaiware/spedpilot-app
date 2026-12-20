-- SpedPilot: Stripe billing. Run after 0001. Stores only Stripe ids, never card details.
alter table public.profiles add column if not exists stripe_customer_id     text;
alter table public.profiles add column if not exists stripe_subscription_id text;
alter table public.profiles add column if not exists subscription_status    text;
create unique index if not exists profiles_stripe_customer_idx on public.profiles (stripe_customer_id) where stripe_customer_id is not null;

-- Each Stripe event is applied once, even if Stripe sends it twice.
create table if not exists public.stripe_events (
  id          text primary key,
  type        text not null,
  received_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;  -- no policies: only the server (service role) can touch it
grant all on public.stripe_events to service_role;
