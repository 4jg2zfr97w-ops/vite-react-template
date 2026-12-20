-- Per-user usage log for the garage-ai function (daily limit).
create table if not exists public.garagemate_ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists garagemate_ai_usage_user_time on public.garagemate_ai_usage (user_id, created_at desc);
-- RLS on, no policies: only the Edge Function (service role) can read or write it.
alter table public.garagemate_ai_usage enable row level security;
